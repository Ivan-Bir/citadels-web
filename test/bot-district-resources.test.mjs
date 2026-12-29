import test from "node:test";
import assert from "node:assert/strict";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";
import {createBotClient} from "../bot/client.mjs";
import {adaptiveFactories} from "../bot/strategies.mjs";
import {context} from "../bot/position.mjs";
import {defaultWeights, evaluate} from "../bot/index.mjs";
import {plan} from "../bot/plans.mjs";
import {fountainSavings, philharmonicValue, production} from "../bot/production.mjs";

const cards = text => text.split(" ").filter(Boolean).map(support.district);
const make = () => adaptiveFactories[2](api);

// Only the fixture can see the server. The bot receives the same
// public and private packets as an ordinary occupied seat
function turn({role = "7_1", hand = "", city = "", other = "", gold = 0, income = false,
    limit = 1, tax = false, ender = null, action = null, arrange = () => {}}) {
    let last;
    const {game} = support.createRoom(4, (to, event, data) => {
        if (event === "message" || event === "setup-error") assert.fail(data);
        if (to === "host" || to.has?.("host")) client.receive(event, data);
    });
    const client = createBotClient({userId: "host", send(event, ...args) {
        game.userEvent("host", event, args);
    }}, {decide: view => last = bot.decide(view)});
    const bot = make();
    const setup = api.getDefaultSetup(4);
    const rank = Number(role[0]);
    if (tax || rank === 9) setup.characters.push("9_3");
    setup.characters[rank - 1] = role;
    Object.assign(setup.districts.unique, {catacombs: 2, masons_guild: 2, money_changers: 1, poor_house: 2});
    game.userEvent("host", "start-game", [setup.characters, setup.districts.unique, null, support.timer,
        setup.districts.basic, {rules: setup.rules, starting: setup.starting}]);
    const {room, state} = game;
    assert.equal(room.phase, 1);
    Object.assign(room, {phase: 2, currentPlayer: 0, currentCharacter: role, characterFace: [], turnId: 28,
        roundNumber: 7, king: 0, tookResource: true, incomeAction: income, ender, buildDistricts: limit});
    const roles = [role, ...setup.characters.filter(id => id !== role)].slice(0, 4);
    state.characterRoles = {};
    state.currentIndCharacter = rank;
    for (const [slot, id] of roles.entries()) {
        state.characterRoles[id] = slot;
        room.playerCharacter[slot] = [id];
        room.playerDistricts[slot] = cards(slot === 0 ? city : slot === 1 ? other : "");
        room.playerGold[slot] = slot ? 0 : gold;
        Object.assign(state.players[slot], {character: [id], choose: null, action: slot ? null : action,
            hand: cards(slot ? "" : hand)});
    }
    arrange(room, state);
    for (const slot of Object.keys(state.players)) room.playerHand[slot] = state.players[slot].hand.length;
    state.turnStartCitySize = api.getCityDistrictCount(room.playerDistricts[0]);
    game.refreshScoreDetails();
    game.userJoin({userId: "host", userName: "Bot"});
    const view = {room, player: state.players[0], setup, slot: 0};
    const ctx = {...context(api, view), weights: defaultWeights};
    return {view, ctx, room, state, act(event) {
        const rev = room.stateRevision;
        assert.ok(client.act());
        assert.equal(last.event, event);
        assert.ok(room.stateRevision > rev);
        return last;
    }};
}

test("early builds prefer a useful Fountain, then Poor House, then Catacombs over the Philharmonic", () => {
    for (const round of [1, 3]) {
        for (const [gold, first, second] of [[5, "masons_guild", "poor_house"],
            [4, "poor_house", "catacombs"], [6, "catacombs", "money_changers"]]) {
            for (const hand of [first + " " + second, second + " " + first]) {
                const {act, room} = turn({role: "1_1", gold, hand, arrange(r) { r.roundNumber = round; }});
                act("build");
                assert.equal(room.playerDistricts[0][0].type, first);
            }
        }
    }
});

test("the Philharmonic has more value when established income can refill a short hand", () => {
    const {ctx} = turn({city: "castle palace manor"});
    const card = support.district("money_changers");
    const city = [...ctx.me.city, card];
    assert.equal(production(ctx, [card], card, 4), 0);
    assert.ok(production(ctx, city, card, 0) > production(ctx, city, card, 4));
});

test("rank eight distinguishes empty Catacombs from a working copy when choosing a target", () => {
    for (const [role, action, event] of [["8_1", "warlord-action", "destroy"],
        ["8_3", "marshal-action", "seize-district"], ["8_2", "diplomat-action", "exchange-districts"]]) {
        const {act} = turn({role, action, gold: 2, city: role === "8_2" ? "temple" : "",
            other: "catacombs catacombs", arrange(r, s) {
                r.roundNumber = 2;
                r.playerDistricts[1][0].catacombsGold = 0;
                s.players[1].hand = cards("church");
            }});
        assert.deepEqual(act(event).args.slice(-2), [1, 1]);
    }
});

test("the Marshal can spend a captured coin towards the last building after paying for the capture", () => {
    for (const remaining of [0, 1]) {
        const {act, room} = turn({role: "8_3", action: "marshal-action", gold: 3, hand: "church",
            city: "temple castle palace watchtower manor monastery", other: "catacombs",
            arrange(r) { r.playerDistricts[1][0].catacombsGold = remaining; }});
        if (remaining) {
            act("seize-district");
            assert.equal(room.playerGold[0], 1);
            assert.equal(room.ender, null);
            act("catacombs-action");
            assert.equal(room.playerGold[0], 2);
        }
        act("build");
        assert.equal(room.ender, 0);
        assert.equal(room.playerScore[0], remaining ? 25 : 23);
    }
});

test("Catacombs can pay towards a second build on the same turn without adding a city space", () => {
    const {act, room} = turn({hand: "catacombs manor", limit: 3, gold: 4});
    const first = act("build");
    assert.deepEqual(first.builds, ["catacombs", "manor"]);
    assert.equal(room.playerScoreDetails[0].citySize, 0);
    assert.deepEqual(act("catacombs-action").args, [0]);
    assert.equal(room.playerGold[0], 3);
    act("build");
    assert.equal(room.playerDistricts[0][0].catacombsGold, 2);
    assert.equal(room.playerScoreDetails[0].citySize, 1);
    assert.equal(room.playerScore[0], 5);
    act("end-turn");
});

test("Catacombs collect after an exact payment to avoid the Tax Collector", () => {
    const {act, room} = turn({city: "catacombs", gold: 3, hand: "manor", tax: true});
    act("build");
    act("catacombs-action");
    assert.equal(room.tax, 0);
    assert.equal(room.playerGold[0], 1);
});

test("a known Catacombs is not a finishing card for either seat", () => {
    const city = "temple manor prison market church watchtower";
    const {view} = turn({city, other: city, hand: "catacombs", gold: 4});
    Object.assign(view.room, {phase: 1, currentCharacter: "0", playerCharacter: [[], [], [], []]});
    view.room.playerHand[1] = 1;
    Object.assign(view.player, {action: "choose", character: [], choose: view.setup.characters});
    const state = evaluate(api, {...view, knownHands: {1: ["catacombs"]}});
    assert.equal(state.me.canFinish, false);
    assert.equal(state.rivals.find(p => p.slot === 1).canFinish, false);
    assert.equal(state.finishOdds.canFinishFromHand, false);
});

test("drafting considers the last Catacombs coin for a new character, but never an empty reserve", () => {
    for (const remaining of [0, 1]) {
        const {view, room} = turn({city: "market manor barracks castle temple tavern catacombs",
            hand: "church monastery", arrange(r) {
                Object.assign(r.playerDistricts[0][6], {catacombsGold: remaining, actionsUsed: {catacombs: r.turnId}});
            }});
        Object.assign(room, {phase: 1, currentCharacter: "0", playerCharacter: [[], [], [], []], tookResource: false});
        Object.assign(view.player, {action: "choose", character: [], choose: view.setup.characters.filter(c => c !== "4_1")});
        const assassin = make().decide(view).ranking.find(r => r.role === "1_1");
        assert.deepEqual(assassin.builds, [remaining ? "monastery" : "church"]);
        assert.equal(assassin.race.total, 25 + remaining);
    }
});

test("a Poor House with one coin can turn a nominal loss into a Treasury win", () => {
    for (const remaining of [0, 1]) {
        const {room, act} = turn({city: "poor_house imperial_treasury tavern market watchtower temple",
            other: "palace castle harbor monastery manor temple", hand: "church", gold: 2,
            arrange(r) { r.playerDistricts[0][0].poorHouseGold = remaining; }});
        if (remaining) {
            assert.equal(act("build").score, 21);
            assert.equal(room.playerGold[0], 0);
            assert.equal(room.playerDistricts[0][0].poorHouseGold, 1);
        }
        act("end-turn");
        if (remaining) {
            assert.equal(room.playerScore[0], 21);
            assert.equal(room.playerDistricts[0][0].poorHouseGold, 0);
            assert.deepEqual(room.winnerPlayers, [0]);
        } else assert.equal(room.playerDistricts[0].length, 6);
    }
});

test("preserve flexible Catacombs gold when emptying both Poor Houses pays more", () => {
    const {room, act} = turn({city: "poor_house poor_house catacombs"});
    act("end-turn");
    assert.equal(room.playerGold[0], 2);
    assert.equal(api.getCatacombsGold(room.playerDistricts[0][2]), 3);
    assert.deepEqual(room.playerDistricts[0].slice(0, 2).map(api.getPoorHouseGold), [3, 3]);
});

test("an exact payment keeps two relief payments and wins even without the Tax Collector", () => {
    const {room, act} = turn({city: "quarry poor_house poor_house catacombs imperial_treasury tavern temple",
        hand: "manor", gold: 3, other: "palace castle cathedral monastery library gold_mine"});
    act("build");
    act("end-turn");
    assert.equal(room.playerScore[0], 30);
    assert.equal(room.playerScore[1], 29);
    assert.deepEqual(room.winnerPlayers, [0]);
});

test("the Warlord keeps relief when no target can be destroyed", () => {
    const {room, act} = turn({role: "8_1", action: "warlord-action", ender: 1,
        city: "quarry poor_house poor_house catacombs imperial_treasury manor monastery",
        other: "palace castle harbor monastery church market manor"});
    act("end-turn");
    assert.equal(room.playerScore[0], 27);
    assert.equal(room.playerScore[1], 27);
    assert.deepEqual(room.winnerPlayers, [0]);
});

test("the Artist can spend the last coin without losing a Treasury point only while relief lasts", () => {
    for (const remaining of [0, 1]) {
        const {room, act} = turn({role: "9_1", action: "artist-action", ender: 1,
            city: "poor_house imperial_treasury monastery", gold: 1,
            arrange(r, s) {
                s.players[0].artistAction = 2;
                r.playerDistricts[0][0].poorHouseGold = remaining;
            }});
        if (remaining) act("beautify");
        act("end-turn");
        assert.equal(room.playerScore[0], 13 + remaining);
        assert.equal(room.playerGold[0], 1);
    }
});

test("Mirror Hall values the actual remaining reserve on each copy", () => {
    for (const type of ["poor_house", "catacombs"]) {
        const {act, room} = turn({gold: 6, city: "mirror_hall", hand: "mirror_hall", other: type, arrange(r) {
            const key = type === "catacombs" ? "catacombsGold" : "poorHouseGold";
            r.playerDistricts[1][0][key] = 1;
            r.playerDistricts[2] = cards(type);
        }});
        assert.deepEqual(act("build-mirror").args, [0, 2, 0]);
        assert.equal(room.playerDistricts[0].at(-1).type, type);
    }
});

test("Fountains draw with replacement from every card, even when only one can still be discounted", () => {
    const {ctx} = turn({city: "masons_guild masons_guild factory"});
    const hand = cards("temple secret_vault");
    assert.equal(fountainSavings(ctx, ctx.me.city, hand), 0.75);
    assert.equal(fountainSavings(ctx, ctx.me.city, cards("palace")), 2);
    assert.equal(fountainSavings(ctx, ctx.me.city, []), 0);
    const discounted = {...support.district("gold_mine"), buildDiscount: 5};
    assert.equal(fountainSavings(ctx, ctx.me.city, [discounted]), 0);
    assert.equal(fountainSavings({...ctx, final: true}, ctx.me.city, hand), 0);
    assert.equal(hand[0].buildDiscount, undefined);
});

test("a Fountain makes a marginally more expensive card affordable on the following turn only", () => {
    const {act, room, state} = turn({hand: "palace masons_guild", gold: 7});
    const move = act("build");
    assert.deepEqual(move.builds, ["masons_guild"]);
    assert.equal(state.players[0].hand[0].buildDiscount, undefined);
    act("end-turn");
    assert.equal(state.players[0].hand[0].buildDiscount, 1);
    assert.equal(api.getBuildCost(room.playerDistricts[0], state.players[0].hand[0]), 4);
});

test("Philharmonic income can leave exactly the price of a finish and draw the surplus for Map Room", () => {
    const {act, room} = turn({role: "5_4", income: true, city: "money_changers map_room temple monastery manor market",
        hand: "church", gold: 0, ender: 1, arrange(r, s) {
            s.districtDeck.unshift(...cards("palace palace"));
        }});
    assert.deepEqual(act("mixed-income").args, [2, 28]);
    assert.equal(room.playerGold[0], 2);
    assert.equal(room.playerHand[0], 3);
    assert.equal(room.incomeAction, false);
    act("build");
    assert.equal(room.playerDistricts[0].at(-1).type, "church");
});

test("the King draws a card while keeping enough gold to build the Palace in midgame", () => {
    const {room, act} = turn({role: "4_1", city: "money_changers castle manor",
        hand: "palace", income: true, gold: 4, arrange(r, s) { s.districtDeck.unshift(...cards("temple")); }});
    assert.deepEqual(act("mixed-income").args, [1, 28]);
    act("build");
    assert.equal(room.playerDistricts[0].at(-1).type, "palace");
    assert.equal(room.playerHand[0], 1);
});

test("the Warlord compares the Map Room with destroying a district against every remaining rival", () => {
    for (const attack of [true, false]) {
        const {act, room} = turn({role: "8_1", action: "warlord-action", limit: 0, ender: 1, income: true,
            city: "money_changers watchtower prison map_room palace castle",
            other: attack ? "castle temple church market tavern trading_post monastery" :
                "castle manor church market tavern palace monastery",
            arrange(r, s) {
                r.playerDistricts[2] = cards(attack ? "manor palace harbor monastery fortress map_room" :
                    "castle palace manor monastery harbor cathedral");
                s.districtDeck.unshift(...cards("castle manor"));
            }});
        assert.deepEqual(act("mixed-income").args, [attack ? 0 : 2, 28]);
        if (attack) assert.deepEqual(act("destroy").args, [2, 3]);
        act("end-turn");
        assert.equal(room.playerScore[0], attack ? 23 : 25);
        assert.deepEqual(room.winnerPlayers, [0]);
    }
});

test("each part of a split is rounded separately when sharing with the Bandit", () => {
    const {act, room} = turn({role: "5_4", income: true, ender: 1,
        city: "money_changers map_room temple monastery manor market", hand: "church",
        arrange(r, s) {
            r.banditShareSlot = 0;
            s.banditRecipient = 2;
            s.districtDeck.unshift(...cards("palace"));
        }});
    assert.deepEqual(act("mixed-income").args, [1, 28]);
    assert.equal(room.playerGold[0], 2);
    assert.equal(room.playerGold[2], 1);
    assert.equal(room.playerHand[0], 2);
    act("build");
    assert.equal(room.playerDistricts[0].at(-1).type, "church");
});

test("a newly built Philharmonic converts card income to Treasury gold on the same turn", () => {
    for (const [role, city] of [["4_3", "manor castle palace"], ["5_3", "temple church monastery"]]) {
        const {act, room} = turn({role, city: city + " imperial_treasury", hand: "money_changers",
            gold: 6, income: true, ender: 1});
        act("build");
        assert.deepEqual(act("mixed-income").args, [0, 28]);
        assert.equal(room.playerGold[0], 3);
        assert.equal(room.playerHand[0], 0);
    }
});

test("an empty deck and discard cannot provide Map Room points or Forge draws", () => {
    const {act, room} = turn({role: "5_4", income: true, ender: 1,
        city: "money_changers temple monastery map_room forgery", hand: "church",
        arrange(r, s) {
            s.districtDeck.length = s.districtDiscard.length = 0;
            r.districtDeckCount = r.districtDiscardCount = 0;
        }});
    assert.deepEqual(act("mixed-income").args, [0, 28]);
    act("build");
    assert.equal(room.playerGold[0], 2);
    act("end-turn");
});

test("the Moneylender can fund a winning finish instead of taking points", () => {
    const {room, act} = turn({role: "6_4", income: true, city: "money_changers market tavern temple manor barracks",
        hand: "castle", gold: 2});
    assert.deepEqual(act("mixed-income").args, [0, 28]);
    assert.equal(room.playerGold[0], 4);
    act("build");
    assert.equal(room.ender, 0);
});

test("a known finish funded by both income and the gold resource beats a speculative draw", () => {
    const {room, act, state} = turn({role: "6_4", income: true,
        city: "money_changers market tavern temple manor barracks", hand: "palace", gold: 2,
        arrange(r) { r.tookResource = false; }});
    assert.deepEqual(act("take-resources").args, ["coins"]);
    assert.deepEqual(act("mixed-income").args, [0, 28]);
    act("build");
    assert.equal(room.ender, 0);
    assert.equal(state.players[0].moneylenderPoints ?? 0, 0);
});

test("the Moneylender builds Market first to earn three points and win the tie", () => {
    const {room, act} = turn({role: "6_4", income: true, ender: 1,
        city: "money_changers tavern trading_post church monastery", gold: 2, hand: "market castle",
        other: "castle temple church market tavern trading_post monastery"});
    assert.deepEqual(act("build").args, [0]);
    act("take-income");
    act("end-turn");
    assert.equal(room.playerScore[0], 19);
    assert.equal(room.playerScore[1], 19);
    assert.deepEqual(room.winnerPlayers, [0]);
});

test("two gold for the Forge beat two points when Map Room scores all three drawn cards", () => {
    const {room, act} = turn({role: "6_4", income: true, ender: 1, limit: 0,
        city: "money_changers forgery map_room market tavern",
        other: "castle palace manor church temple market tavern",
        arrange(r, s) { s.districtDeck.unshift(...cards("castle manor market")); }});
    assert.deepEqual(act("mixed-income").args, [0, 28]);
    act("forgery-action");
    act("end-turn");
    assert.equal(room.playerScore[0], 22);
    assert.equal(room.playerScore[1], 22);
    assert.deepEqual(room.winnerPlayers, [0]);
});

test("bankable points, a Treasury and Map Rooms change the best income split", () => {
    for (const [extra, event, count] of [["", "take-income"], [" imperial_treasury", "mixed-income", 0],
        [" map_room map_room", "mixed-income", 2]]) {
        const {act} = turn({role: "6_4", city: "money_changers market tavern" + extra,
            gold: 1, income: true, ender: 1, limit: 0});
        const move = act(event);
        if (count != null) assert.deepEqual(move.args, [count, 28]);
    }
});

test("a second Hall does not multiply flexibility and a spent relief reserve has no production", () => {
    const {ctx} = turn({city: "money_changers palace castle market"});
    assert.ok(philharmonicValue(ctx, ctx.me.city) > 0);
    assert.equal(philharmonicValue(ctx, ctx.me.city.concat(cards("money_changers"))), 0);
    const output = n => production(ctx, ctx.me.city, {...support.district("poor_house"), poorHouseGold: n}, 1);
    assert.equal(output(0), 0);
    assert.ok(output(1) < output(2) && output(2) < output(4));
    assert.equal(plan(ctx), null);
});

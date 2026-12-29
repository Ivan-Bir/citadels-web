import assert from "node:assert/strict";
import test from "node:test";
import support from "../test-support/game.cjs";
import api from "../public/setup.js";
import {serverFactory} from "../bot/server-strategy.mjs";
import {context} from "../bot/position.mjs";
import {defaultWeights, finishDrawOdds} from "../bot/index.mjs";
import {firstBuilds, plan} from "../bot/plans.mjs";
import {resourcePlan} from "../bot/economy.mjs";
import {retained} from "../bot/characters.mjs";

const {createRoom, district, timer} = support;
const three = "tavern watchtower market";
const five = three + " barracks prison";
const six = five + " castle";

// The last character to act. The bot can reconstruct the remaining
// inventory from the setup, its own hand and all public cities
function position({role = "5_1", city = six, hand = "temple", gold = 1, size = 7, rival = three,
    draw = "temple", bandit = false, took = false, recipient = three, resourceCards = 2, pending = null, collector = false} = {}) {
    const {game} = createRoom(4);
    const {room, state} = game;
    const setup = api.getDefaultSetup(4);
    setup.rules.resourceCards = resourceCards;
    if (collector) setup.characters.push("9_3");
    const roles = [role, pending ?? "1_1", bandit ? "2_4" : "2_1", "4_1"];
    for (const id of roles) setup.characters[Number(id[0]) - 1] = id;
    setup.rules.citySize = size;
    const cities = [city, rival, recipient, "tavern market prison"].map(s => s.split(" "));
    const rest = Array.isArray(draw) ? draw : Array(12).fill(draw);
    setup.districts = {basic: {}, unique: {}};
    for (const type of [...cities.flat(), hand, ...rest]) {
        const counts = api.districts[type].type === 9 ? setup.districts.unique : setup.districts.basic;
        counts[type] = (counts[type] || 0) + 1;
    }
    assert.deepEqual(api.getStartErrors(setup, 4), []);
    const send = (event, ...args) => game.userEvent("host", event, args);
    send("start-game", setup.characters, setup.districts.unique, null, timer, setup.districts.basic,
        {rules: setup.rules, starting: setup.starting});
    Object.assign(room, {phase: 2, currentPlayer: 0, currentCharacter: role, turnId: 24, roundNumber: 6, king: 3,
        tookResource: took, incomeAction: api.hasColorIncome(role), buildDistricts: role === "7_3" ? 2 : 1,
        characterFace: ["3_1", role === "8_3" ? "7_1" : "8_1"],
        districtDeckCount: rest.length, districtDiscardCount: 0, banditShareSlot: bandit ? 0 : null,
        banditMarks: bandit ? {tribute: role === "7_3" ? "6_1" : "7_1", share: role} : {}});
    Object.assign(state, {currentIndCharacter: Number(role[0]), lastAgedRound: 5, districtDeck: rest.map(district),
        districtDiscard: [], banditRecipient: bandit ? 2 : null, alchemistCoins: 0, characterRoles: {}});
    roles.forEach((id, i) => {
        state.characterRoles[id] = i;
        Object.assign(state.players[i], {character: [id], choose: null, action: null, hand: i ? [] : [district(hand)]});
        room.playerCharacter[i] = [pending === id ? 0 : id];
        room.playerDistricts[i] = cities[i].map(district);
        for (const card of room.playerDistricts[i]) if (card.type === "winery") card.wineAge = 4;
        room.playerGold[i] = i ? 0 : gold;
        room.playerHand[i] = i ? 0 : 1;
    });
    if (role === "7_3") state.players[0].action = "scholar-action";
    if (role === "8_3") state.players[0].action = "marshal-action";
    if (collector) {
        room.ender = 1;
        room.characterFace.push("9_3");
    }
    state.turnStartCitySize = api.getCityDistrictCount(room.playerDistricts[0]);
    game.refreshScoreDetails();
    const view = {slot: 0, setup, player: state.players[0], room, knownHands: {}, knownDiscard: []};
    const ctx = {...context(api, view), weights: defaultWeights};
    const expert = serverFactory(api);
    function play() {
        const actions = [];
        for (let i = 0; i < 10 && [2, 3].includes(room.phase); i++) {
            const {event, args} = expert.decide(view);
            actions.push([event, ...args]);
            send(event, ...args);
        }
        return actions;
    }
    return {ctx, send, play, room, decide: () => expert.decide(view)};
}

for (const [name, options, expectedScore] of [
    ["rival Winery matures", {took: true, rival: "winery castle palace manor tavern"}, 18],
    ["Alchemist shares a refund", {took: true, role: "6_2", bandit: true, gold: 4, hand: "castle",
        city: five + " imperial_treasury", rival: "palace castle barracks cathedral fortress monastery"}, 24]
]) {
    test("avoid an immediate loss when " + name, () => {
        const {ctx, room, send} = position(options);
        const candidate = firstBuilds(ctx, ctx.me.gold, room.currentCharacter, 1)[0];
        assert.equal(candidate.wins, false);
        assert.equal(candidate.score.total, expectedScore);
        assert(!plan(ctx)?.wins);
        assert.equal(ctx.rivals.flatMap(r => r.city).find(c => c.type === "winery")?.wineAge, options.bandit ? undefined : 4);
        send("build", 0);
        send("end-turn");
        assert.equal(room.gameEndReason, "completed");
        assert.equal(room.playerScore[0], candidate.score.total);
        assert.deepEqual(room.winnerPlayers, [1]);
    });
}

for (const [name, options] of [
    ["Bandit leaves insufficient gold for a Manor", {hand: "manor", bandit: true}],
    ["Monument fills two spaces", {city: three, size: 5, gold: 5, draw: "monument"}],
    ["Library supplies a payment for the Den", {city: five + " library", hand: "tavern", gold: 4, draw: "den_of_thieves"}]
]) {
    test(name, () => {
        const {ctx, play, room} = position(options);
        assert.equal(finishDrawOdds(api, ctx).finishChance, 1);
        assert.equal(resourcePlan(ctx).resource, "card");
        const commands = play();
        assert.deepEqual(commands[0], ["take-resources", "card"]);
        assert.deepEqual(room.winnerPlayers, [0]);
    });
}

test("only retained cards can pay for the Den, including a partial draw or Bandit split", () => {
    const {ctx} = position({city: five + " library", hand: "tavern", gold: 4, draw: "den_of_thieves"});
    assert.equal(finishDrawOdds(api, ctx, {seen: 7, keepAll: false}).finishChance, 0);
    ctx.room.districtDeckCount = 1;
    assert.equal(finishDrawOdds(api, ctx).finishChance, 0);
    ctx.room.districtDeckCount = 10;
    ctx.room.banditShareSlot = 0;
    assert.equal(finishDrawOdds(api, ctx).finishChance, 0);
    assert.equal(retained(ctx, 3), 2);
    ctx.room.playerCharacter[0].push("2_4");
    assert.equal(retained(ctx, 3), 3);
    assert.equal(finishDrawOdds(api, ctx).finishChance, 1);
});

test("the Marshal captures the maturing Winery and resets its age", () => {
    const {play, room} = position({role: "8_3", gold: 3, hand: "tavern", took: true,
        rival: "manor winery castle palace fortress"});
    assert.deepEqual(play()[0], ["seize-district", 1, 1]);
    assert.deepEqual(room.winnerPlayers, [0]);
    assert.equal(room.playerDistricts[0].find(c => c.type === "winery").wineAge, 1);
    assert.equal(room.playerScore[0], 20);
    assert.equal(room.playerScore[1], 17);
});

test("the Alchemist's refund also scores for the Bandit's Treasury", () => {
    const {ctx, room, send} = position({role: "6_2", gold: 4, took: true, bandit: true, hand: "castle",
        city: five + " imperial_treasury", recipient: "palace castle cathedral manor imperial_treasury tavern"});
    const build = firstBuilds(ctx, 4, "6_2", 1)[0];
    assert.equal(build.wins, false);
    assert.equal(ctx.rivals.find(p => p.slot === 2).gold, 0);
    send("build", 0);
    send("end-turn");
    assert.equal(build.score.total, 24);
    assert.equal(room.playerScore[2], 25);
    assert.deepEqual(room.winnerPlayers, [2]);
});

test("prefer the winning draw over funding the Bandit's Treasury", () => {
    const {ctx, play, room} = position({hand: "trading_post", city: three + " barracks old_chest castle",
        recipient: "imperial_treasury castle palace barracks", bandit: true});
    room.roleHistory["2_4"] = {round: 6, actorSlot: 2, actions: [], builds: [], districts: []};
    assert.equal(resourcePlan(ctx).resource, "card");
    assert.deepEqual(play()[0], ["take-resources", "card"]);
    assert.equal(room.playerScore[0], 20);
    assert.equal(room.playerScore[2], 17);
    assert.deepEqual(room.winnerPlayers, [0]);
});

test("the Scholar budgets only the retained coin before choosing a district", () => {
    const {play, room, send} = position({role: "7_3", hand: "tavern", bandit: true,
        draw: ["manor", "church", ...Array(10).fill("tavern")]});
    send("scholar-action");
    assert.deepEqual(play()[0], ["scholar-response", 1]);
    assert.equal(room.playerScore[0], 19);
    assert.deepEqual(room.winnerPlayers, [0]);
});

test("a Library draw can pay for the Den already in hand", () => {
    const {ctx, play, room} = position({city: three + " barracks observatory library",
        gold: 3, hand: "den_of_thieves", draw: "tavern"});
    const odds = finishDrawOdds(api, ctx);
    assert(!odds.canFinishFromHand);
    assert.equal(odds.finishChance, 1);
    assert.equal(resourcePlan(ctx).resource, "card");
    assert.deepEqual(play()[0], ["take-resources", "card"]);
    assert.equal(room.playerScore[0], 27);
    assert.deepEqual(room.winnerPlayers, [0]);
});

test("the Bandit can take the only playable card from a Library draw", () => {
    const {ctx} = position({city: five + " library", hand: "tavern", gold: 5, bandit: true,
        draw: "den_of_thieves"});
    ctx.room.districtDeckCount = 2;
    ctx.unseen = {total: 2, counts: {den_of_thieves: 1, tavern: 1}};
    assert.equal(finishDrawOdds(api, ctx).finishChance, 0.5);
    ctx.peek = [district("den_of_thieves")];
    assert.equal(finishDrawOdds(api, ctx).finishChance, 0.5);
    ctx.peek = [];
    ctx.room.districtDeckCount = 1;
    ctx.room.districtDiscardCount = 1;
    ctx.knownDiscard = ["den_of_thieves"];
    ctx.unseen = {total: 1, counts: {tavern: 1}};
    assert.equal(finishDrawOdds(api, ctx).finishChance, 0.5);
});

test("forecasting an Architect with an Observatory never overflows the draw size", () => {
    for (const resourceCards of [2, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER]) {
        const {decide} = position({resourceCards, pending: "7_1", city: "market arsenal watchtower",
            rival: "market observatory temple manor tavern prison", hand: "market", took: true});
        assert.equal(decide().event, "arsenal-destroy");
    }
});

test("compare a taxed final build with collecting the same income and passing", () => {
    for (const bandit of [false, true]) {
        const {play, room} = position({gold: bandit ? 5 : 4, bandit, took: true, collector: true, hand: "tavern",
            city: "imperial_treasury temple church monastery watchtower",
            rival: "tavern watchtower market prison barracks temple castle"});
        assert.deepEqual(play().map(([event]) => event), ["take-income", "end-turn"]);
        assert.equal(room.playerScore[0], 19);
        assert.equal(room.playerScore[1], 18);
        assert.deepEqual(room.winnerPlayers, [0]);
    }
});

test("the Library's random half of a large draw still has finite odds", () => {
    const {ctx} = position({city: five + " library", hand: "tavern", gold: 5, bandit: true, draw: "den_of_thieves"});
    ctx.peek = [district("den_of_thieves")];
    ctx.room.districtDeckCount = 1188;
    ctx.unseen = {total: 1188, counts: {den_of_thieves: 1, tavern: 1187}};
    const odds = finishDrawOdds(api, ctx, {seen: Number.MAX_SAFE_INTEGER});
    assert(Math.abs(odds.finishChance - 0.5) < 1e-9);
});

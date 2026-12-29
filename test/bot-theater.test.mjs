import test from "node:test";
import assert from "node:assert/strict";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";
import {adaptiveFactories} from "../bot/strategies.mjs";
import {context} from "../bot/position.mjs";
import {createBot, defaultWeights} from "../bot/index.mjs";
import {draftTree, theaterDraft} from "../bot/scenarios.mjs";
import {theaterValue} from "../bot/production.mjs";
import {canCloseByCapture} from "../bot/marshal.mjs";
import {rivalCanAct} from "../bot/characters.mjs";

const make = () => adaptiveFactories[2](api);
const cards = names => names.split(" ").map(support.district);
const lineup = ["1_3", "2_3", "3_1", "4_1", "5_4", "6_4", "7_2", "8_3", "9_4"];
function draft(n, slot, choose, face = [], roles = support.chars) {
    const setup = api.getDefaultSetup(n);
    setup.characters = roles;
    setup.districts.unique.theater = 1;
    const seats = fn => Array.from({length: n}, (_, s) => fn(s));
    const playerDistricts = seats(s => cards(s === 0 ? "temple manor church prison market tavern" : "temple manor church"));
    playerDistricts[slot].push(support.district("theater"));
    return {slot, setup, player: {hand: cards("castle tavern"), character: [], action: "choose", choose},
        room: {phase: 1, roundNumber: 5, turnId: 24, stateRevision: 130, currentPlayer: slot, currentCharacter: "0",
            king: 0, characterFace: face, characterInGame: roles, playerSlots: seats(s => "seat-" + s),
            playerCharacter: seats(s => s < slot ? [0] : []), playerDistricts, playerGold: seats(() => 2),
            playerHand: seats(() => 2), playerScore: seats(s => s === 0 ? 24 : 14),
            districtDeckCount: 24, districtDiscardCount: 2, citySize: 7, ender: null, tax: 0, blackmailed: [],
            magistrated: [], tookResource: false, buildDistricts: 0, incomeAction: false}};
}

function pick(bot, view) {
    const {room, player} = view;
    const selection = bot.decide(view);
    const role = player.choose[selection.args[0]];
    Object.assign(room, {phase: 1.5, theaterAction: {position: 1, total: 1}});
    room.playerCharacter = room.playerCharacter.map(() => [0]);
    Object.assign(player, {choose: null, action: "theater-action", character: [role]});
    return role;
}

function turn({room, player, slot}, role, action) {
    Object.assign(room, {phase: 2, currentCharacter: role, theaterAction: null, buildDistricts: 1});
    room.playerCharacter[slot] = [role];
    Object.assign(player, {character: [role], action});
}

test("keep the only building role for a winning finish even with a Theater", () => {
    const view = draft(6, 4, ["4_1", "7_2", "9_4"], ["6_4"], lineup);
    const {room} = view;
    room.playerDistricts[4] = cards("theater manor church prison market temple");
    room.playerScore[4] = 24;
    room.playerDistricts[0] = cards("manor market temple");
    room.playerScore[0] = 10;
    const bot = make();
    assert.equal(pick(bot, view), "4_1");
    assert.deepEqual(bot.decide(view).args, [4]);
});

test("trade away a non-builder when every previous pick allows construction", () => {
    const view = draft(6, 5, ["7_2", "9_4"], ["6_4"], lineup);
    view.player.hand = cards("monastery tavern");
    const ctx = {...context(api, view), weights: defaultWeights};
    assert.equal(draftTree(ctx), undefined);
    for (const tree of theaterDraft(ctx).values()) {
        for (const {picks} of tree.nodes)
            assert.ok(picks.slice(0, 5).every(id => !["7_2", "9_4"].includes(id)));
    }
    const bot = make();
    assert.equal(pick(bot, view), "7_2");
    const exchange = bot.decide(view);
    assert.equal(exchange.event, "theater-action");
    assert.deepEqual(exchange.args, [0]);
    assert.ok(exchange.theater.gain > 0);
    assert.deepEqual(make().decide(view).args, [5]);
    view.room.playerSlots[0] = "replacement";
    assert.deepEqual(bot.decide(view).args, [5]);
    view.room.playerSlots[0] = null;
    assert.deepEqual(bot.decide(view).args, [5]);
});

test("the next owner can undo the exchange or keep the Assassin and target the transferred Bishop", () => {
    for (const gold of [0, 1]) {
        const view = draft(4, 1, support.chars.slice(4), ["2_1", "3_1"]);
        view.setup.districts.unique.theater = 2;
        view.room.playerDistricts[0][1] = support.district("theater");
        view.room.playerGold[1] = gold;
        const bot = createBot(api);
        assert.equal(pick(bot, view), "5_1");
        view.room.theaterAction = {position: 2, total: 2};
        view.player.character = ["1_1"];
        assert.deepEqual(bot.decide(view).args, [gold ? 0 : 1]);
        if (!gold) {
            turn(view, "1_1", "assassin-action");
            const kill = bot.decide(view);
            assert.equal(kill.event, "kill-character");
            assert.deepEqual(kill.args, ["5_1"]);
        }
    }
});

test("the Puppeteer saves the known role for the correct destination after swapping two rivals", () => {
    const view = draft(6, 1, support.chars.slice(2), [], ["1_4", ...support.chars.slice(1)]);
    const {room, player} = view;
    room.playerGold[1] = 3;
    const bot = createBot(api);
    assert.equal(pick(bot, view), "3_1");
    assert.deepEqual(bot.decide(view).args, [0]);
    turn(view, "1_4", "puppeteer-action");
    assert.deepEqual(bot.decide(view).args, [room.turnId, [0, 5]]);
    Object.assign(player, {action: "puppeteer-predict", puppeteerGuesses: []});
    room.puppeteerMarks = [{slot: 0}, {slot: 5}];
    const first = bot.decide(view);
    assert.equal(first.event, "puppeteer-guess");
    assert.notEqual(first.args[2], "3_1");
    player.puppeteerGuesses.push({slot: 0, guess: first.args[2]});
    room.puppeteerMarks[0].predicted = true;
    assert.deepEqual(bot.decide(view).args, [room.turnId, 5, "3_1"]);
});

test("the crown distinguishes an ordinary returning discard from one or more House exclusions", () => {
    const all = [...support.chars, "9_1"];
    const full = draft(8, 0, all.filter(r => r !== "3_1"), [], all);
    const paths = view => theaterDraft({...context(api, view), weights: defaultWeights}).get("1_1");
    const ordinary = paths(full);
    assert.equal(rivalCanAct(context(api, full), "3_1"), true);
    assert.ok(ordinary.returns);
    assert.ok(ordinary.result.holders["3_1"][7] > 0);
    const two = draft(4, 0, ["1_1", "4_1", "5_1", "6_1", "7_1"], ["8_1"]);
    for (const view of [full, two]) {
        const {room, player} = view;
        const count = view === full ? 1 : 2;
        view.setup.districts.unique.conspirators_house = count;
        room.roleHistory = {"4_1": {round: 4, districts: Array(count).fill({district: "conspirators_house"})}};
        room.playerDistricts[0] = cards("temple church prison market tavern theater");
        player.hand = cards("castle tavern market prison temple");
        room.playerHand[0] = player.hand.length;
        if (view === full) {
            const forced = paths(full);
            assert.equal(forced.returns, false);
            assert.equal(forced.result.holders["3_1"], undefined);
        }
        const available = player.choose.slice(1);
        const bot = make();
        assert.equal(pick(bot, view), "1_1");
        assert.deepEqual(bot.decide(view).args, [0]);
        turn(view, "1_1", "assassin-action");
        const kill = bot.decide(view);
        assert.equal(kill.event, "kill-character");
        assert.ok(available.includes(kill.args[0]));
    }
});

test("an extra draft is valuable only while another round is likely and only for the first Theater", () => {
    const view = draft(4, 1, support.chars.slice(4), ["2_1", "3_1"]);
    view.room.playerDistricts[0] = cards("manor market temple");
    const ctx = context(api, view);
    assert.ok(theaterValue(ctx, ctx.me.city) > 0);
    assert.equal(theaterValue(ctx, [...ctx.me.city, support.district("theater")]), 0);
    assert.equal(theaterValue({...ctx, final: true}, ctx.me.city), 0);
    assert.equal(theaterValue({...ctx, closest: 1}, ctx.me.city), 0);
    assert.equal(theaterValue(ctx, [...ctx.me.city, ...cards("prison market castle")]), 0);
});

test("the Arsenal can remove a recurring exchange even when its owner trails in points", () => {
    const view = draft(4, 1, support.chars.slice(4), ["2_1", "3_1"]);
    const {room} = view;
    room.playerDistricts[0] = cards("manor market temple");
    room.playerDistricts[1] = cards("arsenal church");
    room.playerDistricts[2] = cards("theater");
    room.playerScore = [13, 9, 6, 8];
    room.playerCharacter = [[0], [0], [0], [0]];
    turn(view, "5_1", null);
    Object.assign(room, {tookResource: true, buildDistricts: 0});
    const move = make().decide(view);
    assert.equal(move.event, "arsenal-destroy");
    assert.deepEqual(move.args, [2, 0, 0]);
});

test("the same public draft sends the same command through the engine under different hidden assignments", t => {
    for (const first of ["8_3", "1_3"]) {
        const {game} = support.createRoom(6);
        t.after(() => game.clearTurnTimer());
        const {room, state} = game;
        const board = draft(6, 5, ["7_2", "9_4"], ["6_4"], lineup);
        const {setup} = board;
        game.userEvent("host", "start-game", [lineup, setup.districts.unique, null, support.timer, setup.districts.basic]);
        assert.equal(room.phase, 1);
        const seats = room.playerSlots;
        Object.assign(room, board.room, {playerSlots: seats, currentPlayer: 0, playerCharacter: Array.from({length: 6}, () => [])});
        state.characterDeck = lineup.filter(r => !["6_4", "5_4"].includes(r));
        state.discarded = ["5_4"];
        Object.assign(state.players[0], {action: "choose", choose: state.characterDeck});
        state.players[5].hand = board.player.hand;
        const order = [first, "2_3", "3_1", "4_1", first === "8_3" ? "1_3" : "8_3"];
        for (const [s, role] of order.entries())
            game.userEvent(seats[s], "take-character", [state.characterDeck.indexOf(role)]);
        const bot = make();
        const act = () => {
            const {gameSetup, ...visible} = room;
            const decision = bot.decide({room: visible, player: state.players[5], slot: 5, setup});
            game.userEvent(seats[5], decision.event, decision.args);
            return decision;
        };
        assert.deepEqual(state.players[5].choose, ["7_2", "9_4"]);
        assert.equal(act().event, "take-character");
        assert.equal(room.phase, 1.5);
        assert.deepEqual(act().args, [0]);
        assert.equal(room.phase, 2);
        assert.deepEqual(state.players[0].character, ["7_2"]);
        assert.deepEqual(state.players[5].character, [first]);
    }
});

test("an empty hand does not rule out a finishing capture by the crown", () => {
    const view = draft(6, 0, ["2_3", "4_1", "5_4", "7_2", "9_4"], ["6_4"], lineup);
    Object.assign(view.room, {roundNumber: 9, king: 4, playerCharacter: [[], [], [], [], [0], [0]],
        playerGold: [2, 3, 4, 5, 3, 6], playerHand: [2, 2, 0, 5, 0, 1], playerScore: [25, 16, 20, 26, 28, 25],
        playerDistricts: [
            "castle theater sloboda exchange docks",
            "barracks market observatory temple manor",
            "palace castle church necropolis seminary",
            "gold_mine masons_guild haunted_quarter watchtower manor cathedral",
            "harbor dragon_gate monastery flea_market manor trading_post",
            "papal_residence basilica fortress museum monastery"
        ].map(cards)});
    view.knownHands = {3: ["judicial_chamber", "prison", "manor"]};
    view.player.hand = cards("barracks monastery");
    const tree = theaterDraft({...context(api, view), weights: defaultWeights}).get("7_2");
    assert.equal(tree.outlook[4]["8_3"].capture, true);
    assert.ok(tree.result.holders["8_3"][4] > tree.result.holders["8_3"][5]);
    const bot = make();
    assert.equal(pick(bot, view), "7_2");
    assert.deepEqual(bot.decide(view).args, [4]);
});

test("a projected seventh district must be affordable, transferable and add a city space", () => {
    const view = draft(6, 5, ["7_2", "9_4"], ["6_4"], lineup);
    view.setup.rules.duplicateLimit = 0;
    const ctx = context(api, view);
    const seat = ctx.rivals.find(p => p.slot === 0);
    const closes = (city, coins) => canCloseByCapture(ctx, seat, [{slot: 1, left: 4, city: cards(city)}], coins);
    assert.equal(closes("great_wall docks", 4), true);
    assert.equal(closes("great_wall docks", 3), false);
    assert.equal(closes("keep trading_post", 2), false);
    assert.equal(closes("keep trading_post", 3), true);
    assert.equal(closes("temple", 3), false);
    assert.equal(closes("catacombs", 3), false);
    view.room.playerCharacter[1] = ["5_1"];
    assert.equal(closes("docks", 3), false);
});

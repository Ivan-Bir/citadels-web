import test from "node:test";
import assert from "node:assert/strict";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";
import {adaptiveFactories} from "../bot/strategies.mjs";
import {observeBlackmail} from "../bot/memory.mjs";
import {varyThreat} from "../bot/bluff.mjs";

const cards = text => text.split(" ").filter(Boolean).map(support.district);
const make = () => adaptiveFactories[2](api);
function lineup(rank8 = "8_2") {
    const setup = api.getDefaultSetup(5);
    setup.characters = ["1_3", "2_2", "3_2", "4_4", "5_2", "6_2", "7_3", rank8, "9_1"];
    setup.districts.basic.castle = 5;
    Object.assign(setup.districts.unique, {great_wall: 1, necropolis: 1, catacombs: 1, framework: 1});
    setup.timer.enabled = false;
    return setup;
}

// All decisions use the same five public cities and the acting seat's
// own messages. Only the engine and the Blackmailer know the real token
function play(t, role, {genuine, pending = false, response = false}) {
    const artist = role === "9_1";
    const setup = lineup(role[0] === "8" ? role : "8_2");
    const {game} = support.createRoom(5);
    t.after(() => game.clearTurnTimer());
    const {room, state} = game;
    game.userEvent("host", "start-game", [setup.characters, setup.districts.unique, null, setup.timer,
        setup.districts.basic, {starting: setup.starting, rules: setup.rules}]);
    assert.equal(room.phase, 1);
    const roles = ["2_2", "3_2", "4_4", pending ? "9_1" : "5_2", role];
    const cities = [
        artist ? "barracks prison fortress harbor" : "imperial_treasury manor castle harbor",
        "manor church market prison trading_post monastery castle",
        "palace monastery church castle",
        pending ? "great_wall palace town_hall cathedral" : "docks manor castle necropolis",
        "palace town_hall castle barracks manor"
    ].map(cards);
    Object.assign(room, {phase: 2, king: 2, ender: 1, currentPlayer: 4, currentCharacter: role,
        roundNumber: 8, turnId: pending ? 39 : 40, tookResource: response, incomeAction: false,
        buildDistricts: -1, blackmailed: [role], characterFace: ["1_3", pending ? "5_2" : artist ? "8_2" : "9_1"]});
    if (role === "6_2") room.characterFace = ["7_3", "8_2"];
    state.currentIndCharacter = Number(role[0]);
    state.trueBlackmailed = genuine ? role : "3_2";
    state.players[0].trueBlackmailed = state.trueBlackmailed;
    const gold = [artist ? 0 : 1, 0, 0, 0, response ? 3 : role === "6_2" ? 2 : 1];
    const remaining = {...setup.districts.basic, ...setup.districts.unique};
    let instance = 0;
    for (const [slot, id] of roles.entries()) {
        state.characterRoles[id] = slot;
        room.playerCharacter[slot] = [pending && slot === 3 ? 0 : id];
        const hand = slot === 4 && pending ? cards("market harbor") : [];
        Object.assign(state.players[slot], {character: [id], hand, choose: null,
            action: response && slot === 4 ? "blackmailed-response" : null});
        room.playerDistricts[slot] = cities[slot];
        for (const card of cities[slot]) card.instanceId = "district-" + ++instance;
        for (const card of [...cities[slot], ...hand]) assert.ok(--remaining[card.type] >= 0);
        room.playerGold[slot] = gold[slot];
        room.playerHand[slot] = hand.length;
        const score = api.calculateDistrictScoreDetails(cities[slot], {firstCityBonus: slot === 1 ? 4 : 0, gold: gold[slot]});
        room.playerScoreDetails[slot] = score;
        room.playerScore[slot] = score.total;
    }
    state.districtDeck = Object.entries(remaining).flatMap(([type, n]) =>
        Array.from({length: n}, () => support.district(type)));
    room.districtDeckCount = state.districtDeck.length;
    const bots = roles.map(make);
    const moves = [];
    for (let step = 0; room.phase && step < 18; step++) {
        const slot = room.currentPlayer;
        const {gameSetup, ...visible} = room;
        const move = bots[slot].decide({room: visible, setup, slot, player: state.players[slot]});
        if (slot === 4) moves.push(move);
        const rev = room.stateRevision;
        game.userEvent(room.playerSlots[slot], move.event, move.args);
        assert.ok(room.stateRevision > rev, move.event);
    }
    assert.equal(room.phase, 0);
    const answer = moves.find(m => m.event === "blackmailed-response");
    return {moves, answer, points: room.playerScore[4], won: room.winnerPlayers.includes(4)};
}

test("the Artist pays one and wins on two decorations against either side of the token", t => {
    for (const genuine of [true, false]) {
        const {moves, answer, points, won} = play(t, "9_1", {genuine});
        assert.deepEqual(moves[0].args, ["coins"]);
        assert.equal(moves[0].coins.winChance, 1);
        assert.equal(answer.fee, 1);
        assert.deepEqual(answer.args, ["yes"]);
        assert.equal(answer.afterPayment.decorations, 2);
        assert.equal(answer.afterLoss.score, 20);
        assert.equal(moves.filter(m => m.event === "beautify").length, 2);
        assert.equal(points, 23);
        assert.equal(answer.afterPayment.score, points);
        assert.ok(won);
    }
});

for (const role of ["8_2", "8_3"]) {
    test(role + " can still pay and win with one military collection", t => {
        const {moves, answer, points, won} = play(t, role, {genuine: true, response: true});
        assert.deepEqual(answer.args, ["yes"]);
        assert.ok(answer.afterPayment.wins);
        assert.ok(!answer.afterLoss.wins);
        assert.equal(moves.filter(m => m.event === "take-income").length, 1);
        assert.ok(moves.some(m => m.event === (role === "8_2" ? "exchange-districts" : "seize-district")));
        assert.equal(points, 23);
        assert.equal(answer.afterPayment.score, points);
        assert.ok(won);
    });

    test(role + " risks refusal when a pending Artist can beat the paid build", t => {
        const bluff = play(t, role, {genuine: false, pending: true});
        const real = play(t, role, {genuine: true, pending: true});
        for (const branch of [real, bluff]) {
            assert.deepEqual(branch.moves[0].args, ["coins"]);
            assert.deepEqual(branch.answer.args, ["no"]);
            assert.equal(branch.answer.afterPayment.wins, false);
            assert.equal(branch.answer.afterBluff.wins, true);
        }
        assert.deepEqual(real.answer, bluff.answer);
        assert.equal(real.won, false);
        assert.equal(bluff.won, true);
        assert.equal(bluff.points, role === "8_2" ? 24 : 26);
        assert.equal(bluff.answer.afterBluff.score, bluff.points);
    });
}

test("the Alchemist can foresee a reply when ranks seven and eight are both face up", t => {
    const bluff = play(t, "6_2", {genuine: false, pending: true});
    const real = play(t, "6_2", {genuine: true, pending: true});
    assert.deepEqual(bluff.moves[0].args, ["coins"]);
    assert.deepEqual(bluff.answer.args, ["no"]);
    assert.deepEqual(bluff.answer, real.answer);
    assert.equal(bluff.answer.afterPayment.score, 22);
    assert.equal(bluff.answer.afterPayment.wins, false);
    assert.equal(bluff.answer.afterBluff.wins, true);
    assert.equal(bluff.points, 24);
    assert.ok(bluff.won && !real.won);
});

function pressureView() {
    const setup = lineup();
    setup.characters[8] = "9_3";
    const room = {roundNumber: 2, turnId: 7, stateRevision: 10, phase: 2, currentCharacter: "2_2", currentPlayer: 0,
        characterInGame: setup.characters, king: 0, characterFace: ["1_3", "8_2"], playerSlots: ["a", "b", "c", "d", "e"],
        playerCharacter: [["2_2"], [0], [0], [0], [0]], playerDistricts: [[], [], [], [], []],
        playerHand: [4, 4, 4, 4, 4], playerGold: [2, 2, 2, 2, 2], playerScore: [0, 0, 0, 0, 0],
        citySize: 7, ender: null, tax: 4, districtDeckCount: 40, districtDiscardCount: 0,
        blackmailed: ["3_2", "6_2"], players: {0: {trueBlackmailed: "3_2"}}};
    const blackmail = observeBlackmail(undefined, {...room, stateRevision: 9}, room, 1);
    Object.assign(room, {playerCharacter: [["2_2"], ["3_2"], [0], [0], [0]], currentCharacter: "3_2",
        currentPlayer: 1, stateRevision: 11, tookResource: true, buildDistricts: -1});
    room.playerGold[1] = 4;
    const player = {action: "blackmailed-response", character: ["3_2"], hand: cards("palace monastery trading_post catacombs")};
    return {setup, room, player, slot: 1, blackmail};
}

test("a Collector in the lineup cannot corrupt the reconstructed odds or reveal a private token", () => {
    const view = pressureView();
    const {board} = view.blackmail;
    assert.equal(board.tax, 4);
    assert.equal(board.ender, null);
    assert.equal(board.players, undefined);
    assert.equal(board.playerGold[1], 2);
    const response = make().decide(view);
    assert.ok(Number.isFinite(response.threat.chance));
    view.room.players[0].trueBlackmailed = "6_2";
    view.room.tax = 0;
    view.room.playerGold[1] = 5;
    assert.deepEqual(make().decide(view).threat, response.threat);
    delete board.tax;
    assert.ok(Number.isFinite(make().decide(view).threat.chance));
});

test("Wizard and Alchemist at the first draft: the ordinary resource did not make the Wizard a richer target", () => {
    const view = pressureView();
    const {room, setup, blackmail} = view;
    setup.characters = ["1_2", "2_2", "3_2", "4_4", "5_2", "6_2", "7_3", "8_2", "9_2"];
    for (const board of [room, blackmail.board]) {
        Object.assign(board, {roundNumber: 1, tax: 0, characterFace: ["1_2", "7_3"], characterInGame: setup.characters});
    }
    room.playerDistricts[0] = cards("framework");
    room.playerGold[0] = 1;
    room.playerScore[0] = 3;
    room.playerHand[0] = 3;
    const decision = make().decide(view);
    assert.equal(decision.event, "blackmailed-response");
    assert.ok(decision.threat.chance < 0.5);
    assert.deepEqual(decision.args, ["no"]);
    // Taking a card in place of two coins changes the budget but cannot
    // change the purse the Blackmailer saw at the time of placement
    room.playerGold[1] = 2;
    room.playerHand[1]++;
    view.player.hand.push(support.district("manor"));
    const afterDraw = make().decide(view);
    assert.equal(afterDraw.fee, 1);
    assert.deepEqual(afterDraw.threat, decision.threat);
});

test("close threats can change sides without changing targets or sacrificing a clear advantage", () => {
    const ctx = {room: {phase: 2, roundNumber: 3}, players: 5, closest: 4, player: {hand: []}};
    const pair = [{role: "3_2", score: 3, bluffScore: 2}, {role: "7_3", score: 2.9, bluffScore: 2}];
    assert.deepEqual(varyThreat(ctx, pair), pair);
    const real = new Set();
    for (const type of Object.keys(api.districts)) {
        ctx.player.hand = [support.district(type)];
        const line = varyThreat(ctx, pair);
        assert.deepEqual(line, varyThreat(ctx, pair));
        assert.deepEqual(new Set(line), new Set(pair));
        real.add(line[0].role);
        assert.deepEqual(varyThreat({...ctx, closest: 2}, pair), pair);
        const poor = [pair[0], {...pair[1], score: 0.2}];
        assert.deepEqual(varyThreat(ctx, poor), poor);
    }
    assert.equal(real.size, 2);
});

function draftView() {
    const setup = lineup();
    return {setup, slot: 0, player: {action: "choose", character: [], hand: cards("castle manor"),
        choose: ["2_2", "3_2", "4_4", "6_2", "7_3", "9_1"]},
        room: {phase: 1, roundNumber: 2, stateRevision: 30, turnId: 5, currentCharacter: "0", currentPlayer: 0,
            playerSlots: ["a", "b", "c", "d", "e"], playerCharacter: [[], [], [], [], []], king: 0,
            characterInGame: setup.characters, characterFace: ["1_3", "8_2"], playerDistricts: [[], [], [], [], []],
            playerGold: [2, 2, 2, 2, 2], playerHand: [2, 3, 3, 3, 3], playerScore: [0, 0, 0, 0, 0],
            citySize: 7, tax: 0, ender: null, districtDeckCount: 43, districtDiscardCount: 3}};
}

test("in a fresh city an ordinary build does not imply someone drafted the Artist", () => {
    const view = draftView();
    const option = make().decide(view).ranking.find(o => o.role === "2_2");
    const chance = role => Object.values(option.scenario.holders[role]).reduce((s, n) => s + n, 0);
    assert.ok(chance("9_1") > 0 && chance("9_1") < 0.4);
    assert.ok(chance("7_3") > chance("9_1"));
    assert.ok(chance("6_2") > chance("9_1"));
});

test("a finishing Artist prices only decorations paid for after construction", () => {
    const view = draftView();
    const {room, player} = view;
    room.playerDistricts[0] = cards("castle monastery market barracks prison tavern");
    player.hand = cards("manor");
    room.playerHand[0] = 1;
    const artist = gold => {
        room.playerGold[0] = gold;
        room.playerScore[0] = api.calculateDistrictScore(room.playerDistricts[0], {gold});
        const pick = make().decide(view).ranking.find(o => o.role === "9_1");
        assert.deepEqual(pick.builds, ["manor"]);
        return pick;
    };
    const tight = artist(1);
    const spare = artist(3);
    assert.equal(tight.ability, 0);
    assert.equal(artist(2).ability, 1);
    assert.equal(spare.ability, 3);
    assert.equal(spare.race.total - tight.race.total, 3);
    room.playerDistricts[0][5] = support.district("imperial_treasury");
    assert.equal(artist(2).ability, 0);
    assert.equal(artist(3).ability, 1);
});

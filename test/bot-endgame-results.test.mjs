import assert from "node:assert/strict";
import test from "node:test";
import support from "../test-support/game.cjs";
import api from "../public/setup.js";
import rules from "../public/rules.js";
import {serverFactory} from "../bot/server-strategy.mjs";
import {createPlanner} from "../bot/planner.mjs";

const cards = types => types ? types.split(" ").map(support.district) : [];

// Compare the actual winner after an expert decision and its alternative.
// Both planners must agree before the engine is allowed to advance
function lastTurn({roles, cities, hand, gold, size = 7, limit = 1, ender = 1, slot = 0, king = 3,
    action = null, took = true, income = false}) {
    const {game} = support.createRoom(4, (_, event, text) => {
        if (event === "message" || event === "setup-error") assert.fail(text);
    });
    const {room, state} = game;
    const setup = api.getDefaultSetup(4);
    setup.rules.citySize = size;
    for (const role of roles) setup.characters[Number(role[0]) - 1] = role;
    setup.districts.unique = Object.fromEntries(api.uniqueIds.map(id => [id, 1]));
    const send = (i, event, ...args) => game.userEvent(room.playerSlots[i], event, args);
    send(0, "start-game", setup.characters, setup.districts.unique, null, support.timer,
        setup.districts.basic, {rules: setup.rules, starting: setup.starting});
    assert.equal(room.phase, 1);
    const role = roles[slot];
    Object.assign(room, {phase: 2, currentPlayer: slot, currentCharacter: role, turnId: 32, roundNumber: 8,
        king, ender, tookResource: took, incomeAction: income, buildDistricts: limit, roleHistory: {},
        characterFace: setup.characters.filter(id => !roles.includes(id)).slice(-2)});
    Object.assign(state, {currentIndCharacter: Number(role[0]), lastAgedRound: 7,
        characterRoles: {}, firstBuilding: false, alchemistCoins: 0});
    for (const [i, id] of roles.entries()) {
        state.characterRoles[id] = i;
        const player = state.players[i];
        Object.assign(player, {character: [id], choose: null, action: i === slot ? action : null,
            hand: i === slot ? cards(hand) : []});
        room.playerCharacter[i] = [id];
        room.playerDistricts[i] = cards(cities[i]);
        room.playerGold[i] = gold[i];
        room.playerHand[i] = player.hand.length;
    }
    state.turnStartCitySize = api.getCityDistrictCount(room.playerDistricts[slot]);
    game.refreshScoreDetails();
    const expert = serverFactory(api), worker = createPlanner(api, rules);
    function decide() {
        const slot = room.currentPlayer;
        const view = {slot, setup, player: state.players[slot], room, knownHands: {}, knownDiscard: [], mirrorCopies: new Set()};
        const move = expert.decide(structuredClone(view));
        const reply = worker({id: String(room.stateRevision), view: structuredClone(view)});
        assert.deepEqual([reply.event, ...reply.args], [move.event, ...move.args]);
        return move;
    }
    function play() {
        const moves = [];
        for (let i = 0; i < 10 && room.phase; i++) {
            const move = decide();
            moves.push(move);
            send(room.currentPlayer, move.event, ...move.args);
        }
        assert.equal(room.gameEndReason, "completed");
        return moves;
    }
    return {room, state, send, decide, play};
}

for (const [role, city, rival, hand, coins, expected, score] of [
    ["6_4", "manor palace church barracks watchtower", "watchtower temple tavern prison market manor palace",
        "castle harbor", 4, ["harbor"], 19],
    ["6_1", "manor palace artisans_court imperial_treasury", "watchtower temple tavern prison market castle palace",
        "church", 2, [], 20],
    ["7_1", "map_room castle manor", "watchtower temple tavern prison manor castle palace",
        "cathedral harbor market castle manor", 6, ["harbor", "market"], 21]
]) {
    test("last turn compares income, passing and nominal cost across build depths for " + role, () => {
        const start = () => lastTurn({roles: [role, "5_1", "2_1", "4_1"],
            cities: [city, rival, "temple prison", "manor church"], hand, gold: [coins, role === "7_1" ? 2 : 0, 0, 0],
            income: role === "6_4", limit: role === "7_1" ? 3 : 1});
        const {room, play} = start();
        play();
        const built = room.playerDistricts[0].slice(cards(city).length).map(c => c.type);
        assert.deepEqual(built.sort(), expected);
        assert.deepEqual([room.playerScore[0], room.playerScore[1]], [score, score]);
        assert.deepEqual(room.winnerPlayers, [0]);
        const losing = start();
        losing.send(0, "build", 0);
        losing.play();
        assert.deepEqual(losing.room.winnerPlayers, [1]);
    });
}

test("the Magistrate can refuse a real warrant that would lose an Ivory Tower victory", () => {
    function finish(tower, override) {
        const {room, state, send, decide} = lastTurn({roles: ["1_3", "2_1", "4_1", "8_1"],
            cities: [tower + " tavern temple", "palace castle harbor", "market watchtower", "manor prison"],
            hand: "old_chest", gold: [0, 0, 0, 3], size: 3, slot: 3, king: 2, ender: 0, action: "warlord-action"});
        room.magistrated = ["3_1", "6_1", "8_1"];
        state.trueMagistrated = state.players[0].trueMagistrated = "8_1";
        send(3, "destroy", 2, 1);
        send(3, "build", 0);
        const move = decide();
        assert.equal(move.event, "magistrate-open");
        send(0, move.event, override ?? move.args[0]);
        send(3, "end-turn");
        assert.equal(room.gameEndReason, "completed");
        return {answer: move.args[0], score: room.playerScore[0], winners: room.winnerPlayers};
    }
    assert.deepEqual(finish("ivory_tower"), {answer: "no", score: 16, winners: [0]});
    assert.deepEqual(finish("ivory_tower", "yes").winners, [1]);
    assert.equal(finish("cathedral").answer, "yes");
});

test("the Emperor can forgo a coin when crowning the only payer gives the Memorial victory", () => {
    function finish(force) {
        const {room, send, decide, play} = lastTurn({roles: ["4_2", "1_1", "2_1", "3_1"],
            cities: ["palace castle", "tavern church watchtower", "memorial palace castle", "market temple"],
            hand: "harbor", gold: [0, 0, 1, 0], size: 3, king: 1, action: "emperor-action", income: true, took: false});
        const move = decide();
        assert.equal(move.event, "emperor-crown");
        send(0, move.event, force ?? move.args[0], move.args[1]);
        if (!force) {
            assert.equal(room.king, 3);
            assert.equal(move.crown.payment, null);
            assert.equal(room.playerGold[0], 0);
        }
        play();
        return room;
    }
    const room = finish();
    assert.deepEqual(room.winnerPlayers, [0]);
    assert.deepEqual([room.playerScore[0], room.playerScore[2]], [15, 14]);
    assert.deepEqual(finish(2).winnerPlayers, [2]);
});

test("a Magistrate refuses a refund that would fund the Bandit's winning Treasury", () => {
    function finish(override) {
        const {room, state, send, decide} = lastTurn({roles: ["1_3", "2_4", "4_1", "8_1"],
            cities: ["ivory_tower temple tavern", "imperial_treasury manor palace", "market watchtower", "manor prison"],
            hand: "map_room", gold: [0, 0, 0, 5], size: 3, slot: 3, king: 2, ender: 0, action: "warlord-action"});
        room.banditMarks = {tribute: "3_1", share: "8_1"};
        room.banditShareSlot = 3;
        state.banditRecipient = 1;
        room.magistrated = ["3_1", "6_1", "8_1"];
        state.trueMagistrated = state.players[0].trueMagistrated = "8_1";
        send(3, "destroy", 2, 1);
        send(3, "build", 0);
        const move = decide();
        assert.equal(move.event, "magistrate-open");
        send(0, move.event, override ?? move.args[0]);
        send(3, "end-turn");
        assert.equal(room.gameEndReason, "completed");
        return room;
    }
    const room = finish();
    assert.deepEqual(room.winnerPlayers, [0]);
    assert.deepEqual([room.playerScore[0], room.playerScore[1]], [16, 15]);
    const accepted = finish("yes");
    assert.deepEqual([accepted.playerGold[1], accepted.playerGold[3]], [2, 3]);
    assert.equal(accepted.playerScore[1], 17);
    assert.deepEqual(accepted.winnerPlayers, [1]);
});

test("the Emperor takes the Memorial owner's coin when it funds a winning Cathedral", () => {
    for (const payer of [2, 3]) {
        const cities = ["palace castle", "palace castle market", "market temple", "market temple"];
        const gold = [0, 0, 0, 0];
        gold[payer] = 1;
        cities[payer] = "memorial temple tavern";
        const {room, play} = lastTurn({roles: ["4_2", "1_1", "2_1", "3_1"], cities, gold, hand: "cathedral",
            size: 3, king: 1, action: "emperor-action", income: true, took: false});
        assert.deepEqual(play()[0].args, [payer, "coin"]);
        assert.equal(room.king, payer);
        assert.deepEqual(room.winnerPlayers, [0]);
        assert.deepEqual([room.playerScore[0], room.playerScore[1], room.playerScore[payer]], [16, 15, 12]);
    }
});

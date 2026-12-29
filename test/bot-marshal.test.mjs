import test from "node:test";
import assert from "node:assert/strict";
import {createBotClient} from "../bot/client.mjs";
import {adaptiveFactories} from "../bot/strategies.mjs";
import {botPreset} from "../bot/tools/bot-preset.mjs";
import {context} from "../bot/position.mjs";
import {marshalFinish} from "../bot/marshal.mjs";
import {defaultWeights} from "../bot/index.mjs";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";

const cards = s => s ? s.split(" ").map(support.district) : [];

// The full turn runs through the actual room and client. Only the test
// harness may see another seat's private state or the genuine warrant
function finish({cities, gold, hand, ender = null, tax = false, income = false, warrant = false, points = []}) {
    const moves = [];
    const {game} = support.createRoom(6, (target, event, data) => {
        if (event === "message" || event === "setup-error") assert.fail(data);
        if (target === "host" || target.has?.("host")) client.receive(event, data);
    });
    const client = createBotClient({userId: "host", send(event, ...args) {
        moves.push([event, ...args]);
        game.userEvent("host", event, args);
    }}, adaptiveFactories[2](api));
    const setup = botPreset();
    setup.characters = ["1_3", "2_3", "3_1", "4_1", "5_4", "6_4", "7_1", "8_3", tax ? "9_3" : "9_4"];
    game.userEvent("host", "start-game", [setup.characters, setup.districts.unique, null,
        support.timer, setup.districts.basic]);
    const {room, state} = game;
    Object.assign(room, {phase: 2, currentCharacter: "8_3", currentPlayer: 0, turnId: 48, king: 2, roundNumber: 8,
        tookResource: true, incomeAction: income, buildDistricts: 1, characterFace: [setup.characters[8]], ender,
        magistrated: warrant ? ["3_1", "8_3"] : [], roleHistory: {}});
    Object.assign(state, {currentIndCharacter: 8, characterRoles: {}, firstBuilding: false, trueMagistrated: warrant ? "8_3" : null});
    for (const [s, id] of ["8_3", "1_3", "4_1", "2_3", "6_4", "3_1"].entries()) {
        state.characterRoles[id] = s;
        room.playerCharacter[s] = [id];
        room.playerDistricts[s] = cards(cities[s]);
        room.playerGold[s] = s ? 0 : gold;
        const player = state.players[s];
        Object.assign(player, {character: [id], moneylenderPoints: points[s] ?? 0, hand: cards(s ? "" : hand),
            action: s ? null : "marshal-action", choose: null});
        room.playerHand[s] = player.hand.length;
    }
    game.refreshScoreDetails();
    game.userJoin({userId: "host", userName: "Marshal"});
    for (let i = 0; i < 8 && room.phase; i++) {
        assert.equal(room.currentPlayer, 0);
        assert.ok(client.act());
    }
    assert.equal(room.phase, 0);
    assert.deepEqual(room.winnerPlayers, [0]);
    return {room, moves};
}

test("a capture can win even when it helps the Ivory Tower's owner", () => {
    const {room, moves} = finish({gold: 3, ender: 1, cities: [
        "castle manor tavern prison church harbor", "castle palace tavern temple monastery watchtower harbor",
        "ivory_tower divination_tower barracks church", "palace castle harbor", "fortress cathedral manor",
        "monastery castle palace"]});
    assert.deepEqual(moves[0], ["seize-district", 2, 1]);
    assert.deepEqual([0, 1, 2].map(s => room.playerScore[s]), [24, 23, 15]);
});

test("the Marshal sets up a rainbow and a first city together instead of attacking the leader", () => {
    const {room, moves} = finish({gold: 6, hand: "manor", cities: [
        "castle church tavern prison harbor", "castle palace cathedral monastery town_hall barracks",
        "watchtower divination_tower castle church", "fortress town_hall palace cathedral castle",
        "fortress manor harbor", "monastery market palace"]});
    assert.deepEqual(moves.slice(0, 2), [["seize-district", 2, 1], ["build", 0]]);
    assert.equal(room.playerScore[0], 26);
    assert.equal(room.playerScore[1], 25);
});

test("a capture followed by spending down to zero preserves both points of military income", () => {
    const {room, moves} = finish({gold: 3, hand: "watchtower", tax: true, income: true, cities: [
        "imperial_treasury castle church market manor", "palace castle cathedral fortress town_hall manor",
        "prison castle harbor", "fortress town_hall palace cathedral castle", "church manor harbor", "market palace"]});
    assert.deepEqual(moves.map(m => m[0]), ["seize-district", "build", "take-income", "end-turn"]);
    assert.equal(room.playerGold[0], 2);
    assert.equal(room.playerScore[0], 28);
});

test("after taking a Prison, secure the lead with income instead of exposing Catacombs", () => {
    const {room, moves} = finish({gold: 5, hand: "catacombs", tax: true, income: true, warrant: true, cities: [
        "imperial_treasury castle church market manor tavern", "palace castle cathedral fortress harbor citadel",
        "prison castle harbor", "fortress town_hall palace cathedral castle", "church manor harbor", "market palace"]});
    assert.deepEqual(moves.map(m => m[0]), ["seize-district", "take-income", "end-turn"]);
    assert.equal(room.playerScore[0], 30);
    assert.equal(room.playerScore[1], 29);
});

test("the Marshal counts the tax from a proposed build before predicting the Collector's reply", () => {
    const setup = botPreset();
    setup.characters = ["1_3", "2_3", "3_1", "4_1", "5_1", "6_4", "7_1", "8_3", "9_3"];
    const room = {phase: 2, roundNumber: 8, turnId: 47, currentPlayer: 0, currentCharacter: "8_3", king: 2,
        playerCharacter: [["8_3"], ["1_3"], ["4_1"], ["2_3"], ["6_4"], [0]], characterInGame: setup.characters,
        playerDistricts: ["castle church tavern prison harbor", "castle palace cathedral monastery town_hall barracks",
            "watchtower divination_tower church", "fortress town_hall palace castle", "fortress manor harbor",
            "imperial_treasury palace castle harbor cathedral"].map(cards),
        playerScore: [13, 25, 6, 19, 12, 23], playerHand: [1, 0, 0, 0, 0, 0], playerGold: [7, 0, 0, 0, 0, 0],
        characterFace: ["3_1"], magistrated: [], citySize: 7, districtDeckCount: 20, districtDiscardCount: 10,
        buildDistricts: 1, tookResource: true, tax: 0};
    const player = {character: ["8_3"], hand: cards("manor"), action: "marshal-action"};
    const search = () => marshalFinish(context(api, {room, player, setup, slot: 0, weights: defaultWeights}));
    assert.equal(search(), undefined);
    room.characterFace = ["9_3"];
    room.playerCharacter[5] = ["3_1"];
    assert.equal(search().own.total, 26);
});

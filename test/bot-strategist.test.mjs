import test from "node:test";
import assert from "node:assert/strict";
import {createBotClient} from "../bot/client.mjs";
import {adaptiveFactories} from "../bot/strategies.mjs";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";

const cards = line => line ? line.split(" ").map(support.district) : [];
const roles = ["1_4", "2_4", "3_4", "4_2", "5_3", "6_4", "7_2", "8_4", "9_2"];

// Seat three plays through the ordinary client, including the server's
// revision check and the new public state after each accepted command
function turn({cities, gold, hand = "", balance = [], bonuses = [], round = 4, ender = null,
    income = true, resource = false, prepare}) {
    const moves = [];
    const {game} = support.createRoom(5, (to, event, data) => {
        if (event === "message" || event === "setup-error") assert.fail(data);
        if (to === "player-3" || to.has?.("player-3")) client.receive(event, data);
    });
    const client = createBotClient({userId: "player-3", send(event, ...args) {
        moves.push([event, ...args]);
        game.userEvent("player-3", event, args);
    }}, adaptiveFactories[2](api));
    const setup = api.getDefaultSetup(5);
    game.userEvent("host", "start-game", [roles, setup.districts.unique, null, support.timer, setup.districts.basic]);
    const {room, state} = game;
    Object.assign(room, {phase: 2, currentCharacter: "8_4", currentPlayer: 3, turnId: 5 * round, roundNumber: round,
        king: 1, tookResource: !resource, incomeAction: income, buildDistricts: 1, characterFace: ["7_2", "9_2"],
        ender, roleHistory: {}});
    Object.assign(state, {currentIndCharacter: 8, characterRoles: {}, firstBuilding: false});
    for (const [s, role] of ["3_4", "5_3", "1_4", "8_4", "4_2"].entries()) {
        state.characterRoles[role] = s;
        room.playerCharacter[s] = [role];
        room.playerDistricts[s] = cards(cities[s]);
        room.playerGold[s] = s === 3 ? gold : balance[s] ?? 0;
        const player = state.players[s];
        Object.assign(player, {character: [role], hand: cards(s === 3 ? hand : "manor"),
            moneylenderPoints: bonuses[s] ?? 0, action: s === 3 ? "strategist-action" : null, choose: null});
        room.playerHand[s] = player.hand.length;
    }
    prepare?.(room, state);
    game.refreshScoreDetails();
    game.userJoin({userId: "player-3", userName: "Strategist"});
    function act(event) {
        const revision = room.stateRevision;
        assert.ok(client.act());
        assert.equal(moves.at(-1)[0], event);
        assert.ok(room.stateRevision > revision);
        if (event === "strategist-return") assert.equal(moves.at(-1)[3], revision);
        return moves.at(-1).slice(1);
    }
    return {act, room, state, moves};
}

test("a Strategist with six gold returns the Castle and still builds the Sloboda", () => {
    const {act, room, state} = turn({gold: 4, balance: [4, 3, 2, 0, 6], bonuses: [0, 0, 2, 0, 1],
        hand: "monastery monastery sloboda keep", cities: ["fortress judicial_chamber", "palace dragon_gate",
            "cathedral church trading_post market", "poor_house prison barracks", "castle tavern architects_workshop"],
        prepare(room) { room.banditShareSlot = 0; }});
    assert.deepEqual(act("take-income"), [20]);
    assert.deepEqual(act("strategist-return").slice(0, 2), [4, 0]);
    assert.equal(room.playerGold[3], 6);
    assert.equal(room.playerGold[4], 10);
    assert.equal(state.players[4].hand.at(-1).type, "castle");
    assert.deepEqual(act("build"), [2]);
    assert.equal(room.playerGold[3], 0);
    assert.equal(room.playerScore[3], 15);
});

test("military income reaches the Gate's reserve before spending four gold on a winning Castle", () => {
    const {act, room} = turn({round: 8, resource: true, gold: 4, balance: [2, 5, 3, 0, 2], bonuses: [0, 0, 4, 0, 2],
        hand: "castle", cities: ["fortress judicial_chamber exchange basilica",
            "palace dragon_gate castle school_of_magic haunted_quarter", "cathedral church trading_post market den_of_thieves town_hall",
            "poor_house prison barracks sloboda monastery keep", "castle tavern architects_workshop library watchtower quarry"]});
    assert.deepEqual(act("take-resources"), ["coins"]);
    assert.deepEqual(act("take-income"), [40]);
    assert.deepEqual(act("strategist-return").slice(0, 2), [1, 1]);
    assert.equal(room.playerGold[3], 8);
    assert.equal(room.playerScore[1], 18);
    assert.deepEqual(act("build"), [0]);
    assert.equal(room.playerGold[3], 4);
    act("end-turn");
    assert.equal(room.playerScore[3], 29);
    assert.deepEqual(room.winnerPlayers, [3]);
});

test("a funded return preserves the extra military income of a subsequent red build", () => {
    const {act, room} = turn({gold: 5, hand: "barracks", cities: ["", "monastery", "", "prison", ""]});
    assert.deepEqual(act("strategist-return").slice(0, 2), [1, 0]);
    act("build");
    act("take-income");
    assert.equal(room.playerGold[3], 4);
});

test("a protected city, a Keep neighbor, a completed city and a Wall all constrain returns", () => {
    const {act} = turn({gold: 5, income: false, cities: ["dragon_gate castle", "manor keep monastery",
        "church barracks palace manor castle prison temple", "", "great_wall barracks"],
        prepare(room) { room.banditShareSlot = 0; }});
    assert.deepEqual(act("strategist-return").slice(0, 2), [1, 1]);
});

test("the bank and the Museum exhibits can make returning a rival district harmful", () => {
    const {act} = turn({gold: 6, income: false, ender: 0, cities: [
        "church barracks palace manor castle prison temple", "museum map_room imperial_treasury", "", "castle", ""],
        prepare(room) {
            room.playerDistricts[1][0].exposition = cards("manor market");
        }});
    act("end-turn");
});

const completed = "tavern manor temple church market barracks watchtower";

test("coins for the reserve beat a speculative draw when the return and build win together", () => {
    const {act, room} = turn({gold: 6, income: false, ender: 0, resource: true, hand: "tavern",
        cities: [completed, "dragon_gate palace cathedral fortress", "", "castle manor church prison market trading_post", ""]});
    assert.deepEqual(act("take-resources"), ["coins"]);
    assert.deepEqual(act("strategist-return").slice(0, 2), [1, 0]);
    act("build");
    act("end-turn");
    assert.deepEqual(room.winnerPlayers, [3]);
});

test("the Strategist can delay the Mine to reach a winning return", () => {
    const {act, room} = turn({gold: 6, income: false, ender: 0, resource: true, hand: "gold_mine",
        cities: [completed, "dragon_gate castle palace cathedral monastery", "", "cathedral castle palace", ""]});
    assert.deepEqual(act("take-resources"), ["coins"]);
    assert.deepEqual(act("strategist-return").slice(0, 2), [1, 0]);
    act("build");
    act("end-turn");
    assert.deepEqual(room.winnerPlayers, [3]);
});

test("returning a Manor before building the Gate wins on nominal cost", () => {
    const {act, room} = turn({gold: 6, income: false, ender: 0, hand: "dragon_gate",
        cities: ["castle manor temple church market watchtower keep", "", "", "imperial_treasury map_room manor", ""]});
    assert.deepEqual(act("strategist-return").slice(0, 2), [3, 2]);
    assert.deepEqual(act("build"), [0]);
    act("end-turn");
    assert.equal(room.playerScore[3], room.playerScore[0]);
    assert.deepEqual(room.winnerPlayers, [3]);
});

test("a cheap military build can raise the reserve without losing an income point", () => {
    const {act, room} = turn({gold: 5, hand: "watchtower", cities: ["", "castle", "", "prison", ""]});
    act("build");
    act("take-income");
    assert.equal(room.playerGold[3], 6);
    assert.deepEqual(act("strategist-return").slice(0, 2), [1, 0]);
});

test("a late builder with an empty hand should not get a free replay", () => {
    const {act} = turn({gold: 8, income: false, cities: ["", "dragon_gate", "castle", "", ""],
        prepare(room, state) {
            room.characterFace = ["7_2", "5_3"];
            room.playerCharacter[1] = [0];
            state.players[1].hand = [];
            room.playerHand[1] = 0;
            state.players[1].character = ["9_2"];
            delete state.characterRoles["5_3"];
            state.characterRoles["9_2"] = 1;
        }});
    assert.deepEqual(act("strategist-return").slice(0, 2), [2, 0]);
});

test("a split income can be collected in gold to reach the reserve", () => {
    const {act, room} = turn({gold: 4, cities: ["", "castle", "", "prison barracks money_changers", ""]});
    assert.deepEqual(act("mixed-income"), [0, 20]);
    assert.deepEqual(act("strategist-return").slice(0, 2), [1, 0]);
    assert.equal(room.playerGold[3], 6);
});

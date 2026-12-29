import assert from "node:assert/strict";
import test from "node:test";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";
import {serverFactory} from "../bot/server-strategy.mjs";
import {adaptiveFactories, expertFactory, expertModels} from "../bot/strategies.mjs";
import rules from "../public/rules.js";
import {distribution, planAttack} from "../bot/read-table.mjs";
import {bit} from "../bot/network.mjs";
import {context} from "../bot/position.mjs";
import {incoming} from "../bot/guard.mjs";

const cards = ids => ids.split(" ").filter(Boolean).map(support.district);

// Reduced observations from the independent review. A branch receives
// only its own offer and hand. No assignment or draw pile is supplied
function observation(slot, cities, gold, counts, scores) {
    const setup = api.getDefaultSetup(5);
    const room = {
        phase: 2, currentPlayer: slot, citySize: 7, roundNumber: 8, turnId: 39, stateRevision: 120,
        playerSlots: ["a", "b", "c", "d", "e"], king: 4,
        characterInGame: setup.characters, characterFace: [], playerCharacter: [[], [], [], [], []],
        playerGold: gold, playerHand: counts, playerDistricts: cities.map(cards), playerScore: scores,
        currentCharacter: "0", districtDeckCount: 47, districtDiscardCount: 8, tax: 0,
        tookResource: false, incomeAction: false, buildDistricts: 1, blackmailed: [], magistrated: []
    };
    return {slot, room, setup, player: {hand: [], character: [], action: null}};
}

function race() {
    const v = observation(1, [
        "barracks church market imperial_treasury manor watchtower",
        "monastery haunted_quarter town_hall tavern trading_post library",
        "town_hall castle prison harbor church tavern",
        "docks palace laboratory cathedral trading_post watchtower",
        "barracks manor dragon_gate prison palace temple"
    ], [2, 2, 3, 0, 1], [0, 1, 3, 1, 1], [21, 20, 18, 25, 23]);
    Object.assign(v.room, {phase: 1, roundNumber: 10, turnId: 42, king: 3, characterFace: ["2_1"],
        playerCharacter: [[0], [], [], [0], [0]], districtDeckCount: 14, districtDiscardCount: 15});
    Object.assign(v.player, {action: "choose", hand: cards("manor"), choose: ["1_1", "3_1", "4_1"]});
    v.knownDiscard = ["market", "harbor", "trading_post", "market", "market", "tavern"];
    return v;
}

test("first completion and all colors beat waiting for a Magician when all five cities have six spaces", () => {
    const v = race();
    const result = serverFactory(api).decide(v);
    assert.equal(result.event, "take-character");
    assert.equal(v.player.choose[result.args[0]], "1_1");
    assert.equal(result.ranking[0].race.total, 30);
    assert.ok(result.ranking[0].safeFinish);
    assert.ok(result.ranking[0].samples > 0);
    for (const entry of result.ranking) {
        assert.ok(Number.isFinite(entry.tableScore));
        for (const path of entry.table.paths) {
            assert.equal(new Set(path.who).size, 5);
            assert.equal(path.who[3], bit(entry.role));
            assert.ok(!path.who.includes(bit("2_1")));
            for (const flag of path.who.slice(0, 3))
                assert.ok(!v.player.choose.some(id => bit(id) === flag));
        }
    }
});

test("hypothetical game rooms leave views and the host random stream untouched and ignore private server data", t => {
    const v = race();
    const before = structuredClone(v);
    const forbidden = t.mock.method(Math, "random", () => { throw new Error("real RNG touched"); });
    const first = serverFactory(api).decide(v);
    assert.deepEqual(v, before);
    Object.assign(v.room, {players: {2: {hand: [{type: "manor"}]}}, discarded: ["8_1"], characterRoles: {"1_1": 4}});
    const second = serverFactory(api).decide(v);
    assert.deepEqual(second, first);
    assert.equal(forbidden.mock.callCount(), 0);
});

test("a blackmailed Architect compares two automatic draws after paying, losing the purse or refusing a bluff", () => {
    const v = observation(4, [
        "manor barracks docks seminary castle palace tavern",
        "school_of_magic prison fortress basilica monastery den_of_thieves",
        "harbor prison factory monument masons_guild monastery",
        "seminary docks prison papal_residence dragon_gate",
        "watchtower manor palace trading_post dragon_gate library"
    ], [1, 0, 2, 0, 0], [0, 0, 0, 2, 0], [27, 28, 26, 24, 26]);
    v.setup.characters = ["1_1", "2_2", "3_2", "4_1", "5_1", "6_1", "7_1", "8_2"];
    Object.assign(v.setup.districts.unique, {flea_market: 2, framework: 1, gold_mine: 1, old_chest: 1});
    Object.assign(v.room, {characterInGame: v.setup.characters, characterFace: ["8_2"],
        currentCharacter: "7_1", blackmailed: ["7_1"], ender: 0, buildDistricts: -1,
        playerCharacter: [["1_1"], ["5_1"], ["2_2"], ["3_2"], ["7_1"]]});
    v.knownDiscard = ["gold_mine", "framework"];
    v.player.character = ["7_1"];
    const move = serverFactory(api).decide(v);
    assert.equal(move.event, "take-resources");
    assert.deepEqual(move.args, ["coins"]);
    assert.ok(move.coins.winChance > move.draw.winChance);
    assert.ok(move.coins.afterBluff.drawChance > move.coins.afterLoss.drawChance);
});

test("the Seer can secure her budget before judging cards she must return", () => {
    const v = observation(1, [
        "map_room barracks prison manor", "trading_post monastery poor_house tavern palace",
        "trading_post monastery cathedral watchtower castle", "manor church market laboratory",
        "harbor school_of_magic watchtower prison philharmonic"
    ], [2, 3, 3, 2, 2], [3, 2, 2, 3, 1], [16, 15, 15, 13, 19]);
    v.setup.characters = ["1_2", "2_2", "3_3", "4_1", "5_4", "6_1", "7_3", "8_1", "9_3"];
    Object.assign(v.room, {characterInGame: v.setup.characters, characterFace: ["7_3", "8_1"], tax: 2,
        king: 2, currentCharacter: "3_3", buildDistricts: 2, playerCharacter: [["2_2"], ["3_3"], ["1_2"], [0], [0]],
        blackmailed: ["5_4", "9_3"], witched: "6_1", districtDeckCount: 5, districtDiscardCount: 35});
    Object.assign(v.player, {action: "seer-action", character: ["3_3"], hand: cards("temple docks")});
    const move = serverFactory(api).decide(v);
    assert.equal(move.event, "take-resources");
    assert.deepEqual(move.args, ["coins"]);
    assert.equal(adaptiveFactories[2](api).decide(v).event, "seer-action");
});

test("a revealed swap updates ownership once and leaves the pre-swap hypotheses intact", () => {
    const table = {order: [4, 1, 2, 3, 0], paths: [
        {who: [1, 2, 4, 8, 16], mass: 0.7}, {who: [1, 4, 2, 8, 16], mass: 0.3}
    ]};
    const ctx = {players: 5, slot: 4, player: {character: ["1_4"]}, room: {
        playerCharacter: [[0], [0], [0], [0], ["1_4"]], currentCharacter: "1_4",
        puppeteerMarks: [{slot: 1}, {slot: 2}]
    }};
    const odds = distribution(ctx, table);
    assert.equal(odds(1, "2_4"), 0.3);
    assert.equal(odds(2, "2_4"), 0.7);
    assert.deepEqual(table.order, [4, 1, 2, 3, 0]);
    ctx.room.currentCharacter = "2_4";
    ctx.room.playerCharacter[1] = ["2_4"];
    assert.equal(distribution(ctx, table)(2, "3_4"), 1);
});

test("rank one is still exposed to a free Warlord attack, unlike a Bishop", () => {
    const v = race();
    v.room.playerDistricts[1] = cards("manor watchtower");
    v.room.playerScore[1] = 32;
    const ctx = context(api, v);
    const options = ["1_1", "5_1"].map(role => ({role, tableScore: 0, table: {
        order: ctx.pickOrder, paths: [{mass: 1, who: [128, 8, 4, bit(role), 32]}]
    }}));
    incoming(ctx, options);
    assert.ok(options[0].incoming > 0);
    assert.equal(options[1].incoming, 0);
});

test("Bandit share values separate receipts, not the Moneylender's trade points", () => {
    const v = race();
    const ctx = context(api, v);
    ctx.player.action = "bandit-action";
    ctx.room.characterInGame = ["1_4", "2_4", "3_4", "4_2", "5_3", "6_4", "7_2", "8_4", "9_2"];
    ctx.room.characterFace = ["5_3", "9_2"];
    ctx.room.banditMarks = {};
    ctx.seatOdds = (slot, role) => Number({0: "3_4", 2: "6_4", 3: "7_2", 4: "4_2"}[slot] === role);
    ctx.player.banditDraft = "3_4";
    const merchant = ctx.rivals.find(p => p.slot === 2);
    merchant.city = cards("tavern trading_post market docks harbor");
    assert.equal(planAttack(ctx).args[2], "7_2");
});

test("every simulated first completion ends the round and awards the public tie-break winner", () => {
    const v = race();
    const simulations = [];
    const models = expertModels({createSimulation(random) {
        const game = rules.createSimulation(random);
        simulations.push(game.room);
        return game;
    }});
    expertFactory(api, models).decide(v);
    const completed = simulations.filter(room => Object.values(room.playerDistricts)
        .some(city => api.getCityDistrictCount(city) >= room.citySize));
    assert.ok(completed.length);
    for (const room of completed) {
        assert.equal(room.phase, 0);
        assert.equal(room.gameEndReason, "completed");
        assert.equal(room.roundNumber, v.room.roundNumber);
        assert.ok(room.ender != null);
        const {bonuses} = room.playerScoreDetails[room.ender];
        assert.equal(bonuses.find(b => b.id === "first_city")?.points, v.setup.rules.bonuses.firstCity);
        let winners = Object.keys(room.playerDistricts).map(Number);
        for (const score of [i => room.playerScore[i], i => room.playerDistricts[i].reduce((n, c) => n + c.cost, 0),
            i => room.playerGold[i]]) {
            const max = Math.max(...winners.map(score));
            winners = winners.filter(i => score(i) === max);
        }
        assert.deepEqual(room.winnerPlayers, winners);
        for (const slot of winners) assert.equal(room.playerScore[slot], room.playerScoreDetails[slot].total);
    }
});

test("a scheduled King missing from the open discard was taken by the House, not the crown", () => {
    const v = observation(1, ["", "", "", "conspirators_house", ""], [3, 2, 2, 2, 2],
        [4, 4, 4, 4, 4], [0, 0, 0, 6, 0]);
    Object.assign(v.setup.rules, {predictableDiscard: true, preventRoyalDiscard: true});
    v.setup.districts.unique.conspirators_house = 1;
    Object.assign(v.room, {phase: 1, king: 0, turnId: 15, roundNumber: 4, characterFace: ["6_1"],
        playerCharacter: [[0], [], [], [], []], districtDeckCount: 45, districtDiscardCount: 0,
        roleHistory: {"8_1": {round: 3, districts: [{district: "conspirators_house"}]}}});
    Object.assign(v.player, {hand: cards("market prison tavern harbor"), action: "choose",
        choose: ["1_1", "2_1", "3_1", "5_1", "8_1"]});
    const bot = serverFactory(api), memory = {};
    const {ranking} = bot.decide(v, memory, "2_1");
    for (const {table} of ranking) {
        assert.ok(table.paths.length);
        for (const {who} of table.paths) {
            assert.equal(who[0], bit("7_1"));
            assert.ok(!who.includes(bit("4_1")));
        }
    }
    assert.deepEqual(memory.draft.hiddenDiscards, ["4_1"]);
    Object.assign(v.room, {phase: 2, currentCharacter: "2_1", turnId: 16,
        playerCharacter: [[0], ["2_1"], [0], [0], [0]]});
    Object.assign(v.player, {character: ["2_1"], action: "thief-action", choose: null});
    const move = bot.decide(v, memory);
    assert.equal(move.event, "rob-character");
    assert.notEqual(move.args[0], "4_1");
});

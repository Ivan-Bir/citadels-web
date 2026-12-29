import test from "node:test";
import assert from "node:assert/strict";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";
import {playMatch} from "../bot/tools/bot-match.mjs";
import {runSeries} from "../bot/tools/bot-series.mjs";
import {experiment} from "../bot/tools/bot-experiment.mjs";
import {createBot, evaluate} from "../bot/index.mjs";

const {district} = support;

function race(slot, multi = true) {
    const setup = api.getDefaultSetup(4);
    if (!multi) setup.characters[6] = "7_2";
    // А, Б, В, Г. Only public counts are known about the other three hands.
    const city = ["church", "market", "manor", "prison", "temple", "docks"].map(district);
    const room = {
        playerDistricts: [6, 4, 5, 3].map(n => city.slice(0, n)),
        playerHand: [1, 4, 5, 6], playerGold: [1, 6, 8, 10], playerScore: [16, 19, 14, 15],
        playerCharacter: [[], [], [], []], currentPlayer: slot, king: 0, phase: 1,
        currentCharacter: "0", characterFace: [], characterInGame: setup.characters,
        citySize: 7, ender: null, roundNumber: 5, stateRevision: 10, turnId: 22,
        districtDeckCount: 30, districtDiscardCount: 0, tax: 0
    };
    const hand = ["watchtower", "castle", "cathedral", "barracks", "palace", "harbor"].slice(0, room.playerHand[slot]);
    const player = {action: "choose", character: [], hand: hand.map(district), choose: setup.characters};
    return {room, player, slot, setup};
}

test("the strongest finisher and the immediate rival depend on role availability and perspective", () => {
    for (const slot of [0, 1, 2, 3]) {
        const state = evaluate(api, race(slot));
        assert.equal(state.favoriteSlot, 2);
        if (slot !== 2) assert.equal(state.threatSlot, 2);
    }
    for (const slot of [2, 3]) assert.equal(evaluate(api, race(slot, false)).threatSlot, 0);
    assert.equal(evaluate(api, race(0, false)).threatSlot, 1);
    const discarded = race(2);
    discarded.room.characterFace = ["7_1"];
    assert.equal(evaluate(api, discarded).threatSlot, 0);
});

test("a revealed opponent no longer threatens a second build in the same round", () => {
    const view = race(3, false);
    Object.assign(view.room, {phase: 2, currentCharacter: "4_1", playerCharacter: [["1_1"], [0], [0], ["4_1"]]});
    assert.equal(evaluate(api, view).threatSlot, 1);
});

test("A can wait for B's expensive build instead of relying only on the first city bonus", () => {
    const view = race(0, false);
    Object.assign(view.room, {phase: 2, currentCharacter: "4_1", playerCharacter: [["4_1"], [0], [0], [0]],
        tookResource: true, buildDistricts: 1});
    Object.assign(view.player, {action: null, character: ["4_1"], choose: null});
    // Six districts worth 16. A watchtower and four bonus points would make 21.
    view.room.playerDistricts[0] = ["church", "market", "manor", "prison", "castle", "docks"].map(district);
    const bot = createBot(api);
    assert.equal(bot.decide(view).event, "end-turn");
    view.room.playerCharacter[1] = ["3_1"];
    assert.equal(bot.decide(view).event, "build");
});

test("bot preset supplies five separate hands and the 96-card deck, without changing ordinary games", () => {
    let seen;
    playMatch({seed: 7, onDecision(_, view) { seen ??= view; }});
    const {setup, room} = seen;
    assert.equal(Object.keys(room.playerCharacter).length, 5);
    assert.equal(room.districtDeckCount, 76);
    assert.deepEqual(setup.characters, [...api.getDefaultSetup(5).characters, "9_3"]);
    assert.deepEqual(setup.districts.basic, {...api.getDefaultBasicCounts(),
        sloboda: 1, citadel: 1, papal_residence: 1, exchange: 1});
    assert.deepEqual(setup.districts.unique, Object.fromEntries(api.uniqueIds
        .filter(id => !["theater", "conspirators_house", "masons_guild", "money_changers"].includes(id)).map(id => [id, 1])));
});

test("a matched comparison rotates the candidate through all five seats", () => {
    const rng = Math.random;
    const result = runSeries({games: 5, seed: 75, against: createBot});
    assert.equal(result.deals, 1);
    assert.equal(result.candidate.winRate, 0.2);
    assert.equal(Math.random, rng);
    assert.deepEqual(playMatch({seed: 55}), playMatch({seed: 55}));
});

test("equal weights never trigger an intervention and all seats count for the policy", () => {
    const result = experiment({deals: 1, from: 1.2, to: 1.2});
    assert.equal(result.action.pairs, 0);
    assert.equal(result.policy.pairs, 5);
    assert.equal(result.matches, 1);
    assert.equal(result.policyDeltaPP, 0);
    assert.throws(() => createBot(api, {taxCost: -1}), RangeError);
    assert.throws(() => createBot(api, {unknownWeight: 0}), RangeError);
});

test("hand protection compares one changed shot and a full policy, once per deal and seat", () => {
    const pairs = [];
    // A single small set of deals may never expose a hand worth protecting.
    const deals = 20;
    const result = experiment({deals, seed: 81231, weight: "handProtection", from: 0, to: 1.2,
        onPair: pair => pairs.push(pair)});
    assert.ok(pairs.length);
    assert.equal(result.matches, deals + 2 * pairs.length);
    assert.equal(result.policy.pairs, deals * 5);
    assert.equal(new Set(pairs.map(p => [p.seed, p.slot].join("/"))).size, pairs.length);
    for (const {move, alternative} of pairs) {
        assert.equal(move.event, "kill-character");
        assert.notEqual(move.args[0], alternative.args[0]);
        assert.equal(alternative.args[0], "3_1");
    }
    assert.equal(result.action.creditDelta, pairs.reduce((sum, p) => sum + p.singleDiff[0], 0));
    assert.equal(result.policy.creditDelta, pairs.reduce((sum, p) => sum + p.fullDiff[0], 0));
});

test("the last chooser has no draft offer left when the Theater asks for a swap", () => {
    const view = race(3);
    const bot = createBot(api);
    view.room.playerCharacter = [[0], [0], [0], []];
    view.player.choose = ["6_1", "7_1"];
    const pick = bot.decide(view);
    view.player.character = [view.player.choose[pick.args[0]]];
    view.player.action = "theater-action";
    view.player.choose = null;
    view.room.playerCharacter[3] = [0];
    view.room.phase = 1.5;
    assert.equal(bot.decide(view).event, "theater-action");
});

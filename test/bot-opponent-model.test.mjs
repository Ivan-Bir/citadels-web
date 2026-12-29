import test from "node:test";
import assert from "node:assert/strict";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";
import {createBotClient} from "../bot/client.mjs";
import {expertFactory} from "../bot/strategies.mjs";
import {observeExposure, settleExposure} from "../bot/memory.mjs";

const cards = list => list.split(" ").filter(Boolean).map(support.district);
const make = () => expertFactory(api);

// The reversed hand memory is kept by the inspected seat. Only the
// matching viewer saw the cards, even if several players see the effect
test("a Spy who missed still remembers both Slobodas after the temporary empty hand and a new round", () => {
    let seen;
    const client = createBotClient({userId: "owner", send() {}}, {decide(v) { seen = v.seenBy; }});
    client.receive("game-setup", api.getDefaultSetup(5));
    let rev = 0;
    const batch = (list, props = {}) => {
        const hand = cards(list);
        client.receive("state", {phase: 2, playerSlots: ["owner", "viewer", "other"], currentPlayer: 0,
            playerDistricts: [[], [], []], playerHand: [hand.length, 1, 2], stateRevision: ++rev,
            roundNumber: 3, currentCharacter: "2_3", districtDeckCount: 40, districtDiscardCount: 0, ...props});
        client.receive("player-state", {hand});
        client.flush();
        client.act();
    };
    batch("sloboda sloboda");
    batch("", {phase: 3, currentPlayer: 1, spyTarget: 0, targetSlot: 0,
        roleEffects: [{type: "spy-look", slot: 1, character: "2_3"}]});
    batch("sloboda sloboda");
    batch("sloboda sloboda palace", {roundNumber: 4});
    assert.deepEqual(seen, {1: ["sloboda", "sloboda"]});
    batch("sloboda palace", {roundNumber: 4,
        playerDistricts: [[{...support.district("sloboda"), instanceId: "new"}], [], []]});
    assert.deepEqual(seen, {1: ["sloboda"]});
    batch("sloboda palace", {roundNumber: 4, playerSlots: ["owner", "replacement", "other"]});
    assert.deepEqual(seen, {});
});

test("the acting Witch knows what she left behind, other observers lose certainty on a hidden loss", () => {
    const before = {phase: 3, stateRevision: 11, playerSlots: ["a", "b", "c"], playerHand: [3, 1, 1]};
    const after = {...before, stateRevision: 12, phase: 2, playerHand: [2, 2, 1],
        roleEffects: [{type: "wizard-take", slot: 1, targetSlot: 0, character: "1_2"}]};
    const hand = ["palace", "church", "church"];
    const updated = observeExposure({2: hand}, before, after, 0, hand);
    assert.deepEqual(settleExposure(updated, ["palace", "church"], 2), {1: ["palace", "church"], 2: ["church"]});
    assert.deepEqual(observeExposure({2: hand}, before, {...after, stateRevision: 14}, 0, hand), {});
    assert.deepEqual(hand, ["palace", "church", "church"]);
});

function duel(witch, roundNumber, hand, city, other, gold, score, count, offered) {
    const setup = api.getDefaultSetup(2);
    setup.characters = witch ? ["1_2", "2_2", "3_2", "4_1", "5_1", "6_2", "7_4", "8_1"] :
        ["1_1", "2_3", "3_2", "4_4", "5_4", "6_2", "7_2", "8_1"];
    Object.assign(setup.districts.unique, {catacombs: 2, poor_house: 1, judicial_chamber: 1,
        framework: 1, arsenal: 2, masons_guild: 1, money_changers: 1, flea_market: 3});
    Object.assign(setup.starting, {minUnique: 1, exactUnique: true});
    const player = {hand: cards(hand), action: "choose", character: [],
        choose: [...offered].map(rank => setup.characters[Number(rank) - 1])};
    const room = {phase: 1, roundNumber, currentPlayer: 0, stateRevision: 9, turnId: 20,
        playerSlots: ["bot", "human"], playerCharacter: [[], [0]], characterFace: [], currentCharacter: "0",
        playerGold: gold, playerScore: score, playerHand: [player.hand.length, count],
        playerDistricts: [cards(city), cards(other)], characterInGame: setup.characters,
        king: 1, citySize: 7, tax: 0, districtDeckCount: 50, districtDiscardCount: 3};
    return {setup, player, room, slot: 0};
}

test("the second chooser does not pass a known two-hit Spy to an empty opponent", () => {
    const view = duel(false, 4, "sloboda sloboda", "poor_house judicial_chamber castle",
        "harbor cathedral framework arsenal", [1, 4], [11, 15], 0, "234578");
    view.seenBy = {1: ["sloboda", "sloboda"]};
    const d = make().decide(view);
    const selected = view.player.choose[d.args[0]];
    assert.ok(selected === "2_3" || d.ranking[0].response.ban === 2);
    const privateFields = {players: {1: {hand: cards("dragon_gate")}}, discarded: ["1_1"]};
    assert.deepEqual(make().decide({...view, room: {...view.room, ...privateFields}}), d);
});

test("an empty possessed Wizard draws gold before yielding the turn to the Witch", () => {
    const view = duel(true, 6, "", "manor prison flea_market basilica seminary docks",
        "sloboda judicial_chamber palace cathedral", [0, 5], [23, 19], 1, "");
    Object.assign(view.room, {phase: 2, currentCharacter: "3_2", witched: "3_2", witchedstate: 2,
        buildDistricts: -1, tookResource: false, playerCharacter: [["2_2", "3_2"], ["1_2", 0]]});
    Object.assign(view.player, {action: null, choose: null, character: ["2_2", "3_2"]});
    const move = make().decide(view);
    assert.equal(move.event, "take-resources");
    assert.deepEqual(move.args, ["coins"]);
});

test("the crown denies an Assassin the only demolition turn during a construction ban", () => {
    const view = duel(false, 5, "sloboda sloboda keep prison fortress great_wall", "poor_house judicial_chamber castle",
        "harbor cathedral framework arsenal catacombs citadel", [4, 1], [11, 23], 1, "1245678");
    Object.assign(view.room, {buildingBan: true, king: 0, playerCharacter: [[], []]});
    assert.equal(make().decide(view).ranking[0].role, "1_1");
});

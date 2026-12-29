import test from "node:test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import api from "../public/setup.js";
import {characterProfile, colorProfile, createBot, defaultWeights, evaluate, hitChance, isHighIncome, unseenDistricts} from "../bot/index.mjs";
import {context} from "../bot/position.mjs";
import {plan} from "../bot/plans.mjs";
import {playMatch} from "../bot/tools/bot-match.mjs";
import {botPreset, secondLine} from "../bot/tools/bot-preset.mjs";
import {strategyFactories, variantFactories, adaptiveFactories, adaptive, phaseWeights} from "../bot/strategies.mjs";
import support from "../test-support/game.cjs";

function cards(names) {
    return names.map(type => ({type, cost: api.districts[type].cost, kind: api.districts[type].type}));
}

function position({city = [], hand = ["church", "market"], gold = 2, rivals = [[], [], []],
    role = "5_1", king = 0, limit = 7, action = null} = {}) {
    const setup = api.getDefaultSetup(rivals.length + 1);
    const room = {
        phase: 2, currentCharacter: role, currentPlayer: 0, turnId: 8, roundNumber: 2, stateRevision: 22,
        characterFace: [], characterInGame: setup.characters, king, citySize: limit, ender: null,
        playerCharacter: {}, playerDistricts: {}, playerGold: {}, playerHand: {}, playerScore: {},
        districtDeckCount: 30, districtDiscardCount: 0, buildDistricts: 1, tookResource: true, tax: 0
    };
    [city, ...rivals].forEach((names, i) => {
        room.playerCharacter[i] = [0];
        room.playerDistricts[i] = cards(names);
        room.playerGold[i] = i ? 2 : gold;
        room.playerHand[i] = i ? 2 : hand.length;
        room.playerScore[i] = api.calculateDistrictScore(room.playerDistricts[i], {
            handCount: room.playerHand[i], gold: room.playerGold[i]
        });
    });
    return {slot: 0, room, player: {hand: cards(hand), action, character: [role]}, setup};
}

const decide = view => createBot(api).decide(view);
const read = options => evaluate(api, position(options));

test("the Spy values two remembered Temples over a longer unknown hand", () => {
    const view = position({role: "2_3", action: "spy-action"});
    view.room.playerHand = [2, 4, 2, 3];
    view.knownHands = {2: ["temple", "temple"]};
    assert.deepEqual(decide(view).args, [2, 5]);
});

test("the Magistrate anticipates an empty-handed Magician leaving the King for a finisher", () => {
    const view = position({role: "1_3", hand: ["gold_mine", "keep"], gold: 1, king: 3,
        city: ["harbor", "manor", "laboratory", "observatory"],
        rivals: [["castle", "quarry", "divination_tower", "citadel", "manor"],
            ["prison", "fortress", "sloboda", "harbor", "trading_post", "temple"],
            ["town_hall", "monastery", "palace", "tavern", "market"]]});
    view.setup.characters = ["1_3", "2_3", "3_1", "4_1", "5_2", "6_1", "7_3", "8_1"];
    Object.assign(view.room, {phase: 1, currentCharacter: "0", characterInGame: view.setup.characters,
        playerHand: [2, 0, 2, 1], playerGold: [1, 2, 3, 2], playerCharacter: [[], [], [], [0]],
        characterFace: ["6_1", "2_3"], roundNumber: 8, tookResource: false});
    Object.assign(view.player, {character: [], choose: ["1_3", "3_1", "4_1", "7_3"], action: "choose"});
    const bot = adaptiveFactories[2](api);
    assert.deepEqual(bot.decide(view).args, [0]);
    Object.assign(view.room, {phase: 2, currentCharacter: "1_3", playerCharacter: [["1_3"], [0], [0], [0]]});
    Object.assign(view.player, {character: ["1_3"], choose: null, action: "magistrate-action"});
    const order = bot.decide(view);
    assert.equal(order.event, "magistrate-character");
    assert.equal(order.args[0], "4_1");
});

test("the Spy can fund a finish and act before the rival receives the remaining offer", () => {
    const view = position({gold: 1, hand: ["manor", "laboratory", "den_of_thieves"], king: 2,
        city: ["temple", "poor_house", "stone_bridge", "basilica", "barracks", "citadel"],
        rivals: [["docks", "harbor", "architects_workshop", "market", "necropolis", "monastery"],
            ["harbor", "palace", "town_hall", "papal_residence"],
            ["barracks", "market", "palace", "castle", "manor"]]});
    view.setup.characters = ["1_3", "2_3", "3_1", "4_1", "5_2", "6_1", "7_3", "8_1"];
    Object.assign(view.room, {phase: 1, currentCharacter: "0", characterInGame: view.setup.characters,
        playerHand: [3, 0, 1, 2], playerGold: [1, 4, 1, 2], playerCharacter: [[], [], [0], [0]],
        characterFace: ["7_3", "3_1"], roundNumber: 9, tookResource: false});
    Object.assign(view.player, {character: [], choose: ["2_3", "6_1", "8_1"], action: "choose"});
    view.player.hand[0].buildDiscount = view.player.hand[1].buildDiscount = 2;
    view.knownHands = {2: ["library"]};
    const move = adaptiveFactories[2](api).decide(view);
    assert.equal(move.ranking[0].role, "2_3");
    assert.deepEqual(move.ranking[0].builds, ["laboratory"]);
    assert.equal(move.ranking[0].race.total, 36);
});

test("a Wizard weighs the crown's missing color against losing the only practical backup", () => {
    const view = position({role: "3_2", action: "wizard-card-action", hand: ["citadel", "dragon_gate"], gold: 0,
        king: 1, city: ["harbor", "docks", "old_chest", "citadel", "prison", "manor"],
        rivals: [["castle", "palace", "fortress", "forgery", "manor", "seminary"], [], []]});
    Object.assign(view.room, {phase: 3, targetSlot: 1, playerCharacter: [["3_2"], ["2_2"], [0], [0]]});
    view.room.playerHand[1] = 4;
    view.player.choose = cards(["manor", "barracks", "docks", "exchange"]);
    assert.deepEqual(decide(view).args, [1]);
    view.player.hand[0] = support.district("barracks");
    assert.deepEqual(decide(view).args, [2]);
    view.room.nextRoundBuildingBan = true;
    assert.equal(decide(view).denial, 0);
});

test("a bribe can preserve the coin needed to afford the Gate on the next draft", () => {
    const view = position({role: "3_2", action: "blackmailed-response", hand: ["citadel", "dragon_gate"],
        king: 4, city: ["harbor", "docks", "old_chest", "citadel", "prison", "manor"],
        rivals: [["castle", "church", "poor_house", "library", "church"],
            ["trading_post", "market", "flea_market", "den_of_thieves", "manor", "tavern"],
            ["church", "citadel", "market", "laboratory"],
            ["castle", "palace", "fortress", "forgery", "manor", "seminary"]]});
    view.setup.characters = ["1_1", "2_2", "3_2", "4_1", "5_1", "6_1", "7_1", "8_2"];
    Object.assign(view.room, {roundNumber: 9, characterInGame: view.setup.characters, characterFace: ["8_2"],
        blackmailed: ["3_2", "4_1"], playerGold: [2, 1, 3, 2, 0], playerHand: [2, 4, 0, 2, 4],
        playerCharacter: [["3_2"], [0], [0], [0], ["2_2"]]});
    const move = adaptiveFactories[2](api).decide(view);
    assert.deepEqual(move.args, ["yes"]);
    assert.equal(move.afterPayment.gold, 1);
    assert.deepEqual(move.afterPayment.builds, []);
});

test("the final Wizard can still deny the only card of a seat that has not acted", () => {
    const view = position({role: "3_2", action: "wizard-player-action", hand: ["palace"], gold: 1,
        city: ["citadel", "market", "laboratory", "factory", "necropolis"],
        rivals: [["castle", "palace", "fortress", "forgery", "manor", "seminary", "docks"],
            ["trading_post", "market", "flea_market", "den_of_thieves", "manor", "tavern"], []]});
    Object.assign(view.room, {ender: 1, playerCharacter: [["3_2"], ["2_2"], [0], [0]],
        playerGold: [1, 1, 7, 0], playerHand: [1, 2, 1, 0]});
    assert.deepEqual(decide(view).args, [2]);
});

test("the next character will pay tribute, so pass a duplicate instead of the Bandit's missing color", () => {
    const view = position({role: "6_1", hand: [], gold: 1, limit: 8,
        city: ["factory", "well_of_wishes", "market", "keep", "castle", "cathedral"],
        rivals: [["church", "castle", "palace", "prison", "harbor", "watchtower", "docks"],
            ["laboratory", "barracks", "church", "monastery", "harbor", "palace"]]});
    view.setup.characters = ["1_2", "2_4", "3_2", "4_4", "5_2", "6_1", "7_3", "8_3", "9_4"];
    Object.assign(view.room, {phase: 3, characterInGame: view.setup.characters, incomeAction: true,
        banditMarks: {tribute: "7_3"}, roleHistory: {"2_4": {actorSlot: 1}}});
    Object.assign(view.player, {character: ["6_1", "7_3"], chooseSource: "districtDeck",
        choose: cards(["castle", "imperial_treasury"])});
    assert.deepEqual(decide(view).args, [0]);
    view.room.banditMarks = {};
    assert.deepEqual(decide(view).args, [1]);
});

test("Scholar finds an affordable build when two rivals are about to finish", () => {
    const view = position({role: "7_3", action: "scholar-response", hand: ["gold_mine"], gold: 0,
        city: ["barracks", "market", "palace", "castle", "manor"],
        rivals: [["temple", "poor_house", "stone_bridge", "basilica", "barracks", "citadel"],
            ["docks", "harbor", "architects_workshop", "market", "necropolis", "monastery"], []]});
    Object.assign(view.room, {phase: 3, tookResource: false, buildDistricts: 2});
    Object.assign(view.player, {chooseSource: "districtDeck",
        choose: cards(["trading_post", "tavern", "well_of_wishes", "keep", "harbor", "market", "forgery"])});
    const choice = adaptiveFactories[2](api).decide(view);
    assert.equal(choice.event, "scholar-response");
    assert.ok([0, 1].includes(choice.args[0]));
});

test("adaptive profiles switch by actual size, opponent setup and the four-point strength gap", () => {
    const prefs = (id, left, danger = false, gap = 0) => phaseWeights(id, {
        me: {left, ready: left === 1}, room: {citySize: 7}, rivals: [{ready: danger}], gap
    }, adaptive.find(p => p.id === id).weights);
    assert.equal(prefs("dynamic", 5).cityIncome, 1.2);
    assert.ok(!prefs("dynamic", 5).conditionalLinks);
    assert.ok(prefs("dynamic", 4).conditionalLinks > 0);
    assert.ok(prefs("dynamic", 3).conditionalLinks > 0);
    assert.ok(prefs("dynamic", 2).citySetup > 0);
    assert.ok(prefs("dynamic", 1).roleRisk > prefs("dynamic", 2).roleRisk);
    assert.ok(!prefs("dynamic", 3, false, 4).leaderPressure);
    assert.ok(prefs("dynamic", 3, false, 4.1).leaderPressure > 0);
    assert.ok(!prefs("late_tempo", 3).cityGrowth);
    assert.ok(prefs("late_tempo", 2).immediatePoints > 0);
    for (const id of ["late_tempo", "selective", "dynamic"]) {
        const emergency = prefs(id, 5, true);
        assert.equal(emergency.cityIncome, 0);
        assert.ok(emergency.immediatePoints > 0);
    }
});

test("a conditional combination requires a partner and the dynamic bot waits until three districts", () => {
    const choices = (city, hand) => {
        const view = position({city, hand, gold: 6});
        view.room.roundNumber = 5;
        return adaptiveFactories.map(make => make(api).decide(view).builds[0]);
    };
    assert.deepEqual(choices([], ["gold_mine", "dragon_gate"]).slice(1),
        ["gold_mine", "gold_mine", "gold_mine", "gold_mine"]);
    const choice = ["map_room", "castle"];
    assert.deepEqual(choices(["library", "forgery"], choice).slice(1), ["castle", "castle", "map_room", "castle"]);
    assert.deepEqual(choices(["library", "manor", "market"], choice).slice(1), ["castle", "castle", "map_room", "map_room"]);
    const finish = choices(["market", "church", "castle", "tavern", "prison", "harbor"], ["gold_mine", "dragon_gate"]);
    assert.ok(finish.every(type => type === "dragon_gate"));
});

test("the second lineup values tempo, income and combinations without changing rule scores", () => {
    const [, , tempo, income, synergy] = variantFactories;
    const choose = (factory, city, hand) => {
        const view = position({city, hand, gold: 6});
        view.room.roundNumber = 5;
        return factory(api).decide(view);
    };
    const city = ["manor", "castle", "temple"];
    assert.deepEqual(choose(tempo, city, ["monument", "palace"]).builds, ["monument"]);
    assert.deepEqual(choose(income, city, ["monument", "palace"]).builds, ["palace"]);
    const sixes = ["gold_mine", "dragon_gate"];
    assert.deepEqual(choose(strategyFactories[1], [], sixes).builds, ["dragon_gate"]);
    assert.deepEqual(choose(income, [], sixes).builds, ["gold_mine"]);
    const option = ["well_of_wishes", "monastery"];
    const developed = ["museum", "castle"];
    assert.deepEqual(choose(income, developed, option).builds, ["monastery"]);
    const result = choose(synergy, developed, option);
    assert.deepEqual(result.builds, ["well_of_wishes"]);
    assert.equal(result.score, api.calculateDistrictScore(cards([...developed, "well_of_wishes"])));
    for (const factory of variantFactories) {
        assert.deepEqual(choose(factory, ["market","church","castle","tavern","prison","harbor"], sixes).builds,
            ["dragon_gate"]);
    }
});

function opening({gold = 2, rivals = [[], [], [], []], ...options}) {
    const view = position({gold, rivals, ...options});
    view.setup.characters.push("9_3");
    Object.assign(view.room, {roundNumber: 1, characterFace: ["5_1", "7_1"], tookResource: false,
        playerHand: [view.player.hand.length, 4, 4, 4, 4]});
    return view;
}

test("a draw samples physical copies without replacement, including a small or empty pile", () => {
    assert.ok(Math.abs(hitChance(10, 2, 2) - 17 / 45) < 1e-10);
    assert.ok(Math.abs(hitChance(10, 1, 7) - 0.7) < 1e-10);
    assert.equal(hitChance(1, 1, 2), 1);
    assert.equal(hitChance(0, 0, 2), 0);
    assert.equal(hitChance(10, 0, 2), 0);
    assert.equal(hitChance(10, 4, 0), 0);
});

test("visible buildings, exhibits and known transfers update odds without counting a Mirror as another original", () => {
    const view = position({city: [], hand: []});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    assert.equal(unseenDistricts(view).total, 96);
    const [museum, copy] = cards(["museum", "museum"]);
    museum.exposition = cards(["temple"]);
    Object.assign(copy, {instanceId: "copy", exposition: cards(["temple"])});
    view.room.playerDistricts[1] = [museum, copy];
    view.player.hand = cards(["church"]);
    view.mirrorCopies = new Set(["copy"]);
    view.knownHands = {2: ["temple"]};
    const {total, counts} = unseenDistricts(view);
    assert.equal(total, 91);
    assert.equal(counts.temple, 1);
    assert.equal(counts.museum, 0);
    assert.equal(counts.mirror_hall, 0);
    assert.equal(counts.church, 2);
    assert.equal(view.setup.districts.basic.temple, 3);
    const snapshot = evaluate(api, view);
    assert.equal(snapshot.startingOdds.temple, hitChance(96, 3, 2));
    assert.equal(snapshot.drawOdds.temple, hitChance(91, 1, 2));
    assert.equal(snapshot.drawOdds.museum, 0);
});

test("Tax Collector can search at five while Architect and King search at two, only when offered", () => {
    const view = opening({gold: 0, hand: [], king: 1,
        city: ["harbor", "dragon_gate", "manor", "palace", "watchtower", "ivory_tower"],
        rivals: [["artisans_court", "docks", "watchtower", "castle", "fortress", "manor"],
            ["church", "haunted_quarter", "park", "prison", "cathedral", "harbor"],
            ["quarry", "castle", "tavern", "barracks", "town_hall"],
            ["market", "harbor", "papal_residence", "library", "map_room"]]});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    Object.assign(view.room, {phase: 1, currentCharacter: "0", roundNumber: 12, characterFace: ["5_1", "1_1"],
        playerCharacter: [[], [0], [0], [0], [0]], playerScore: [27, 20, 25, 17, 25],
        playerHand: [0, 1, 1, 1, 2], playerGold: [0, 1, 0, 0, 2], tax: 5});
    Object.assign(view.player, {action: "choose", choose: ["4_1", "7_1"], character: []});
    const available = decide(view).ranking;
    assert.equal(available.length, 2);
    for (const {finish} of available) {
        assert.equal(finish.total, 68);
        assert.equal(finish.hits, 20);
        assert.equal(finish.budget, 2);
        assert.equal(finish.chance, hitChance(68, 20, 2));
        assert.equal(finish.rainbowChance, hitChance(68, 5, 2));
    }
    view.player.choose.push("9_3");
    const preferred = decide(view).ranking[0];
    assert.equal(preferred.role, "9_3");
    assert.equal(preferred.resource, "card");
    assert.equal(preferred.finish.chance, hitChance(68, 51, 2));
    assert.equal(preferred.finish.rainbowChance, hitChance(68, 9, 2));
    view.room.districtDeckCount = 1;
    assert.equal(decide(view).ranking.find(r => r.role === "7_1").finish.seen, 1);
});

test("Scholar can select a finisher payable after receiving coins, using the scholar response", () => {
    const view = position({role: "7_3", city: ["castle", "church", "market", "keep", "fortress", "manor"],
        hand: [], gold: 0, action: "scholar-response"});
    Object.assign(view.room, {phase: 3, buildDistricts: 2, tookResource: false});
    Object.assign(view.player, {choose: cards(["temple", "dragon_gate"]), chooseSource: "districtDeck"});
    const result = decide(view);
    assert.equal(result.event, "scholar-response");
    assert.deepEqual(result.args, [0]);
});

test("draft prices a Scholar search and Architect draw from the same remembered pool at the funded budget", () => {
    const view = position({city: ["castle", "church", "market", "keep", "fortress", "manor"], hand: [], gold: 0});
    Object.assign(view.room, {phase: 1, currentCharacter: "0", playerCharacter: [[], [], [], []],
        districtDeckCount: 8, districtDiscardCount: 1, characterInGame: [...view.setup.characters, "7_3"]});
    Object.assign(view.player, {action: "choose", choose: ["7_1", "7_3"], character: []});
    view.startingCounts = {castle: 1, church: 1, market: 1, keep: 1, fortress: 1, manor: 1,
        palace: 7, temple: 2};
    view.knownDiscard = ["temple"];
    for (const {role, finish, finishOdds} of decide(view).ranking) {
        const width = role === "7_1" ? 2 : 7;
        assert.equal(finishOdds.seen, width);
        assert.equal(finishOdds.budget, 2);
        assert.equal(finishOdds.hits, 1);
        assert.equal(finishOdds.total, 8);
        assert.equal(finishOdds.finishChance, hitChance(8, 1, width));
        assert.equal(finish.chance, finishOdds.finishChance);
    }
});

test("Tax Collector takes gold and builds the last card Park, then GameState deals two cards", () => {
    const {game} = support.createRoom(5);
    const setup = api.getDefaultSetup(5);
    setup.characters.push("9_3");
    game.userEventHandlers["start-game"]("host", setup.characters, setup.districts.unique, null,
        support.timer, setup.districts.basic);
    const {room, state} = game;
    const slot = 3;
    Object.assign(room, {phase: 2, currentPlayer: slot, currentCharacter: "9_3", buildDistricts: 1,
        roundNumber: 6, king: 4, tookResource: false, characterFace: ["5_1", "8_1"]});
    state.currentIndCharacter = 9;
    state.characterRoles["9_3"] = slot;
    Object.assign(state.players[slot], {hand: cards(["park"]), action: null, character: ["9_3"]});
    room.playerCharacter[slot] = ["9_3"];
    room.playerDistricts[slot] = cards(["church", "winery", "haunted_quarter"]);
    room.playerGold[slot] = 8;
    room.playerHand[slot] = 1;
    const bot = createBot(api);
    for (const [expected, args] of [["take-resources", ["coins"]], ["build", [0]], ["end-turn", []]]) {
        const {gameSetup, ...board} = room;
        const move = bot.decide({room: board, player: state.players[slot], setup, slot});
        assert.equal(move.event, expected);
        assert.deepEqual(move.args, args);
        game.userEvent(room.playerSlots[slot], move.event, move.args);
    }
    assert.equal(room.playerGold[slot], 4);
    assert.equal(room.playerDistricts[slot].at(-1).type, "park");
    assert.equal(state.players[slot].hand.length, 2);
});

test("Park is projected after construction, including a zero-card hand and limited supply", () => {
    const view = opening({role: "9_3", gold: 6, city: ["park"], hand: ["castle"]});
    view.room.roundNumber = 6;
    assert.equal(decide(view).parkCards, 2);
    assert.deepEqual(decide(view).args, ["coins"]);
    view.player.hand.push(...cards(["palace"]));
    view.room.playerHand[0]++;
    assert.equal(decide(view).parkCards, 0);
    view.player.hand = [];
    view.room.playerHand[0] = 0;
    assert.deepEqual(decide(view).args, ["coins"]);
    view.room.playerDistricts[0].push(...cards(["park"]));
    assert.equal(decide(view).parkCards, 4);
    view.room.banditShareSlot = 0;
    assert.equal(decide(view).parkCards, 2);
    view.room.districtDeckCount = 0;
    view.room.districtDiscardCount = 1;
    assert.equal(decide(view).parkCards, 1);
    view.room.districtDiscardCount = 0;
    assert.equal(decide(view).parkCards, 0);
});

test("King saves for Factory and uses the next safe pick instead of spending on Tavern", () => {
    const view = opening({role: "4_1", city: ["quarry", "castle"], hand: ["town_hall", "factory", "tavern"],
        gold: 0, rivals: [["market", "harbor", "tavern", "papal_residence"], ["harbor", "dragon_gate", "manor"],
            ["artisans_court", "docks", "watchtower", "castle"], ["church", "winery", "haunted_quarter", "park"]]});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    Object.assign(view.room, {phase: 1, currentCharacter: "0", roundNumber: 7, characterFace: ["5_1", "2_1"],
        playerCharacter: [[], [], [], [], []], playerGold: [0, 0, 0, 0, 2], playerHand: [3, 1, 3, 0, 1],
        playerScore: [8, 13, 16, 12, 14], buildDistricts: -1});
    Object.assign(view.player, {action: "choose", choose: ["3_1", "4_1", "6_1", "7_1", "8_1", "9_3"], character: []});
    const first = decide(view).ranking[0];
    assert.equal(first.role, "4_1");
    assert.deepEqual(first.builds, []);
    assert.equal(first.saveFor, "factory");
    const turn = structuredClone(view);
    Object.assign(turn.room, {phase: 2, currentCharacter: "4_1", incomeAction: true, buildDistricts: 1});
    Object.assign(turn.player, {action: null, choose: null, character: ["4_1"]});
    assert.deepEqual(decide(turn).args, ["coins"]);
    turn.room.playerGold[0] = 2;
    turn.room.tookResource = true;
    assert.equal(decide(turn).event, "take-income");
    turn.room.incomeAction = false;
    turn.room.playerGold[0] = 3;
    assert.equal(decide(turn).event, "end-turn");
    view.room.playerGold[0] = 3;
    view.room.roundNumber++;
    view.player.choose[0] = "1_1";
    const next = decide(view).ranking[0];
    assert.equal(next.role, "1_1");
    assert.deepEqual(next.builds, ["factory"]);
    turn.room.playerGold[0] = 5;
    turn.room.currentCharacter = "1_1";
    turn.player.character = ["1_1"];
    assert.deepEqual(decide(turn).builds, ["factory"]);
});

function ninthRound(slot, hand, choose) {
    const view = opening({king: 4, city: ["market", "harbor", "papal_residence", "library"], hand,
        rivals: [["harbor", "dragon_gate", "manor", "palace"], ["artisans_court", "docks", "watchtower", "castle", "fortress"],
            ["church", "winery", "haunted_quarter", "park", "prison"], ["quarry", "castle", "tavern", "barracks"]]});
    view.slot = slot;
    Object.assign(view.room, {phase: 1, currentCharacter: "0", currentPlayer: slot, roundNumber: 9,
        characterFace: ["9_3", "3_1"], playerCharacter: [[], [], [], [], slot ? [] : [0]],
        playerGold: [2, 0, 0, 1, 0], playerHand: [2, 0, 2, 1, 3],
        playerScore: [18, 21, 17, 19, 12], buildDistricts: -1});
    Object.assign(view.player, {action: "choose", choose, character: []});
    return view;
}

test("behind several contenders, use income to catch up rather than delay one rival", () => {
    const view = ninthRound(4, ["town_hall", "factory", "temple"], ["1_1", "2_1", "4_1", "5_1", "6_1", "7_1"]);
    assert.equal(decide(view).ranking[0].role, "6_1");
});

test("Bishop can fund Poor House while keeping both Library cards with lower exposure", () => {
    const view = ninthRound(0, ["map_room", "poor_house"], ["2_1", "4_1", "5_1", "6_1", "7_1"]);
    const choice = decide(view).ranking[0];
    assert.equal(choice.role, "5_1");
    assert.equal(choice.resource, "card");
    assert.deepEqual(choice.builds, ["poor_house"]);
});

function lateBishop() {
    const view = position({role: "5_1", king: 4, hand: ["school_of_magic"],
        city: ["mirror_hall", "poor_house", "citadel"],
        rivals: [["stable", "barracks", "sloboda", "docks"], ["observatory", "flea_market", "cathedral"],
            ["church", "fortress", "necropolis", "castle", "exchange"], ["monument", "manor", "old_chest", "gold_mine"],
            ["barracks", "trading_post", "artisans_court", "prison", "architects_workshop"],
            ["harbor", "manor", "monastery", "papal_residence"], ["den_of_thieves", "town_hall", "divination_tower", "market"]]});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    Object.assign(view.setup.districts.unique, {arsenal: 3, old_chest: 3});
    view.setup.rules.preventRepeatedRandomDiscard = true;
    view.slot = 6;
    Object.assign(view.room, {currentPlayer: 6, roundNumber: 9, characterInGame: view.setup.characters,
        tookResource: false, incomeAction: true, assassined: "6_1", robbed: "3_1", tax: 1,
        districtDeckCount: 43, districtDiscardCount: 17,
        playerCharacter: [[0], ["1_1"], [0], ["3_1"], ["4_1"], [0], ["5_1"], ["2_1"]],
        playerHand: [0, 1, 1, 1, 1, 1, 1, 2], playerGold: [1, 0, 0, 2, 4, 2, 0, 4],
        playerScore: [16, 14, 11, 25, 15, 15, 16, 16]});
    return view;
}

test("Bishop at 4/7 searches for growth when gold still cannot fund School of Magic", () => {
    const view = lateBishop();
    const choice = decide(view);
    assert.deepEqual(choice.args, ["card"]);
    assert.equal(choice.growth.budget, 3);
    assert.equal(choice.growth.chance, hitChance(67, 32, 2));
    assert.ok(choice.draw > choice.coinValue);
    Object.assign(view.room, {phase: 3, tookResource: true});
    Object.assign(view.player, {chooseSource: "districtDeck", choose: cards(["palace", "barracks"])});
    assert.deepEqual(decide(view).args, [1]);
    view.player.hand.push(view.player.choose[1]);
    view.player.choose = null;
    view.room.phase = 2;
    view.room.playerHand[6]++;
    assert.equal(decide(view).event, "take-income");
    view.room.incomeAction = false;
    view.room.playerGold[6] = 3;
    assert.deepEqual(decide(view).builds, ["barracks"]);
    assert.equal(decide(view).taxes, 0);
});

test("growth search does not count duplicates, mere replacements or unavailable draws", () => {
    const view = lateBishop();
    view.startingCounts = {manor: 5, catacombs: 2, fortress: 8, barracks: 3};
    const rare = decide(view);
    assert.equal(rare.growth.chance, hitChance(13, 1, 2));
    assert.deepEqual(rare.args, ["coins"]);
    view.room.buildingBan = true;
    assert.equal(decide(view).growth, null);
    view.room.buildingBan = false;
    view.room.districtDeckCount = view.room.districtDiscardCount = 0;
    assert.deepEqual(decide(view).args, ["coins"]);
});

function nextDraft() {
    const view = lateBishop();
    view.room.playerDistricts[0].push(...cards(["church"]));
    Object.assign(view.room, {phase: 1, roundNumber: 10, currentCharacter: "0", incomeAction: false,
        buildDistricts: -1, assassined: null, robbed: null, tax: 0, districtDeckCount: 38, districtDiscardCount: 19,
        playerCharacter: [[], [], [], [], [0], [0], [], []], playerHand: [0, 1, 3, 1, 1, 1, 1, 2],
        playerGold: [1, 0, 2, 2, 4, 2, 5, 4], playerScore: [18, 14, 11, 25, 15, 15, 16, 16]});
    Object.assign(view.player, {action: "choose", character: [], choose: ["1_1", "2_1", "3_1", "5_1", "7_1", "8_1"]});
    return view;
}

function schoolDraft() {
    const view = nextDraft();
    const {room, player} = view;
    Object.assign(room, {roundNumber: 12, king: 6, tax: 1, districtDeckCount: 21, districtDiscardCount: 28,
        playerCharacter: Array.from({length: 8}, () => []), playerGold: [1, 0, 0, 0, 1, 3, 2, 0],
        playerHand: [1, 1, 1, 1, 0, 2, 1, 2], playerScore: [29, 17, 17, 25, 21, 21, 21, 24]});
    const cities = room.playerDistricts;
    cities[0].push(...cards(["well_of_wishes", "judicial_chamber"]));
    cities[1].push(...cards(["manor"]));
    cities[2].push(...cards(["museum", "trading_post"]));
    cities[4].push(...cards(["park"]));
    cities[5].push(...cards(["library"]));
    cities[6].push(...cards(["palace"]));
    cities[7] = cards(["town_hall", "divination_tower", "market", "basilica", "map_room"]);
    player.choose = view.setup.characters.filter(id => id !== "2_1");
    return view;
}

test("King funds School exactly while Collector needs a new payment and Bishop pays tax", () => {
    const view = schoolDraft();
    const {ranking} = decide(view);
    const king = ranking[0];
    assert.equal(king.role, "4_1");
    assert.equal(king.resources, 2);
    assert.equal(king.resource, "coins");
    assert.deepEqual(king.builds, ["school_of_magic"]);
    assert.equal(king.taxes, 0);
    const bishop = ranking.find(r => r.role === "5_1");
    assert.deepEqual(bishop.builds, king.builds);
    assert.equal(bishop.taxes, 1);
    const collector = ranking.find(r => r.role === "9_3");
    assert.equal(collector.resources, 1);
    assert.equal(collector.factors.size, 1);
    assert.equal(collector.ability, 0);
    assert.deepEqual(collector.builds, []);
    const {pot, rich, expected, outcomes} = collector.taxForecast;
    assert.equal(pot, 1);
    assert.equal(rich, 1);
    assert.equal(expected, 1.1);
    assert.deepEqual(outcomes.map(o => o.builds), [[], king.builds, king.builds]);
    assert.equal(collector.score, outcomes.reduce((sum, o) => sum + o.score * o.chance, 0));
    view.room.tax = 5;
    assert.equal(decide(view).ranking[0].role, "9_3");
});

test("Collector forecasts only new taxes from opponents above two gold and honors the building ban", () => {
    const view = schoolDraft();
    const forecast = () => decide(view).ranking.find(r => r.role === "9_3").taxForecast;
    view.room.playerGold.fill(2);
    view.room.playerGold[6] = 8;
    const base = forecast();
    assert.equal(base.expected, 1);
    assert.deepEqual(base.outcomes.map(o => o.chance), [0.25, 0.5, 0.25]);
    view.room.playerGold[0] = 3;
    const one = forecast();
    assert.equal(one.rich, 1);
    assert.ok(one.outcomes[2].chance > base.outcomes[2].chance);
    view.room.playerGold[0] = 10;
    assert.equal(forecast().expected, one.expected);
    view.room.playerGold[2] = 3;
    assert.ok(forecast().outcomes[2].chance > one.outcomes[2].chance);
    view.room.buildingBan = true;
    const banned = forecast();
    assert.deepEqual(banned.outcomes.map(o => o.chance), [1, 0, 0]);
    assert.equal(banned.pot, 1);
    assert.equal(banned.expected, 0);
});

test("the last expensive card leaves Bishop a reserve after construction and Magician a contested exchange", () => {
    const view = nextDraft();
    const {ranking} = decide(view);
    assert.equal(ranking[0].role, "5_1");
    assert.equal(ranking[0].resource, "coins");
    assert.equal(ranking[0].resources + ranking[0].extraIncome, 4);
    assert.equal(ranking.find(r => r.role === "3_1").ability, 2.4);
    Object.assign(view.room, {phase: 2, currentCharacter: "5_1", buildDistricts: 1, incomeAction: true});
    Object.assign(view.player, {action: null, choose: null, character: ["5_1"]});
    assert.deepEqual(decide(view).args, ["coins"]);
    view.room.tookResource = true;
    view.room.playerGold[6] += 2;
    const build = decide(view);
    assert.deepEqual(build.builds, ["school_of_magic"]);
    assert.equal(build.taxes, 1);
    assert.equal(build.extraIncome, 1);
});

test("the leading King preserves 6/7 instead of trading Arsenal for a spent Thief's Den", () => {
    const view = nextDraft();
    const {room} = view;
    view.slot = 3;
    view.player = {action: null, hand: [], character: ["4_1"]};
    room.playerDistricts[2].push(...cards(["museum"]));
    room.playerDistricts[3].push(...cards(["arsenal"]));
    room.playerDistricts[7].push(...cards(["basilica"]));
    Object.assign(room, {phase: 2, currentPlayer: 3, currentCharacter: "4_1", king: 3, assassined: "3_1", robbed: "4_1",
        tookResource: true, buildDistricts: 0, playerCharacter: [[0], [0], ["1_1"], ["4_1"], [0], [0], [0], ["2_1"]],
        playerHand: [0, 1, 2, 0, 1, 1, 1, 2], playerGold: [1, 0, 0, 0, 4, 2, 5, 2],
        playerScore: [18, 14, 15, 28, 15, 15, 16, 22]});
    view.knownHands = {7: ["secret_vault"]};
    assert.equal(decide(view).event, "end-turn");
    // A different rival with a pending turn could still finish in front.
    room.playerDistricts[5].push(...cards(["castle"]));
    room.playerScore[5] = 26;
    room.playerGold[5] = 5;
    const save = decide(view);
    assert.equal(save.event, "arsenal-destroy");
    assert.equal(save.args[0], 5);
    assert.ok(save.stopsFinish);
    assert.equal(save.lostSetup, 2.5);
    assert.equal(save.ownSetupLoss, 2.5);
});

test("last district search uses pending income when choosing between a Citadel and a cheap finisher", () => {
    const view = opening({role: "8_1", action: "warlord-action", gold: 0, hand: ["docks"],
        city: ["artisans_court", "docks", "watchtower", "castle", "fortress", "manor"]});
    Object.assign(view.room, {roundNumber: 10, incomeAction: true, playerScore: [20, 24, 22, 24, 16]});
    assert.deepEqual(decide(view).args, ["card"]);
    view.room.phase = 3;
    view.room.tookResource = true;
    Object.assign(view.player, {chooseSource: "districtDeck", choose: cards(["church", "citadel"])});
    assert.deepEqual(decide(view).args, [0]);
    view.room.phase = 2;
    view.player.hand.push(view.player.choose[0]);
    view.room.playerHand[0]++;
    assert.equal(decide(view).event, "take-income");
    view.room.incomeAction = false;
    view.room.playerGold[0] = 2;
    assert.equal(decide(view).score, 29);
});

test("first pick searches safely for Temple and targets the points leader instead of exposing Tax Collector", () => {
    const view = opening({role: "1_1", action: "choose", gold: 1, hand: ["docks", "citadel"],
        city: ["artisans_court", "docks", "watchtower", "castle", "fortress", "manor"],
        rivals: [["church", "haunted_quarter", "park", "prison", "cathedral"],
            ["quarry", "castle", "tavern", "barracks", "temple"],
            ["market", "harbor", "papal_residence", "library", "map_room"],
            ["harbor", "dragon_gate", "manor", "palace", "watchtower"]]});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    Object.assign(view.room, {roundNumber: 11, phase: 1, currentCharacter: "0", characterFace: ["2_1", "7_1"],
        playerGold: [1, 0, 4, 0, 2], playerScore: [20, 18, 16, 24, 22], playerHand: [2, 2, 2, 1, 1],
        playerCharacter: [[], [], [], [], []], tax: 4, buildDistricts: -1});
    Object.assign(view.player, {character: [], choose: ["1_1", "3_1", "4_1", "5_1", "8_1", "9_3"]});
    const bot = createBot(api);
    const choice = bot.decide(view).ranking[0];
    assert.equal(choice.role, "1_1");
    assert.deepEqual(choice.finish.type, "temple");
    assert.equal(choice.finish.score, 28);
    Object.assign(view.room, {phase: 2, currentCharacter: "1_1", buildDistricts: 1,
        playerCharacter: [["1_1"], [0], [0], [0], [0]]});
    Object.assign(view.player, {action: "assassin-action", choose: null, character: ["1_1"]});
    const shot = bot.decide(view);
    assert.equal(shot.weights[0].likelySlot, 3);
    view.player.action = null;
    assert.deepEqual(bot.decide(view).args, ["card"]);
    view.room.districtDeckCount = 0;
    assert.deepEqual(bot.decide(view).args, ["coins"]);
});

// Set up a mid-turn position, then let the engine validate and settle each
// command. The next decision uses only the public board and this seat's reply.
function playBotTurn(view, {bot = adaptiveFactories[2](api), deck, hands = {}} = {}) {
    const {slot, setup} = view;
    const {game, messages} = support.createRoom(Object.keys(view.room.playerHand).length);
    game.userEvent("host", "start-game", [setup.characters, setup.districts.unique, null,
        support.timer, setup.districts.basic, {rules: setup.rules, starting: setup.starting}]);
    Object.assign(game.room, structuredClone(view.room));
    Object.assign(game.state.players[slot], structuredClone(view.player));
    game.state.characterRoles[view.room.currentCharacter] = slot;
    game.state.currentIndCharacter = view.room.characterInGame.indexOf(view.room.currentCharacter) + 1;
    game.state.turnStartCitySize = api.getCityDistrictCount(view.room.playerDistricts[slot]);
    if (deck) game.state.districtDeck.splice(0, deck.length, ...cards(deck));
    for (const [seat, names] of Object.entries(hands)) game.state.players[seat].hand = cards(names);
    return event => {
        const move = bot.decide(view);
        assert.equal(move.event, event);
        const user = game.room.playerSlots[slot];
        messages.length = 0;
        game.userEvent(user, move.event, move.args);
        const board = messages.findLast(m => m.event === "state").data;
        assert.ok(board.stateRevision > view.room.stateRevision);
        view.room = structuredClone(board);
        view.player = structuredClone(messages.findLast(m => m.event === "player-state" && m.target === user).data);
        return move;
    };
}

test("round three Queen funds the Forge and its draw instead of taking a single card", () => {
    const view = liveLineup(position({role: "9_2", city: ["monastery", "church"], hand: ["forgery", "flea_market"],
        gold: 5, rivals: [[], [], [], [], []]}));
    Object.assign(view.room, {roundNumber: 3, tookResource: false, districtDeckCount: 53, districtDiscardCount: 2});
    const play = playBotTurn(view);
    const move = play("take-resources");
    assert.deepEqual(move.args, ["coins"]);
    assert.equal(move.forge.count, 3);
    assert.equal(move.forge.deferred, false);
    assert.equal(view.room.playerGold[0], 7);
    assert.deepEqual(play("build").builds, ["forgery"]);
    assert.equal(view.room.playerGold[0], 2);
    play("forgery-action");
    assert.equal(view.room.playerGold[0], 0);
    assert.equal(view.player.hand.length, 4);
});

test("an empty hand can fund the Forge next turn, but cannot reuse it or count unavailable cards", () => {
    const view = liveLineup(position({role: "9_2", city: ["monastery"], hand: ["forgery"], gold: 3,
        rivals: [[], [], [], [], []]}));
    Object.assign(view.room, {roundNumber: 3, tookResource: false});
    const bot = adaptiveFactories[2](api);
    const move = bot.decide(view);
    assert.deepEqual(move.args, ["coins"]);
    assert.equal(move.forge.deferred, true);
    const forge = view.player.hand.pop();
    view.room.playerDistricts[0].push(forge);
    view.room.playerGold[0] = view.room.playerHand[0] = 0;
    view.room.roundNumber++;
    view.room.turnId++;
    assert.deepEqual(bot.decide(view).args, ["coins"]);
    forge.actionsUsed = {forgery: view.room.turnId};
    assert.deepEqual(bot.decide(view).args, ["card"]);
    view.room.turnId++;
    view.room.districtDeckCount = 1;
    assert.deepEqual(bot.decide(view).args, ["card"]);
});

test("round four Abbot collects both coins to build the Forge and leave no blackmail stake", () => {
    const view = liveLineup(position({role: "5_2", action: "abbat-action", city: ["castle", "prison", "trading_post"],
        rivals: [["exchange", "quarry"], ["fortress"], ["seminary", "market"], ["monastery", "church"],
            ["harbor", "sloboda"]], hand: ["forgery", "manor"]}));
    view.slot = 4;
    Object.assign(view.room, {roundNumber: 4, currentPlayer: 4, king: 4, incomeAction: true,
        districtDeckCount: 45, districtDiscardCount: 4, characterFace: ["9_2"],
        playerGold: [3, 2, 3, 3, 3, 2], playerHand: [1, 2, 4, 3, 2, 8], playerScore: [8, 10, 5, 6, 5, 10],
        playerCharacter: [["1_2"], [0], ["2_2"], [0], ["5_2"], ["4_2"]]});
    const play = playBotTurn(view);
    const collect = play("mixed-income");
    assert.deepEqual(collect.args, [0, view.room.turnId]);
    assert.equal(view.room.playerGold[4], 5);
    const build = plan({...context(api, view), weights: defaultWeights});
    assert.ok(build.blackmailSaved > 0);
    assert.deepEqual(play("build").builds, ["forgery"]);
    assert.equal(view.room.playerGold[4], 0);
    assert.deepEqual(view.player.hand.map(c => c.type), ["manor"]);
});

test("Philharmonic Hall gives bots the split action and the full Patriarch draw, while preserving trade points", () => {
    for (const [role, source] of [["4_3", "manor"], ["5_4", "temple"], ["6_4", "market"], ["8_1", "prison"]]) {
        const view = position({role, city: ["money_changers", source], gold: 6, hand: []});
        Object.assign(view.room, {incomeAction: true, buildDistricts: 0});
        const move = decide(view);
        if (role === "6_4") {
            assert.equal(move.event, "take-income");
            continue;
        }
        assert.equal(move.event, "mixed-income", role);
        assert.deepEqual(move.args, [role === "5_4" ? 2 : 1, view.room.turnId]);
    }
});

test("Abbot's mixed income can finance three cards after building the last card", () => {
    const view = liveLineup(position({role: "5_2", city: ["monastery", "church"], gold: 5,
        hand: ["forgery"], rivals: [[], [], [], [], []]}));
    Object.assign(view.room, {incomeAction: true, roundNumber: 4, playerHand: [1, 2, 2, 2, 2, 2]});
    const play = playBotTurn(view);
    play("build");
    assert.equal(view.room.playerGold[0], 0);
    assert.equal(play("mixed-income").args[0], 0);
    play("forgery-action");
    assert.equal(view.player.hand.length, 3);
    assert.equal(view.room.playerGold[0], 0);
});

test("round five Queen prefers the Court with a full expensive hand and no spare gold for the Forge", () => {
    const view = position({role: "9_2", king: 3, city: ["watchtower", "prison", "monastery"],
        rivals: [["monastery", "manor", "poor_house"], ["castle", "market", "factory"],
            ["papal_residence", "cathedral", "manor"], ["castle", "barracks", "tavern"]],
        hand: ["imperial_treasury", "town_hall", "secret_vault", "artisans_court",
            "forgery", "school_of_magic", "arsenal"]});
    view.setup = botPreset(["--second-line", "--no-repeat-discard", "--triple-arsenal-chest"]);
    view.slot = 2;
    Object.assign(view.room, {roundNumber: 5, currentPlayer: 2, characterInGame: view.setup.characters,
        characterFace: ["5_2", "8_2"], playerGold: [0, 3, 4, 4, 7], playerHand: [6, 2, 7, 4, 4],
        playerCharacter: [["7_2"], ["6_2"], ["9_2"], ["1_2"], ["2_2"]]});
    const bot = adaptiveFactories[2](api);
    const move = bot.decide(view);
    assert.deepEqual(move.builds, ["artisans_court"]);
    assert.equal(move.score, 18);
    assert.deepEqual(decide(view).builds, ["artisans_court"]);
    view.room.ender = 3;
    assert.equal(bot.decide(view).score, 19);
    view.room.ender = null;
    view.room.playerGold[2] = 6;
    view.room.playerHand[2] = 2;
    view.player.hand = cards(["forgery", "artisans_court"]);
    assert.deepEqual(bot.decide(view).builds, ["forgery"]);
});

test("opening build priorities apply through round three and keep the full scoring rules", () => {
    const tiers = ["gold_mine", "laboratory", "poor_house", "framework", "citadel", "forgery",
        "school_of_magic", "artisans_court", "factory", "great_wall", "observatory", "library"];
    for (const roundNumber of [1, 3]) {
        for (let i = 1; i < tiers.length; i++) {
            const view = opening({gold: 6, hand: [tiers[i], tiers[i - 1]]});
            Object.assign(view.room, {roundNumber, tookResource: true});
            const chosen = decide(view);
            assert.deepEqual(chosen.builds, [tiers[i - 1]], tiers[i - 1] + " before " + tiers[i]);
            assert.equal(chosen.score, api.districts[tiers[i - 1]].cost);
        }
    }
    const view = opening({gold: 6, hand: ["framework", "dragon_gate"]});
    view.room.tookResource = true;
    assert.deepEqual(decide(view).builds, ["framework"]);
    assert.deepEqual(createBot(api, {openingPriority: 0}).decide(view).builds, ["dragon_gate"]);
    view.room.ender = 1;
    assert.deepEqual(decide(view).builds, ["dragon_gate"]);
    Object.assign(view.room, {ender: null, roundNumber: 4});
    assert.deepEqual(decide(view).builds, ["dragon_gate"]);
});

test("colored sixes receive the same early tier except Exchange with Alchemist", () => {
    for (const type of ["sloboda", "papal_residence", "exchange", "citadel"]) {
        const view = opening({gold: 6, hand: ["forgery", type]});
        view.room.tookResource = true;
        assert.deepEqual(decide(view).builds, [type]);
        view.setup.characters[5] = "6_2";
        assert.deepEqual(decide(view).builds, [type === "exchange" ? "forgery" : type]);
    }
});

test("Tax Collector keeps Mirror Hall and two coins with Castle when no strong copy is available", () => {
    const view = position({role: "9_3", gold: 6, king: 5,
        hand: ["mirror_hall", "necropolis", "arsenal", "castle"],
        rivals: [["stable", "barracks"], ["observatory"], ["church", "tavern"], ["monument", "manor"],
            ["barracks", "trading_post"], ["harbor", "manor"], ["den_of_thieves"]]});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    Object.assign(view.room, {playerGold: [6, 0, 0, 0, 0, 0, 1, 0], playerHand: [4, 2, 4, 4, 2, 2, 2, 1]});
    assert.deepEqual(decide(view).builds, ["castle"]);
    view.room.playerDistricts[1].push(...cards(["gold_mine"]));
    assert.deepEqual(decide(view).builds, ["gold_mine"]);
    view.room.playerDistricts[1].pop();
    view.room.ender = 1;
    assert.deepEqual(decide(view).builds, ["mirror_hall"]);
});

test("Mirror Hall copies a top six but does not get the opening premium for a cheaper target", () => {
    const view = opening({gold: 6, hand: ["mirror_hall", "great_wall"],
        rivals: [["framework", "poor_house"], ["laboratory", "gold_mine"], [], []]});
    view.room.tookResource = true;
    assert.equal(decide(view).event, "build-mirror");
    assert.deepEqual(decide(view).args, [0, 2, 1]);
    view.room.playerDistricts[2] = [];
    assert.deepEqual(decide(view).builds, ["great_wall"]);
    Object.assign(view.room, {phase: 3, buildDistricts: 0});
    view.player.choose = cards(["library", "gold_mine"]);
    assert.deepEqual(decide(view).args, [1]);
});

test("Necropolis spends a cheap district and the old chest payout precedes tax", () => {
    const view = opening({city: ["castle", "old_chest", "market"], gold: 0, hand: ["palace", "necropolis"]});
    view.room.tookResource = true;
    const move = decide(view);
    assert.equal(move.event, "build-necropolis");
    assert.deepEqual(move.args, [1, 1]);
    assert.equal(move.taxes, 1);
    assert.equal(move.score, 11);
    view.room.playerDistricts[0] = cards(["castle", "manor"]);
    assert.equal(decide(view).event, "end-turn");
});

test("Den of Thieves uses three weak cards and protects scoring cards", () => {
    const view = opening({hand: ["den_of_thieves", "church", "tavern", "temple", "secret_vault"], gold: 3});
    view.room.tookResource = true;
    const move = decide(view);
    assert.equal(move.event, "build-den-of-thieves");
    assert.deepEqual(move.args[0].sort(), [1, 2, 3]);
    assert.equal(move.taxes, 0);
});

test("Magician funds Monument before trading one green card for three with a Treasury", () => {
    const view = opening({city: ["market", "imperial_treasury"], hand: ["monument", "docks"],
        gold: 3, role: "3_1", action: "magician-action"});
    Object.assign(view.room, {roundNumber: 4, playerHand: [2, 2, 2, 3, 2]});
    assert.deepEqual(decide(view).args, ["coins"]);
    view.room.tookResource = true;
    view.room.playerGold[0] = 5;
    const move = decide(view);
    assert.deepEqual(move.builds, ["monument"]);
    view.room.playerDistricts[0].push(view.player.hand.shift());
    view.room.playerHand[0]--;
    view.room.playerGold[0] = 0;
    view.room.buildDistricts = 0;
    assert.equal(decide(view).event, "exchange-hand");
    assert.deepEqual(decide(view).args, [3]);
});

test("Magician can redraw weak cards of his own, protecting the Vault and a strong district", () => {
    const view = opening({role: "3_1", action: "magician-action", city: ["church"],
        hand: ["church", "market", "secret_vault", "laboratory"]});
    Object.assign(view.room, {tookResource: true, buildDistricts: 0});
    assert.equal(decide(view).event, "exchange-hand");
    assert.deepEqual(decide(view).args, [0, [0, 1]]);
    view.room.districtDeckCount = 0;
    assert.equal(decide(view).event, "end-turn");
});

test("Treasury protects points by building even after killing this round's Thief", () => {
    const view = opening({city: ["market", "imperial_treasury"], hand: ["monument", "docks"],
        gold: 7, role: "1_1"});
    Object.assign(view.room, {roundNumber: 5, tookResource: true, assassined: "2_1"});
    const move = decide(view);
    assert.deepEqual(move.builds, ["monument"]);
    assert.equal(move.taxes, 1);
    assert.equal(move.score, 13);
    view.room.ender = 2;
    assert.equal(decide(view).event, "end-turn");
});

test("round three Framework searches beyond Harbor and compares actual replacements", () => {
    const view = opening({role: "9_3", city: ["framework"], gold: 0, king: 4,
        hand: ["harbor", "old_chest", "museum"],
        rivals: [["prison", "factory"], ["church", "town_hall"], ["harbor"], ["den_of_thieves"]]});
    view.setup = botPreset(["--triple-arsenal-chest", "--no-repeat-discard"]);
    Object.assign(view.room, {roundNumber: 3, characterInGame: view.setup.characters, characterFace: ["2_1", "8_1"],
        playerHand: [3, 4, 2, 3, 1], districtDeckCount: 78});
    const bot = adaptiveFactories[2](api);
    const pick = bot.decide(view);
    assert.deepEqual(pick.args, ["card"]);
    assert.equal(pick.upgrade.total, 90);
    assert.equal(pick.upgrade.chance, hitChance(90, pick.upgrade.hits, 2));
    assert.ok(pick.draw > pick.coinValue);
    view.room.tookResource = true;
    assert.equal(bot.decide(view).event, "end-turn");
    view.room.phase = 3;
    Object.assign(view.player, {chooseSource: "districtDeck", choose: cards(["palace", "poor_house"])});
    assert.deepEqual(bot.decide(view).args, [1]);
    view.player.hand.push(view.player.choose[1]);
    view.room.playerHand[0]++;
    view.room.phase = 2;
    const build = bot.decide(view);
    assert.equal(build.event, "framework-action");
    assert.deepEqual(build.args, [3, 0, view.room.stateRevision]);
    assert.equal(build.score, 4);
});

test("Framework values opening engines, affordable effects later, and actual final points", () => {
    function replace(hand, roundNumber, gold = 0, final = false, alchemist = false) {
        const view = opening({role: "9_3", city: ["framework"], gold, hand});
        if (alchemist) view.setup.characters[5] = "6_2";
        Object.assign(view.room, {roundNumber, tookResource: true, ender: final ? 1 : null});
        const decision = adaptiveFactories[2](api).decide(view);
        assert.equal(decision.event, "framework-action");
        return decision.builds[0];
    }
    for (const type of ["gold_mine", "laboratory", "poor_house", "forgery", "sloboda",
        "papal_residence", "citadel", "exchange"])
        assert.equal(replace(["harbor", type], 3), type);
    assert.equal(replace(["exchange", "forgery"], 3, 0, false, true), "forgery");
    assert.equal(replace(["palace", "forgery"], 6, 0), "palace");
    assert.equal(replace(["palace", "forgery"], 6, 2), "forgery");
    assert.equal(replace(["laboratory", "gold_mine"], 6), "gold_mine");
    assert.equal(replace(["laboratory", "gold_mine", "temple"], 6), "laboratory");
    assert.equal(replace(["gold_mine", "dragon_gate"], 3, 0, true), "dragon_gate");
});

test("Framework counts copies and known cards, respects the construction ban and available draws", () => {
    const view = opening({role: "9_3", city: ["framework", "observatory"], gold: 0, hand: ["harbor"]});
    view.startingCounts = {gold_mine: 1, laboratory: 1, temple: 4};
    view.knownHands = {2: ["gold_mine"]};
    assert.equal(decide(view).upgrade.chance, hitChance(5, 1, 3));
    view.room.districtDeckCount = 1;
    assert.equal(decide(view).upgrade.chance, hitChance(5, 1, 1));
    view.room.buildingBan = true;
    assert.equal(decide(view).upgrade, null);
    view.room.buildingBan = false;
    view.room.districtDeckCount = 0;
    assert.deepEqual(decide(view).args, ["coins"]);
});

test("Architect saves for Framework then replaces it with Laboratory and uses it immediately", () => {
    const view = opening({city: ["haunted_quarter", "citadel"], role: "7_1", gold: 0,
        hand: ["framework", "laboratory", "temple", "market"]});
    Object.assign(view.room, {roundNumber: 4, buildDistricts: 3, playerHand: [4, 1, 2, 3, 2]});
    assert.deepEqual(decide(view).args, ["coins"]);
    view.room.tookResource = true;
    view.room.playerGold[0] = 2;
    assert.equal(decide(view).event, "end-turn");
    view.room.roundNumber++;
    view.room.playerGold[0] = 4;
    assert.deepEqual(decide(view).builds.slice(0, 2), ["framework", "laboratory"]);
    view.room.playerDistricts[0].push(view.player.hand.shift());
    view.room.playerHand[0]--;
    view.room.buildDistricts--;
    view.room.playerGold[0] = 0;
    const replace = decide(view);
    assert.equal(replace.event, "framework-action");
    assert.deepEqual(replace.args, [0, 2, view.room.stateRevision]);
    view.room.playerDistricts[0][2] = view.player.hand.shift();
    view.room.playerHand[0]--;
    view.room.buildDistricts--;
    assert.equal(decide(view).event, "laboratory-action");
    assert.deepEqual(decide(view).args, [0, 2]);
});

function taxPot() {
    const view = opening({king: 4, city: ["castle", "barracks", "winery", "manor"],
        rivals: [["catacombs", "watchtower"], ["harbor", "castle", "trading_post"], ["market", "imperial_treasury"],
            ["haunted_quarter", "citadel", "market", "temple", "framework"]]});
    Object.assign(view.room, {roundNumber: 7, characterFace: ["6_1", "7_1"], phase: 1, currentCharacter: "0",
        buildDistricts: -1, playerGold: [0, 2, 0, 11, 0], playerHand: [2, 2, 1, 2, 1],
        playerScore: [13, 5, 10, 18, 18], tax: 5});
    return view;
}

test("Assassin's own gold cannot make Thief a better target than a full tax pot", () => {
    const view = taxPot();
    view.slot = view.room.currentPlayer = 3;
    view.room.playerCharacter = [[0], [0], [0], [], [0]];
    view.player = {action: "choose", hand: cards(["monument", "docks"]), choose: ["1_1", "4_1"], character: []};
    const bot = createBot(api);
    bot.decide(view);
    Object.assign(view.room, {phase: 2, buildDistricts: 1});
    view.room.currentCharacter = "1_1";
    view.room.playerCharacter[3] = ["1_1"];
    Object.assign(view.player, {action: "assassin-action", choose: null, character: ["1_1"]});
    const shot = bot.decide(view);
    assert.deepEqual(shot.args, ["9_3"]);
    const thief = move => move.weights.find(w => w.role === "2_1").score;
    view.room.playerGold[3] = 0;
    assert.equal(thief(bot.decide(view)), thief(shot));
    view.room.characterFace.push("9_3");
    assert.notEqual(bot.decide(view).args[0], "9_3");
});

test("first chooser secures a free Laboratory instead of chasing the tax pot", () => {
    const view = taxPot();
    view.slot = view.room.currentPlayer = 4;
    view.room.playerCharacter = [[], [], [], [], []];
    view.player = {action: "choose", hand: cards(["laboratory"]), character: [],
        choose: ["1_1", "2_1", "3_1", "4_1", "8_1", "9_3"]};
    const choice = decide(view).ranking[0];
    assert.equal(choice.role, "1_1");
    assert.equal(choice.safe, true);
    assert.deepEqual(choice.builds, ["laboratory"]);
    Object.assign(view.room, {phase: 2, currentCharacter: "1_1", buildDistricts: 1, tookResource: true});
    Object.assign(view.player, {action: null, character: ["1_1"]});
    const move = decide(view);
    assert.equal(move.event, "framework-action");
    assert.deepEqual(move.args, [0, 4, view.room.stateRevision]);
    assert.equal(move.taxes, 0);
});

test("a trailing Warlord saves the next Palace by breaking Temple instead of a stranded Treasury", () => {
    const view = taxPot();
    view.slot = view.room.currentPlayer = 1;
    Object.assign(view.room, {phase: 2, buildDistricts: 1, currentCharacter: "8_1", tookResource: true,
        playerGold: [0, 4, 0, 13, 0], playerScore: [13, 5, 11, 20, 18], playerHand: [2, 2, 1, 0, 1],
        playerCharacter: [[0], ["8_1"], ["3_1"], ["1_1"], [0]]});
    view.room.playerDistricts[2].push(...cards(["watchtower"]));
    view.player = {action: "warlord-action", character: ["8_1"], hand: cards(["palace", "map_room"])};
    const move = decide(view);
    assert.equal(move.event, "destroy");
    assert.deepEqual(move.args, [4, 3]);
    assert.equal(move.payment, 0);
});

test("a safe Tavern finish outranks stealing thirteen gold and works with another earliest role", () => {
    const view = taxPot();
    view.slot = view.room.currentPlayer = 4;
    view.room.playerDistricts[4].push(...cards(["laboratory"]));
    view.room.playerDistricts[3] = cards(["market"]);
    view.room.playerDistricts[2].push(...cards(["watchtower"]));
    Object.assign(view.room, {roundNumber: 8, tax: 0, characterFace: ["5_1", "7_1"],
        playerCharacter: [[], [], [], [], []], playerHand: [2, 2, 2, 0, 1],
        playerGold: [0, 1, 0, 13, 0], playerScore: [13, 5, 11, 2, 24]});
    view.player = {action: "choose", character: [], hand: cards(["tavern"]),
        choose: ["1_1", "2_1", "3_1", "6_1", "8_1", "9_3"]};
    const first = decide(view).ranking[0];
    assert.equal(first.role, "1_1");
    assert.equal(first.safeFinish, true);
    assert.equal(first.resource, "coins");
    assert.deepEqual(first.builds, ["tavern"]);
    const turn = structuredClone(view);
    Object.assign(turn.room, {phase: 2, currentCharacter: "1_1", buildDistricts: 1, tookResource: false});
    Object.assign(turn.player, {action: null, character: ["1_1"], choose: null});
    assert.deepEqual(decide(turn).args, ["coins"]);
    turn.room.playerGold[4] = 2;
    turn.room.tookResource = true;
    const finish = decide(turn);
    assert.deepEqual(finish.builds, ["tavern"]);
    assert.equal(finish.score, 29);
    view.room.characterFace = ["1_1", "7_1"];
    view.player.choose[0] = "5_1";
    const second = decide(view).ranking[0];
    assert.equal(second.role, "2_1");
    assert.equal(second.safeFinish, true);
    view.room.playerScore[0] = 35;
    assert.ok(decide(view).ranking.every(r => !r.safeFinish));
});

function frameworkRace() {
    const view = opening({king: 4, city: ["castle", "barracks", "winery", "manor", "temple"],
        rivals: [["catacombs", "watchtower"], ["harbor", "castle", "trading_post", "docks", "monument"],
            ["market", "castle", "museum"], ["haunted_quarter", "citadel", "market", "framework", "laboratory"]]});
    Object.assign(view.room, {roundNumber: 10, phase: 1, currentCharacter: "0", characterFace: ["2_1", "9_3"],
        playerGold: [1, 4, 1, 3, 2], playerScore: [17, 5, 18, 10, 20], playerHand: [0, 2, 1, 1, 2],
        playerCharacter: [[], [], [], [], []], buildDistricts: -1});
    return view;
}

test("a Warlord remembers the expensive hand taken by the Magician before spending on Temple", () => {
    const view = frameworkRace();
    view.room.playerDistricts[0].pop();
    view.room.playerDistricts[2] = cards(["harbor", "castle", "trading_post", "watchtower", "docks"]);
    Object.assign(view.room, {roundNumber: 9, phase: 2, currentCharacter: "8_1", buildDistricts: 1,
        playerGold: [2, 4, 3, 3, 2], playerScore: [16, 5, 14, 10, 20], playerHand: [1, 2, 1, 1, 2],
        playerCharacter: [["8_1"], [0], [0], ["1_1"], ["3_1"]], tookResource: true, incomeAction: true});
    view.player = {action: "warlord-action", character: ["8_1"], hand: cards(["temple"])};
    view.knownHands = {4: ["palace", "papal_residence"]};
    const move = decide(view);
    assert.equal(move.event, "destroy");
    assert.deepEqual(move.args, [4, 3]);
    assert.equal(move.payment, 2);
    assert.ok(move.upgrade >= 3);
    view.knownHands = {};
    assert.equal(evaluate(api, view).rivals.find(p => p.slot === 4).frameworkGain, 0);
});

test("first chooser protects a Framework upgrade from an empty-handed Magician", () => {
    const view = frameworkRace();
    view.slot = view.room.currentPlayer = 4;
    view.player = {action: "choose", character: [], hand: cards(["palace", "papal_residence"]),
        choose: ["1_1", "3_1", "4_1", "5_1", "7_1", "8_1"]};
    const choice = decide(view).ranking[0];
    assert.equal(choice.role, "1_1");
    assert.deepEqual(choice.builds, ["papal_residence"]);
});

test("Assassin passes two roles to a penniless leader who can draw and build as Merchant", () => {
    const view = opening({king: 4, city: ["palace", "castle", "park"], hand: ["keep", "memorial"],
        rivals: [["quarry", "watchtower"], ["observatory", "harbor", "castle"],
            ["trading_post", "citadel", "judicial_chamber", "docks", "manor"], ["manor", "castle", "monastery"]]});
    view.slot = view.room.currentPlayer = 2;
    Object.assign(view.room, {phase: 1, currentCharacter: "0", roundNumber: 7, characterFace: ["3_1", "9_3"],
        playerCharacter: [[0], [0], [], [], [0]], playerGold: [0, 0, 2, 0, 2],
        playerHand: [2, 1, 2, 0, 2], playerScore: [15, 5, 12, 17, 10], buildDistricts: -1});
    Object.assign(view.player, {action: "choose", character: [], choose: ["1_1", "5_1", "6_1"]});
    const bot = createBot(api);
    bot.decide(view);
    Object.assign(view.room, {phase: 2, currentCharacter: "1_1", buildDistricts: 1,
        playerCharacter: [[0], [0], ["1_1"], [0], [0]]});
    Object.assign(view.player, {action: "assassin-action", character: ["1_1"], choose: null});
    const shot = bot.decide(view);
    assert.deepEqual(shot.args, ["6_1"]);
    assert.equal(shot.weights[0].likelySlot, 3);
    assert.ok(shot.weights.find(t => t.role === "4_1").score <= 1);
    // The same player could finance a draw with Bishop instead.
    view.room.playerDistricts[3] = cards(["church", "citadel", "judicial_chamber", "temple", "manor"]);
    assert.deepEqual(bot.decide(view).args, ["5_1"]);
});

test("Assassin targets the advanced leader who picked before him", () => {
    const view = frameworkRace();
    view.slot = view.room.currentPlayer = 1;
    view.room.playerCharacter = [[0], [], [], [], [0]];
    view.player = {action: "choose", character: [], hand: cards(["palace", "map_room"]),
        choose: ["1_1", "4_1", "5_1", "7_1"]};
    const bot = createBot(api);
    bot.decide(view);
    Object.assign(view.room, {phase: 2, currentCharacter: "1_1", buildDistricts: 1,
        playerCharacter: [[0], ["1_1"], [0], [0], [0]]});
    Object.assign(view.player, {action: "assassin-action", character: ["1_1"], choose: null});
    const shot = bot.decide(view);
    assert.equal(shot.weights[0].likelySlot, 4);
    assert.deepEqual(shot.args, ["8_1"]);
});

test("Warlord breaks the leader's Trading Post then builds Monastery tax-free while Monument keeps 6/7", () => {
    const view = frameworkRace();
    view.slot = view.room.currentPlayer = 4;
    const green = view.room.playerDistricts[2];
    green.push(...cards(["manor"]));
    view.room.playerDistricts[1].push(...cards(["map_room"]));
    Object.assign(view.room, {phase: 2, currentCharacter: "8_1", buildDistricts: 1, tookResource: true,
        playerGold: [3, 0, 0, 3, 4], playerHand: [2, 1, 2, 1, 1], playerScore: [17, 11, 21, 10, 20],
        playerCharacter: [["3_1"], ["1_1"], ["7_1"], ["4_1"], ["8_1"]]});
    view.player = {action: "warlord-action", character: ["8_1"], hand: cards(["monastery"])};
    const attack = decide(view);
    assert.equal(attack.event, "destroy");
    assert.deepEqual(attack.args, [2, 2]);
    assert.equal(attack.payment, 1);
    assert.equal(attack.lostSetup, 0);
    assert.equal(api.getCityDistrictCount(green), 6);
    green.splice(2, 1);
    assert.equal(api.getCityDistrictCount(green), 6);
    view.room.playerGold[4]--;
    view.room.playerScore[2] -= 2;
    view.player.action = null;
    const build = decide(view);
    assert.deepEqual(build.builds, ["monastery"]);
    assert.equal(build.taxes, 0);
    assert.equal(build.score, 26);
});

test("a temporary crown does not justify paying tax on Memorial instead of building Church", () => {
    const view = opening({role: "1_1", hand: ["church", "tavern", "ivory_tower", "memorial"]});
    const first = decide(view);
    assert.deepEqual(first.builds, ["church"]);
    assert.equal(first.taxes, 0);
    view.room.playerDistricts[0] = [view.player.hand.shift()];
    view.room.playerGold[0] = 0;
    view.room.playerHand[0]--;
    view.room.buildDistricts = 0;
    assert.deepEqual(decide(view).args, ["coins"]);

    const final = opening({role: "4_1", gold: 4, hand: ["castle", "memorial"]});
    Object.assign(final.room, {ender: 1, tookResource: true});
    assert.deepEqual(decide(final).builds, ["memorial"]);
    assert.equal(decide(final).score, 8);
});

test("Divination Tower changes the resource decision using only its own immediate preview", () => {
    const view = position({city: ["divination_tower"], gold: 6, hand: ["church", "market"]});
    view.room.tookResource = false;
    const bot = createBot(api);
    assert.equal(bot.decide(view).event, "divination-tower-action");
    view.room.playerDistricts[0][0].actionsUsed = {divination_tower: view.room.turnId};
    view.room.phase = 3;
    view.room.stateRevision++;
    Object.assign(view.player, {action: "district-peek", choose: cards(["divination_tower", "divination_tower", "dragon_gate"])});
    assert.equal(bot.decide(view).event, "district-peek-close");
    Object.assign(view.player, {action: null, choose: null});
    view.room.phase = 2;
    view.room.stateRevision++;
    assert.deepEqual(bot.decide(view).args, ["coins"]);
    view.room.stateRevision++;
    assert.deepEqual(bot.decide(view).args, ["card"]);
    view.room.turnId++;
    view.room.districtDeckCount = 0;
    assert.equal(bot.decide(view).event, "take-resources");
});

test("the bot collects only from an unused Catacombs with gold left", () => {
    const view = position({city: ["catacombs", "catacombs"], hand: []});
    const [empty, ready] = view.room.playerDistricts[0];
    empty.catacombsGold = 0;
    const move = decide(view);
    assert.equal(move.event, "catacombs-action");
    assert.deepEqual(move.args, [1]);
    ready.actionsUsed = {catacombs: view.room.turnId};
    assert.equal(decide(view).event, "end-turn");
    view.room.turnId++;
    assert.equal(decide(view).event, "catacombs-action");
});

test("Judicial Chamber delays imminent opponents only once and never duplicates a ban", () => {
    const view = position({city: ["judicial_chamber"], hand: [], rivals: [
        ["market", "castle", "church", "fortress", "manor", "tavern"], [], []]});
    assert.equal(decide(view).event, "judicial-chamber-action");
    view.room.nextRoundBuildingBan = true;
    assert.equal(decide(view).event, "end-turn");
    view.room.nextRoundBuildingBan = false;
    view.room.playerDistricts[0][0].judicialUsed = true;
    assert.equal(decide(view).event, "end-turn");
});

test("Workshop needs more than three useful discounts and preserves the current build", () => {
    const view = position({city: ["architects_workshop"], hand: ["palace", "church", "monastery", "barracks"], gold: 7});
    assert.equal(decide(view).event, "architects-workshop-action");
    view.room.playerDistricts[0][0].actionsUsed = {architects_workshop: view.room.turnId};
    assert.equal(decide(view).event, "build");
    view.room.turnId++;
    view.room.playerGold[0] = 5;
    assert.equal(decide(view).event, "build");
    view.room.playerGold[0] = 7;
    view.player.hand[0].buildDiscount = 5;
    assert.equal(decide(view).event, "build");
});

test("Laboratory can fund a better build even with another one immediately available", () => {
    const view = position({city: ["laboratory"], hand: ["market", "laboratory", "cathedral"], gold: 3});
    const move = decide(view);
    assert.equal(move.event, "laboratory-action");
    assert.deepEqual(move.args, [1, 0]);
});

test("Magician funds Manor instead of building Trading Post for a swap he would decline", () => {
    const view = opening({role: "3_1", action: "magician-action", king: 4,
        hand: ["manor", "barracks", "keep", "trading_post"], rivals: [[], [], [], ["memorial"]]});
    view.room.playerGold[4] = 0;
    view.room.playerHand[4] = 3;
    view.room.playerScore[4] = 8;
    assert.deepEqual(decide(view).args, ["coins"]);
    view.room.playerGold[0] += 2;
    view.room.tookResource = true;
    const build = decide(view);
    assert.deepEqual(build.builds, ["manor"]);
    assert.equal(build.taxes, 1);
});

test("Architect spends the last coin on Old Chest before taking gold with a large exposed hand", () => {
    const view = opening({role: "7_1", gold: 1, king: 3, city: ["castle"],
        hand: ["palace", "secret_vault", "fortress", "old_chest", "dragon_gate"],
        rivals: [["memorial"], ["trading_post", "barracks"], ["market"], ["cathedral", "manor"]]});
    Object.assign(view.room, {roundNumber: 2, characterFace: ["1_1", "3_1"], buildDistricts: 3,
        playerHand: [5, 3, 2, 3, 2], playerGold: [1, 0, 2, 0, 0]});
    const build = decide(view);
    assert.deepEqual(build.builds, ["old_chest"]);
    assert.equal(build.taxes, 0);
    view.room.playerDistricts[0].push(view.player.hand.splice(build.args[0], 1)[0]);
    view.room.playerGold[0] = 0;
    view.room.playerHand[0]--;
    view.room.buildDistricts--;
    const resource = decide(view);
    assert.deepEqual(resource.args, ["coins"]);
    assert.ok(resource.nextRoundRisk > 0);
});

test("Tax Collector funds Cathedral or Church without paying himself even with gold left", () => {
    const first = opening({role: "9_3", gold: 3, king: 1,
        hand: ["quarry", "manor", "cathedral", "palace"], rivals: [["castle"], ["memorial"], ["trading_post"], []]});
    const second = opening({role: "9_3", gold: 1, king: 2, city: ["memorial"],
        hand: ["church", "tavern", "ivory_tower"],
        rivals: [["trading_post", "barracks"], ["market"], ["cathedral", "manor"], ["castle", "old_chest"]]});
    Object.assign(second.room, {roundNumber: 2, characterFace: ["1_1", "3_1"],
        playerHand: [3, 2, 3, 2, 5], playerGold: [1, 2, 0, 0, 0]});
    for (const [view, expected] of [[first, "cathedral"], [second, "church"]]) {
        assert.deepEqual(decide(view).args, ["coins"]);
        view.room.playerGold[0] += 2;
        view.room.tookResource = true;
        const build = decide(view);
        assert.deepEqual(build.builds, [expected]);
        assert.equal(build.taxes, 0);
    }
});

test("Arsenal breaks a pending 6/7 setup even with an empty hand before hitting a 5/7 score leader", () => {
    const view = position({role: "2_1", hand: ["monastery"], gold: 2,
        city: ["well_of_wishes", "prison", "haunted_quarter", "arsenal", "barracks"],
        rivals: [["monastery", "basilica", "map_room", "divination_tower", "sloboda"],
            ["market", "trading_post", "church", "manor", "castle", "palace"], [], [], []]});
    const {room} = view;
    room.characterFace = ["7_1"];
    room.playerCharacter[1] = ["1_1"];
    room.playerHand[2] = room.playerGold[2] = 0;
    assert.equal(evaluate(api, view).threatSlot, 1);
    const move = decide(view);
    assert.equal(move.event, "arsenal-destroy");
    assert.deepEqual(move.args, [2, 5, 3]);
    room.playerCharacter[2] = ["1_1"];
    room.playerCharacter[1] = [0];
    assert.deepEqual(decide(view).args, [1, 2, 3]);
});

test("Arsenal weighs a remaining color income and paying for Forge separately from the card resource", () => {
    const view = position({role: "6_1", hand: [], gold: 0, city: ["arsenal"],
        rivals: [["monastery", "basilica", "map_room", "divination_tower", "sloboda"],
            ["watchtower", "prison", "barracks", "forgery", "market", "palace"], []]});
    const {room} = view;
    room.playerCharacter = [["6_1"], ["1_1"], [0], ["3_1"]];
    room.characterFace = ["7_1"];
    room.playerHand[2] = room.playerGold[2] = 0;
    // One affordable card in four. Taking two coins pays for three chances
    // from Forge, leaving the three military income coins for construction.
    view.startingCounts = {manor: 1, fortress: 3};
    const forge = decide(view);
    assert.deepEqual(forge.args, [2, 3, 0]);
    assert.equal(forge.drawChance, hitChance(4, 1, 3));
    room.playerDistricts[2][3] = cards(["library"])[0];
    assert.equal(decide(view).drawChance, hitChance(4, 1, 2));
    room.playerDistricts[2][3] = cards(["forgery"])[0];
    view.startingCounts = {fortress: 4};
    assert.deepEqual(decide(view).args, [1, 2, 0]);
    view.startingCounts = {manor: 1, fortress: 2, castle: 4, town_hall: 2, cathedral: 2, harbor: 3};
    assert.deepEqual(decide(view).args, [1, 2, 0]);
    view.startingCounts = {manor: 1, fortress: 3};
    // Architect can now be the hidden role, but its two coins cannot
    // cover the three-coin build. Only the Warlord's share contributes.
    room.characterFace = [];
    const uncertain = decide(view);
    assert.equal(uncertain.args[0], 2);
    assert.ok(uncertain.drawChance > 0 && uncertain.drawChance < forge.drawChance);
    room.assassined = "8_1";
    assert.deepEqual(decide(view).args, [1, 2, 0]);
});

test("Warlord can break a Tavern for free without spending his reserve on the crown bonus", () => {
    const view = opening({role: "8_1", action: "warlord-action", hand: ["manor", "keep"], king: 1,
        city: ["trading_post", "barracks", "prison"],
        rivals: [["memorial", "tavern", "market"], ["market"], ["cathedral", "manor"], ["castle", "old_chest"]]});
    Object.assign(view.room, {tookResource: true, buildDistricts: 0, playerGold: [2, 0, 0, 0, 2],
        playerHand: [2, 2, 3, 2, 5], roundNumber: 3});
    const crowned = api.calculateDistrictScoreDetails(view.room.playerDistricts[1], {crowned: true});
    view.room.playerScore[1] = crowned.total;
    view.room.playerScoreDetails = {1: crowned};
    assert.notEqual(evaluate(api, view).threatSlot, 1);
    const move = decide(view);
    assert.equal(move.event, "destroy");
    assert.equal(move.payment, 0);
    assert.deepEqual(move.args, [1, 1]);
});

function exposedRedSeat() {
    const view = position({role: "8_1", action: "warlord-action", city: ["mirror_hall", "poor_house"],
        hand: ["citadel"], gold: 1, king: 3, rivals: [["stable", "barracks", "sloboda"],
            ["observatory", "flea_market"], ["church", "fortress", "necropolis"], ["monument", "manor", "old_chest"],
            ["barracks", "trading_post", "artisans_court"], ["harbor", "manor", "monastery", "arsenal"],
            ["den_of_thieves", "town_hall"]]});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    Object.assign(view.setup.districts.unique, {arsenal: 3, old_chest: 3});
    view.setup.rules.preventRepeatedRandomDiscard = true;
    Object.assign(view.room, {roundNumber: 5, characterInGame: view.setup.characters, tax: 1, assassined: "4_1",
        districtDeckCount: 53, districtDiscardCount: 10, incomeAction: false, robbed: "3_1",
        playerGold: [1, 0, 4, 2, 2, 0, 0, 1], playerHand: [1, 1, 3, 3, 2, 3, 0, 2],
        playerCharacter: [["8_1"], [0], ["2_1"], ["3_1"], [0], ["7_1"], ["1_1"], ["6_1"]]});
    return view;
}

test("the largest hand is exposed on all three late offers and protected if Magician is available", () => {
    const view = exposedRedSeat();
    Object.assign(view.room, {phase: 1, currentCharacter: "0", assassined: null, robbed: null, tax: 0,
        districtDeckCount: 57, districtDiscardCount: 8, tookResource: false, buildDistricts: -1,
        playerCharacter: [[], [], [], [0], [0], [0], [0], [0]],
        playerHand: [4, 1, 3, 0, 2, 2, 1, 3], playerGold: [1, 0, 2, 0, 2, 2, 2, 2],
        playerScore: [10, 11, 6, 8, 9, 5, 10, 6]});
    view.room.playerDistricts[3] = cards(["church", "tavern", "fortress"]);
    for (const slot of [5, 6, 7]) view.room.playerDistricts[slot].pop();
    view.player = {action: "choose", character: [], choose: ["4_1", "5_1", "8_1"],
        hand: cards(["necropolis", "arsenal", "castle", "exchange"])};
    const {ranking} = decide(view);
    assert.equal(ranking.length, 3);
    assert.ok(ranking.every(r => r.threats.some(t => t.attacker === "3_1" && t.loss > 0)));
    view.player.choose = ["3_1", "4_1", "8_1"];
    const protectedChoice = decide(view).ranking[0];
    assert.equal(protectedChoice.role, "3_1");
    assert.ok(!protectedChoice.threats.some(t => t.attacker === "3_1"));
});

test("Poor House covers the Warlord's last coin after income, but cannot advance it", () => {
    const view = exposedRedSeat();
    view.knownHands = {3: ["arsenal", "castle", "exchange"]};
    const move = decide(view);
    assert.equal(move.event, "destroy");
    assert.deepEqual(move.args, [3, 0]);
    assert.equal(move.payment, 1);
    assert.equal(move.poorHouse, 1);
    const house = view.room.playerDistricts[0].find(card => card.type === "poor_house");
    house.poorHouseGold = 0;
    assert.equal(decide(view).event, "end-turn");
    house.poorHouseGold = 1;
    assert.equal(decide(view).poorHouse, 1);
    assert.equal(house.poorHouseGold, 1);
    view.room.playerGold[0] = 0;
    assert.equal(decide(view).event, "end-turn");
    view.room.playerGold[0] = 1;
    view.room.incomeAction = true;
    assert.equal(decide(view).event, "take-income");
    view.room.incomeAction = false;
    view.room.playerDistricts[0].pop();
    assert.equal(decide(view).event, "end-turn");
});

test("Warlord collects military income to hit the stronger four-district city instead of a free Temple", () => {
    const view = position({role: "8_1", action: "warlord-action", king: 6,
        hand: ["library", "architects_workshop"], city: ["mirror_hall", "poor_house", "citadel"],
        rivals: [["stable", "barracks", "sloboda", "temple"], ["observatory", "flea_market"],
            ["church", "fortress", "necropolis", "castle"], ["monument", "manor", "old_chest"],
            ["barracks", "trading_post", "artisans_court", "prison"], ["harbor", "manor", "monastery"],
            ["den_of_thieves", "town_hall", "divination_tower"]]});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    view.slot = 5;
    Object.assign(view.room, {currentPlayer: 5, roundNumber: 7, turnId: 48, incomeAction: true, buildDistricts: 0,
        characterInGame: view.setup.characters, assassined: "7_1", robbed: "3_1",
        playerCharacter: [["6_1"], [0], ["3_1"], ["2_1"], ["1_1"], ["8_1"], ["4_1"], [0]],
        playerGold: [1, 0, 2, 7, 4, 0, 5, 0], playerHand: [0, 1, 2, 2, 2, 2, 1, 1],
        playerScore: [16, 12, 6, 16, 9, 11, 10, 14]});
    assert.equal(evaluate(api, view).threatSlot, 3);
    assert.equal(decide(view).event, "take-income");
    view.room.incomeAction = false;
    view.room.playerGold[5] = api.getColorIncome(view.room.playerDistricts[5], 8);
    const hit = decide(view);
    assert.equal(hit.event, "destroy");
    assert.deepEqual(hit.args, [3, 0]);
    assert.equal(hit.payment, 1);
    assert.equal(hit.damage, 2);
    assert.equal(view.room.playerGold[5] - hit.payment, 1);
    // Do not spend the last coin or put a Palace out of reach next round.
    view.room.playerGold[5] = 1;
    assert.deepEqual(decide(view).args, [1, 3]);
    view.room.playerGold[5] = 3;
    view.player.hand = cards(["palace"]);
    assert.deepEqual(decide(view).args, [1, 3]);
});

test("Warlord counts a lost setup once and reserves Court income for next round", () => {
    const view = position({role: "8_1", action: "warlord-action", king: 6, hand: [],
        city: ["mirror_hall", "poor_house", "citadel", "church", "well_of_wishes", "judicial_chamber"],
        rivals: [["stable", "barracks", "sloboda", "docks", "manor"],
            ["observatory", "flea_market", "cathedral", "museum", "trading_post"],
            ["church", "fortress", "necropolis", "castle", "exchange", "tavern"],
            ["monument", "manor", "old_chest", "gold_mine", "park"],
            ["barracks", "trading_post", "artisans_court", "prison", "architects_workshop", "library"],
            ["harbor", "manor", "monastery", "papal_residence"],
            ["town_hall", "divination_tower", "market", "basilica", "map_room"]]});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    const {room, player} = view;
    view.slot = 5;
    Object.assign(room, {currentPlayer: 5, roundNumber: 11, turnId: 77, incomeAction: true, tookResource: false,
        characterInGame: view.setup.characters, assassined: "9_3", robbed: "8_1", tax: 1,
        playerCharacter: [["7_1"], ["2_1"], ["1_1"], ["3_1"], [0], ["8_1"], ["4_1"], ["6_1"]],
        playerGold: [1, 0, 0, 0, 1, 0, 2, 0], playerHand: [1, 1, 1, 1, 0, 0, 1, 2],
        playerScore: [29, 17, 17, 26, 21, 21, 21, 24]});
    const bot = createBot(api);
    assert.deepEqual(bot.decide(view).args, ["card"]);
    room.tookResource = true;
    player.hand = cards(["winery", "manor"]);
    room.playerHand[5] = 2;
    assert.equal(bot.decide(view).event, "take-income");
    room.incomeAction = false;
    room.playerGold[5] = api.getColorIncome(room.playerDistricts[5], 8);
    const hit = bot.decide(view);
    assert.equal(hit.event, "destroy");
    assert.deepEqual(hit.args, [0, 5]);
    assert.equal(hit.payment, 2);
    assert.equal(hit.points, 4);
    assert.equal(hit.lostSetup, 2.5);
    assert.equal(hit.damage, 6.5);
    assert.equal(hit.courtIncome, 1);
    // Without a witnessed start the bot does not assume a Court payout.
    const cheaper = decide(view);
    assert.deepEqual(cheaper.args, [0, 3]);
    assert.equal(cheaper.lostSetup, 2.5);
    assert.equal(cheaper.courtIncome, 0);
    assert.equal(createBot(api, {setupLoss: 0}).decide(view).lostSetup, 0);
    room.turnId++;
    assert.equal(bot.decide(view).courtIncome, 0);
});

test("Warlord keeps the last coins for development unless a rival can finish", () => {
    const view = position({role: "8_1", action: "warlord-action", hand: ["capitol", "winery", "map_room"],
        city: ["market"], rivals: [["cathedral", "manor", "palace"], ["castle", "old_chest"], ["barracks", "prison"]]});
    view.room.playerGold = [2, 0, 0, 0];
    assert.equal(decide(view).event, "end-turn");
    view.room.citySize = 4;
    view.room.playerCharacter[1] = [0];
    view.room.characterInGame.push("9_3");
    const stop = decide(view);
    assert.equal(stop.event, "destroy");
    assert.deepEqual(stop.args, [1, 1]);
});

test("Warlord protects two military districts and funds a build, but is not a default catch-up pick", () => {
    const cities = [["tavern", "market"], ["trading_post", "barracks", "prison"], ["market"],
        ["cathedral", "manor"], ["castle", "old_chest"]];
    function choose(slot, hand, choose) {
        const view = opening({city: cities[0], rivals: cities.slice(1), hand});
        view.slot = slot;
        Object.assign(view.room, {roundNumber: 4, phase: 1, currentCharacter: "0", currentPlayer: slot,
            characterFace: ["7_1", "9_3"], playerHand: [2, 2, 3, 2, 5], playerGold: [0, 0, 0, 2, 2],
            playerCharacter: cities.map((_, i) => i < slot ? [0] : [])});
        Object.assign(view.player, {character: [], action: "choose", choose});
        return decide(view).ranking;
    }
    const first = choose(1, ["manor", "keep"], ["2_1", "3_1", "4_1", "5_1", "8_1"]);
    assert.equal(first[0].role, "8_1");
    assert.equal(first[0].resources, 2);
    assert.deepEqual(first[0].builds, ["manor"]);
    const second = choose(2, ["capitol", "winery", "map_room"], ["2_1", "4_1", "5_1", "8_1"]);
    assert.ok(["2_1", "4_1"].includes(second[0].role));
});

test("Warlord weighs the market's exchanges, destruction cost and the crown bonus of Memorial", () => {
    const view = position({hand: [], gold: 3, role: "8_1", action: "warlord-action",
        rivals: [["memorial", "flea_market"], [], []]});
    view.room.playerGold[1] = 8;
    assert.deepEqual(decide(view).args, [1, 1]);
    view.room.king = 1;
    assert.deepEqual(decide(view).args, [1, 0]);
    view.room.playerCharacter[1] = ["5_1"];
    assert.equal(decide(view).event, "end-turn");
});

test("Assassin and Thief focus on the plausible role of a rich rival, not just total color income", () => {
    for (const [role, action] of [["1_1", "assassin-action"], ["2_1", "thief-action"]]) {
        const view = position({role, action, rivals: [[], ["market", "tavern"], ["market", "docks"], ["market"]]});
        view.room.playerGold[1] = 9;
        view.room.playerHand[1] = 0;
        const move = decide(view);
        assert.equal(move.args[0], "3_1");
        assert.equal(move.weights[0].likelySlot, 1);
        view.room.playerHand[1] = 4;
        assert.equal(decide(view).args[0], "7_1");
        view.room.characterFace = ["7_1"];
        assert.notEqual(decide(view).args[0], "7_1");
    }
});

test("Assassin protects an exposed hand only when the Magician is a possible threat", () => {
    const view = position({role: "1_1", action: "assassin-action", gold: 0,
        hand: ["palace", "fortress", "castle"], rivals: [["market"], ["market"], ["harbor"], ["docks"]]});
    view.room.tookResource = false;
    view.room.playerHand[2] = 3;
    const attack = () => decide(view);
    assert.deepEqual(attack().args, ["3_1"]);
    assert.ok(attack().weights[0].handProtection > 0);
    view.room.characterFace = ["3_1"];
    assert.notEqual(attack().args[0], "3_1");
    view.room.characterFace = [];
    view.room.playerHand[2] = 6;
    assert.equal(attack().weights.find(t => t.role === "3_1").handProtection, 0);
});

test("two cards at zero gold favor funding a build or saving even if one more card looks tempting", () => {
    const view = position({gold: 0, hand: ["market", "palace"], city: ["temple", "church"]});
    view.room.tookResource = false;
    view.room.incomeAction = true;
    assert.deepEqual(decide(view).args, ["coins"]);
    view.player.hand = cards(["temple", "church"]);
    view.room.incomeAction = false;
    assert.deepEqual(decide(view).args, ["coins"]);
});

test("Laboratory can pay for the last building and empty the hand for Park", () => {
    const view = position({city: ["laboratory", "park"], hand: ["castle", "market"], gold: 0});
    assert.equal(decide(view).event, "laboratory-action");
    assert.deepEqual(decide(view).args, [0, 0]);
    view.room.playerGold[0] = 6;
    view.room.buildDistricts = 0;
    view.player.hand = cards(["market"]);
    view.room.playerHand[0] = 1;
    assert.equal(decide(view).event, "laboratory-action");
    view.player.hand = cards(["secret_vault"]);
    assert.equal(decide(view).event, "end-turn");
});

test("Flea Market cycles a duplicate once, keeps the Vault and skips a guaranteed redraw", () => {
    const view = position({city: ["market", "flea_market"], hand: ["secret_vault", "market"], gold: 0});
    assert.equal(decide(view).event, "flea-market-action");
    assert.deepEqual(decide(view).args, [1, 1]);
    view.room.playerDistricts[0][1].actionsUsed = {flea_market: view.room.turnId};
    assert.equal(decide(view).event, "end-turn");
    view.room.turnId++;
    view.room.districtDeckCount = 0;
    assert.equal(decide(view).event, "end-turn");
});

test("Flea Market replaces an unused duplicate before building and replans with the new card", () => {
    const view = position({city: ["market", "flea_market"], hand: ["church", "market", "secret_vault"], gold: 5});
    view.room.roundNumber = 7;
    const swap = decide(view);
    assert.equal(swap.event, "flea-market-action");
    assert.deepEqual(swap.args, [1, 1]);
    view.room.playerDistricts[0][1].actionsUsed = {flea_market: view.room.turnId};
    view.player.hand.splice(1, 1);
    view.player.hand.push(...cards(["cathedral"]));
    assert.deepEqual(decide(view).builds, ["cathedral"]);
});

test("round seven possessed Alchemist cycles the spare Tavern before choosing a build", () => {
    const view = position({role: "6_2", gold: 5, king: 1,
        city: ["watchtower", "prison", "monastery", "flea_market"],
        hand: ["tavern", "citadel", "sloboda", "church"],
        rivals: [["monastery", "manor", "poor_house", "watchtower", "market"],
            ["castle", "market", "factory", "forgery", "arsenal", "artisans_court"],
            ["papal_residence", "tavern", "manor", "memorial", "palace"],
            ["castle", "barracks", "cathedral", "observatory"]]});
    view.setup = botPreset(["--second-line", "--no-repeat-discard", "--triple-arsenal-chest"]);
    view.player.character = ["1_2"];
    Object.assign(view.room, {roundNumber: 7, witched: "6_2", witchedstate: 1,
        characterFace: ["3_2", "8_2"], characterInGame: view.setup.characters,
        playerGold: [5, 2, 0, 6, 1], playerHand: [4, 2, 5, 2, 3]});
    const move = adaptiveFactories[2](api).decide(view);
    assert.equal(move.event, "flea-market-action");
    assert.deepEqual(move.args, [0, 3]);
});

test("Flea Market protects payments and a winning finish", () => {
    const view = position({city: ["flea_market"], gold: 4, hand: ["den_of_thieves", "tavern", "temple"]});
    assert.equal(decide(view).event, "build-den-of-thieves");
    view.room.citySize = 2;
    view.player.hand = cards(["church", "flea_market", "secret_vault"]);
    assert.deepEqual(decide(view).builds, ["church"]);
});

test("Mirror Hall compares real instances and paying for the original even when no copy helps", () => {
    const view = position({hand: ["mirror_hall"], gold: 6, rivals: [["theater", "museum", "dragon_gate"], [], []]});
    const source = view.room.playerDistricts[1][1];
    source.exposition = cards(["castle", "market", "tavern", "church", "temple", "manor"]);
    const initial = structuredClone(view);
    const decision = decide(view);
    assert.equal(decision.event, "build-mirror");
    assert.deepEqual(decision.args, [0, 1, 1]);
    assert.equal(decision.score, source.cost + source.exposition.length);
    assert.deepEqual(view, initial);
    view.room.playerGold[0] = 5;
    assert.equal(decide(view).event, "end-turn");
    view.room.playerGold[0] = 6;
    view.room.playerDistricts[1] = cards(["theater", "temple"]);
    assert.equal(decide(view).event, "build");
});

test("Mirror Hall respects the target color, duplicate limit and extra builds", () => {
    const view = position({city: ["dragon_gate"], hand: ["mirror_hall"], gold: 6,
        rivals: [["dragon_gate", "stable", "palace"], [], []]});
    view.room.ender = 1;
    assert.equal(decide(view).event, "build");
    view.room.buildDistricts = 0;
    assert.deepEqual(decide(view).args, [0, 1, 1]);
    view.player.shamanForbiddenKind = 9;
    assert.equal(decide(view).event, "end-turn");
});

function draft(options = {}, variants = [], face = []) {
    const view = position(options);
    for (const id of variants) view.setup.characters[Number(id[0]) - 1] = id;
    Object.assign(view.room, {phase: 1, characterFace: face, currentCharacter: "0", buildDistricts: -1});
    const choose = view.setup.characters.filter(id => !face.includes(id));
    Object.assign(view.player, {action: "choose", character: [], choose});
    const {ranking} = decide(view);
    return Object.fromEntries(ranking.map(item => [item.role, item]));
}

test("tactical groups are distinct from being caught by ranks one or two", () => {
    for (const id of ["3_2", "3_3", "2_3", "2_4", "1_3", "1_4"]) assert.ok(characterProfile(id).disruptor);
    for (const id of ["1_2", "2_2", "1_1", "2_1", "3_1"]) assert.ok(characterProfile(id).catcher);
    assert.ok(!characterProfile("3_1").canCatch);
    assert.ok(characterProfile("1_3").canCatch);
    const role = draft({}, ["2_3"], ["1_1"])["4_1"];
    assert.equal(role.catchRisk, 0);
    assert.ok(role.risk > 0);
    assert.equal(draft({}, [], ["1_1"])["2_1"].safe, true);
    assert.equal(draft()["2_1"].safe, false);
});

test("player-count profiles and color competition affect value without changing received income", () => {
    for (const id of ["1_2", "2_3", "3_1", "3_3", "5_3", "8_3", "8_2", "9_3"])
        assert.equal(characterProfile(id).type, "А");
    for (const id of ["1_4", "1_1", "2_2", "2_1", "2_4", "8_1", "9_2"])
        assert.equal(characterProfile(id).type, "Б");
    assert.equal(characterProfile("4_1").type, "В");
    const small = draft({rivals: [[]]});
    const large = draft({rivals: [[], [], [], [], []]});
    assert.ok(small["1_1"].score > large["1_1"].score);
    assert.ok(small["2_1"].score > large["2_1"].score);
    const witch = rivals => draft({rivals}, ["1_2"])["1_2"].score;
    assert.ok(witch([[]]) < witch([[], [], [], [], []]));
    const options = {city: ["temple", "church"], king: 3};
    const alone = draft(options)["5_1"];
    const contested = draft({...options, rivals: [[], [], ["church"]]})["5_1"];
    assert.equal(alone.resources, contested.resources);
    assert.ok(alone.score > contested.score);
    assert.ok(small["5_1"].factors.color > large["5_1"].factors.color);
});

test("Alchemist risks the gold needed to build, Restorer loses tempo against multi-builders", () => {
    const alchemist = second => draft({hand: ["castle"], gold: 4}, ["6_2", second])["6_2"].score;
    assert.ok(alchemist("2_1") < alchemist("2_2"));
    assert.ok(alchemist("2_2") < alchemist("2_3"));
    const restore = seventh => draft({city: ["temple"], hand: ["castle"]}, ["9_4", seventh])["9_4"];
    assert.ok(restore("7_1").ability < restore("7_2").ability);
});

test("at zero cards six gold of Patriarch income can finance a draw over Wizard and Scholar", () => {
    const options = {city: ["temple", "church", "monastery"], hand: [], gold: 1, role: "5_4"};
    const ranks = draft(options, ["3_2", "5_4", "7_3"]);
    assert.equal(ranks["5_4"].resources, 6);
    assert.equal(ranks["5_4"].resource, "card");
    assert.ok(ranks["5_4"].score > ranks["3_2"].score);
    assert.ok(ranks["5_4"].score > ranks["7_3"].score);
    const view = position(options);
    view.room.incomeAction = true;
    view.room.tookResource = false;
    assert.deepEqual(decide(view).args, ["card"]);
    const rich = draft({...options, gold: 10}, ["3_2", "5_4", "7_3"]);
    assert.ok(rich["5_4"].score < rich["7_3"].score);
    const choice = draft({hand: ["palace", "docks", "cathedral"], gold: 1})["4_1"];
    assert.equal(choice.resource, "coins");
});

test("effective draw counts cards kept, including conditional districts", () => {
    const view = position({city: ["forgery", "park", "observatory"], hand: []});
    const sources = () => evaluate(api, view).effectiveDraw.map(x => x.source);
    assert.ok(sources().includes("forgery") && sources().includes("park"));
    assert.ok(!sources().includes("observatory"));
    view.room.playerGold[0] = 1;
    view.player.hand = cards(["manor"]);
    assert.ok(!sources().includes("forgery") && !sources().includes("park"));
    view.room.playerDistricts[0].push(...cards(["library"]));
    assert.ok(sources().includes("library"));
    view.room.districtDeckCount = 1;
    assert.deepEqual(sources(), []);
    assert.equal(draft({}, ["7_3"])["7_3"].drawCount, 1);
    assert.equal(draft()["7_1"].drawCount, 2);
});

test("Magician, Wizard, Shaman and Seer discount held cards in descending order", () => {
    const roles = ["3_1", "3_2", "3_4", "3_3"];
    const ranks = roles.map(id => draft({}, [id])["5_1"]);
    for (let i = 1; i < roles.length; i++) {
        assert.ok(ranks[i - 1].handCard < ranks[i].handCard);
        assert.ok(ranks[i - 1].risk > ranks[i].risk);
    }
    const view = position({role: "2_1"});
    const exposed = evaluate(api, view).resourceCard;
    view.room.characterFace = ["3_1"];
    const safe = evaluate(api, view).resourceCard;
    assert.ok(exposed < safe);
    view.room.characterFace = [];
    view.room.assassined = "3_1";
    assert.equal(evaluate(api, view).resourceCard, safe);
    view.room.assassined = null;
    view.player.character.push("3_1");
    assert.equal(evaluate(api, view).resourceCard, safe);
    assert.equal(read({role: "5_1"}).resourceCard, safe);
});

test("a uniquely short hand deters the Magician and makes taking that role more attractive", () => {
    const short = draft({hand: ["castle"], gold: 0});
    const equal = draft({hand: ["castle", "palace"], gold: 0});
    assert.ok(short["5_1"].handCard > equal["5_1"].handCard);
    assert.ok(short["3_1"].ability > equal["3_1"].ability);
    const view = position({hand: ["church"], gold: 2, action: "magician-action", role: "3_1"});
    assert.equal(decide(view).event, "build");
    view.room.buildDistricts = 0;
    view.player.hand = [];
    view.room.playerHand[0] = 0;
    view.room.playerHand[2] = 3;
    view.room.playerDistricts[1] = cards(["castle", "church", "temple", "watchtower", "tavern", "keep"]);
    view.room.playerScore[1] = 12;
    const swap = decide(view);
    assert.equal(swap.event, "exchange-hand");
    assert.deepEqual(swap.args, [1]);
    view.player.hand = cards(["secret_vault"]);
    view.room.playerHand[0] = 1;
    assert.equal(decide(view).event, "end-turn");
});

test("a marginal draw can cost the protection of a short hand before the Magician acts", () => {
    const view = position({hand: ["palace"], role: "2_1", gold: 5});
    view.room.tookResource = false;
    assert.deepEqual(decide(view).args, ["coins"]);
    view.room.characterFace = ["3_1"];
    assert.deepEqual(decide(view).args, ["card"]);
});

test("an openly discarded Magician can still take the largest hand next round", () => {
    const view = position({hand: ["palace", "castle", "cathedral"], gold: 6});
    Object.assign(view.room, {characterFace: ["3_1"], tookResource: false, buildDistricts: 0});
    const decision = decide(view);
    assert.ok(decision.nextRoundRisk > 0);
    assert.deepEqual(decision.args, ["coins"]);
    view.room.ender = 1;
    assert.equal(decide(view).nextRoundRisk, 0);
    assert.deepEqual(decide(view).args, ["card"]);
    view.room.ender = null;
    view.setup.characters[2] = "3_2";
    assert.equal(decide(view).nextRoundRisk, 0);
    assert.deepEqual(decide(view).args, ["card"]);
});

test("tax is waived at exactly zero and on the Tax Collector's own turn", () => {
    const view = position({hand: ["manor"], gold: 3});
    view.setup.characters.push("9_3");
    assert.equal(decide(view).taxes, 0);
    view.room.playerGold[0] = 4;
    const taxed = decide(view);
    assert.equal(taxed.event, "build");
    assert.equal(taxed.taxes, 1);
    view.room.currentCharacter = "9_3";
    assert.equal(decide(view).taxes, 0);
});

test("round four King collects income, spends it on Old Chest and takes gold without tax", () => {
    const {game} = support.createRoom(5);
    const setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    game.userEventHandlers["start-game"]("host", setup.characters, setup.districts.unique, null,
        support.timer, setup.districts.basic);
    const {room, state} = game;
    const slot = 0;
    Object.assign(room, {phase: 2, currentPlayer: slot, currentCharacter: "4_1", buildDistricts: 1,
        roundNumber: 4, king: slot, turnId: 23, tookResource: false, incomeAction: true, tax: 3,
        characterFace: ["5_1", "8_1"]});
    const player = state.players[slot];
    Object.assign(player, {hand: cards(["old_chest", "dragon_gate", "fortress"]), action: null, character: ["4_1"]});
    room.playerCharacter[slot] = ["4_1"];
    room.playerDistricts[slot] = cards(["castle"]);
    room.playerGold[slot] = 0;
    room.playerHand[slot] = player.hand.length;
    const bot = adaptiveFactories[2](api);
    for (const [event, args, gold] of [["take-income", [23], 1], ["build", [0], 0], ["take-resources", ["coins"], 2]]) {
        const {gameSetup, ...board} = room;
        const move = bot.decide({room: board, player, setup, slot});
        assert.deepEqual([move.event, move.args], [event, args]);
        game.userEvent(room.playerSlots[slot], move.event, move.args);
        assert.equal(room.tax, 3);
        assert.equal(room.playerGold[slot], gold);
        assert.equal(room.tookResource, event === "take-resources");
    }
    assert.equal(room.playerDistricts[slot].at(-1).type, "old_chest");
});

test("the draft budgets tax-free income without crediting the new color twice", () => {
    const view = position({role: "5_1", gold: 1, city: ["temple"],
        hand: ["church", "dragon_gate", "fortress"], rivals: [[], [], [], []]});
    view.setup.characters.push("9_3");
    Object.assign(view.room, {phase: 1, currentCharacter: "0", roundNumber: 4, tookResource: false,
        playerCharacter: [[], [], [], [], []], characterInGame: view.setup.characters});
    Object.assign(view.player, {action: "choose", character: [], choose: ["5_1", "8_1", "9_3"]});
    const bishop = () => adaptiveFactories[2](api).decide(view).ranking.find(r => r.role === "5_1");
    const choice = bishop();
    assert.deepEqual(choice.builds, ["church"]);
    assert.equal(choice.resource, "coins");
    assert.equal(choice.taxes, 0);
    assert.equal(choice.extraIncome, 0);
    view.room.playerGold[0] = 2;
    const cash = bishop();
    assert.equal(cash.taxes, 0);
    assert.equal(cash.extraIncome, 1);
});

test("King can spend cash before both payouts but still funds a stronger district when worthwhile", () => {
    const view = position({role: "4_1", gold: 1, city: ["castle"],
        hand: ["old_chest", "dragon_gate", "fortress"]});
    view.setup.characters.push("9_3");
    Object.assign(view.room, {roundNumber: 4, tookResource: false, incomeAction: true, districtDeckCount: 0});
    const bot = adaptiveFactories[2](api);
    const cash = bot.decide(view);
    assert.equal(cash.event, "build");
    assert.deepEqual(cash.builds, ["old_chest"]);
    assert.equal(cash.taxes, 0);
    view.player.hand[2] = cards(["manor"])[0];
    const funded = bot.decide(view);
    assert.equal(funded.event, "take-resources");
    assert.deepEqual(funded.args, ["coins"]);
});

test("the first district adds half a point to the whole plan, never to the game score", () => {
    for (const city of [[], ["catacombs"], ["stone_bridge"]]) {
        const view = position({role: "7_1", hand: ["castle", "manor"], gold: 10, city});
        view.room.buildDistricts = 3;
        const ctx = context(api, view);
        const build = plan({...ctx, weights: defaultWeights});
        const base = plan({...ctx, weights: {...defaultWeights, firstDistrict: 0}});
        assert.equal(build.builds.length, 2);
        assert.ok(Math.abs(build.priority - base.priority - (city.length ? 0 : 0.5)) < 1e-9);
        assert.deepEqual(build.score, base.score);
    }
});

test("take guaranteed gold after spending down, and avoid an extra tax on multi-builds", () => {
    const view = position({hand: ["manor"], gold: 3});
    view.setup.characters.push("9_3");
    Object.assign(view.room, {districtDeckCount: 0, tookResource: false});
    assert.equal(decide(view).event, "build");
    Object.assign(view.room, {currentCharacter: "7_1", buildDistricts: 3, tookResource: true});
    view.player.hand = cards(["tavern", "manor"]);
    view.room.playerGold[0] = 5;
    const result = decide(view);
    assert.equal(result.taxes, 1);
    assert.equal(result.builds.length, 2);
});

test("Magician funds the last building first, Forge respects availability and actions used", () => {
    const view = position({hand: ["church"], gold: 0, action: "magician-action", role: "3_1"});
    view.room.tookResource = false;
    assert.deepEqual(decide(view).args, ["coins"]);
    const forge = position({hand: [], city: ["forgery"]});
    assert.equal(decide(forge).event, "forgery-action");
    forge.room.playerDistricts[0][0].actionsUsed = {forgery: forge.room.turnId};
    assert.equal(decide(forge).event, "end-turn");
});

test("dominant colors include all ties, excluding special and colorless districts", () => {
    assert.deepEqual(colorProfile(api, cards(["temple", "market", "museum", "map_room", "stone_bridge"])).dominant, [5, 6]);
    assert.deepEqual(colorProfile(api, cards(["stone_bridge", "keep"])).dominant, []);
});

test("competition needs just one of the last two picks, including an equal non-dominant count", () => {
    const city = ["market", "tavern"];
    const rivals = [["market"], ["temple"], ["prison"]];
    assert.deepEqual(read({city, rivals, king: 1}).competitive, []);
    rivals[1] = ["market"];
    assert.deepEqual(read({city, rivals, king: 1}).competitive, [6]);
    rivals[1] = ["market", "docks", "temple", "church", "monastery"];
    assert.deepEqual(read({city, rivals, king: 1}).competitive, [6]);
    assert.deepEqual(read({city, rivals, king: 0}).competitive, []);
});

test("an uncontested focus, contested focus and a rainbow in hand lead to different plans", () => {
    const options = {city: ["temple"], hand: ["church", "market"], king: 3};
    assert.deepEqual(decide(position(options)).builds, ["church"]);
    const rival = position({...options, rivals: [[], [], ["church"]]});
    assert.deepEqual(decide(rival).builds, ["market"]);
    const rainbow = position({...options, hand: [...options.hand, "castle", "fortress", "keep"]});
    assert.deepEqual(decide(rainbow).builds, ["market"]);
});

test("learning that a color is absent from the deck reduces the value of a random card", () => {
    const view = position();
    const before = evaluate(api, view);
    view.setup.districts.unique = {};
    assert.ok(evaluate(api, view).randomCard < before.randomCard);
});

test("high income conditions use blue buildings and actual player count", () => {
    for (const id of ["6_2", "7_2", "9_4"]) assert.ok(isHighIncome(id, 0, 4));
    for (const [role, blue, players, expected] of [
        ["5_2", 1, 5, false], ["5_2", 2, 5, true], ["9_3", 0, 5, false], ["9_3", 0, 6, true],
        ["9_2", 0, 4, false], ["9_2", 0, 5, true], ["9_2", 0, 6, false], ["6_1", 3, 6, false]
    ]) assert.equal(isHighIncome(role, blue, players), expected);
});

test("a random card is 1.2, Observatory adds 0.2, Scholar always gets 2", () => {
    const ordinary = read({});
    const observatory = read({city: ["observatory"]});
    assert.equal(ordinary.randomCard, 1.2);
    assert.equal(observatory.resourceCard, 1.4);
    assert.equal(observatory.randomCard, 1.2);
    assert.equal(read({city: ["market", "church", "castle", "barracks", "map_room"]}).scholarCard, 2);
});

test("an early resource choice changes with known discards at equal gold and hand size", () => {
    const view = position({city: ["market"], hand: ["castle"], gold: 2});
    Object.assign(view.room, {tookResource: false, districtDeckCount: 2, districtDiscardCount: 2});
    view.startingCounts = {market: 3, castle: 1, temple: 2};
    view.knownDiscard = ["temple", "temple"];
    const blocked = evaluate(api, view);
    const miss = decide(view);
    assert.equal(blocked.randomEstimate.chance, 0);
    assert.equal(miss.estimate.chance, 0);
    assert.equal(miss.estimate.seen, 2);
    view.knownDiscard = ["market", "market"];
    const useful = evaluate(api, view);
    const hit = decide(view);
    assert.equal(useful.randomEstimate.chance, 1);
    assert.equal(hit.estimate.chance, 1);
    assert.ok(useful.randomEstimate.value > blocked.randomEstimate.value);
    assert.ok(hit.draw > miss.draw);
    assert.equal(useful.handCard, blocked.handCard);
});

test("a legal last district is distinct from a winning one and the price uses the real resource width", () => {
    const view = position({city: ["market", "observatory"], hand: [], gold: 1, limit: 3});
    Object.assign(view.room, {tookResource: false, districtDeckCount: 4, playerScore: [6, 50, 0, 0]});
    view.startingCounts = {market: 1, observatory: 1, temple: 1, palace: 3};
    const move = decide(view);
    assert.equal(move.finishOdds.finishChance, 0.75);
    assert.equal(move.estimate.chance, 0.75);
    assert.equal(move.estimate.seen, 3);
    assert.ok(!move.finish);
});

test("reduce draw value with enough cards at 5/7, or when a rival sets up their city", () => {
    const city = ["manor", "church", "market", "prison", "temple"];
    const hand = ["docks", "castle", "tavern"];
    assert.ok(read({city, hand}).randomCard < 0.5);
    assert.ok(read({city, hand}).incomeWeight < 1);
    const ready = [...city, "market"];
    const threat = read({rivals: [ready, [], []]});
    assert.ok(threat.rivals[0].ready);
    assert.ok(threat.randomCard < read({}).randomCard);
    assert.ok(read({city: ["monument", "catacombs"], limit: 3}).me.ready);
});

test("unusable duplicates, Quarry, Wizard and Map Room change marginal utility", () => {
    const hand = ["market", "church"];
    const duplicate = read({city: ["market"], hand});
    assert.ok(duplicate.randomCard < 1);
    assert.ok(read({city: ["market", "quarry"], hand}).randomCard > duplicate.randomCard);
    assert.ok(read({city: ["market"], hand, role: "3_2"}).randomCard > duplicate.randomCard);
    assert.ok(read({city: ["map_room"], hand}).randomCard > read({hand}).randomCard);
    assert.equal(decide(position({city: ["market"], hand: ["market"]})).event, "end-turn");
    assert.equal(decide(position({city: ["market", "quarry"], hand: ["market"]})).event, "build");
});

test("more than four behind triggers delay, a winning finish still takes precedence", () => {
    const view = position({gold: 2});
    view.room.playerGold[1] = 6;
    assert.equal(evaluate(api, view).delay, false);
    view.room.playerGold[1]++;
    assert.equal(evaluate(api, view).delay, true);
    const ready = position({city: ["market", "temple"], limit: 3, hand: ["church"]});
    ready.room.playerGold[1] = 20;
    assert.equal(decide(ready).event, "build");
    ready.room.playerScore[1] = 30;
    assert.equal(decide(ready).event, "end-turn");
    ready.room.ender = 1;
    assert.equal(decide(ready).event, "build");
});

test("resource decision funds a completion or looks for a buildable card", () => {
    const view = position({gold: 3, city: ["market"], limit: 2, hand: ["palace"]});
    view.room.tookResource = false;
    assert.deepEqual(decide(view).args, ["coins"]);
    view.player.hand = cards(["market"]);
    assert.deepEqual(decide(view).args, ["card"]);
    view.room.districtDeckCount = 0;
    assert.deepEqual(decide(view).args, ["coins"]);
});

test("Warlord uses the last coin on Watchtower while military income is still available", () => {
    const view = position({role: "8_1", city: ["church"], hand: ["secret_vault", "town_hall",
        "divination_tower", "watchtower", "tavern"], gold: 1, king: 1,
        rivals: [["monument", "manor"], ["barracks", "trading_post"], ["harbor", "manor"],
            ["den_of_thieves"], [], ["stable", "barracks"], ["observatory"]]});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    Object.assign(view.room, {incomeAction: true, tax: 2, playerGold: [1, 0, 0, 1, 0, 2, 0, 0]});
    const move = decide(view);
    assert.deepEqual(move.builds, ["watchtower"]);
    assert.equal(move.taxes, 0);
    assert.equal(move.extraIncome, 1);
    view.room.incomeAction = false;
    assert.equal(decide(view).extraIncome, 0);
});

test("a one-coin district favors Temple or Watchtower unless Tavern pays income immediately", () => {
    for (const other of ["temple", "watchtower"]) {
        const view = position({role: "6_1", hand: ["tavern", other], gold: 1});
        assert.deepEqual(decide(view).builds, [other]);
        view.room.incomeAction = true;
        assert.deepEqual(decide(view).builds, ["tavern"]);
        view.player.hand.reverse();
        assert.deepEqual(decide(view).builds, ["tavern"]);
    }
});

test("Architect protects a fourth district with Old Chest against a pending Warlord", () => {
    const view = position({role: "7_1", hand: ["gold_mine", "watchtower", "park", "old_chest"],
        city: ["monument", "manor"], gold: 2, king: 1,
        rivals: [["barracks", "trading_post"], ["harbor", "manor"], ["den_of_thieves", "watchtower"],
            ["mirror_hall"], ["stable", "barracks"], ["observatory", "flea_market"], ["church", "tavern"]]});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    Object.assign(view.room, {buildDistricts: 3, roundNumber: 3, assassined: "6_1", tax: 1,
        playerGold: [2, 0, 1, 0, 2, 0, 0, 3], playerHand: [4, 2, 2, 3, 3, 2, 3, 1]});
    assert.deepEqual(decide(view).builds, ["old_chest"]);
    view.room.assassined = "8_1";
    assert.deepEqual(decide(view).builds, ["watchtower"]);
    view.room.assassined = null;
    view.room.characterFace = ["8_1"];
    assert.deepEqual(decide(view).builds, ["watchtower"]);
});

test("Bishop builds Church first for income and collects early only when needed", () => {
    const view = position({city: ["temple"], hand: ["church"]});
    view.room.incomeAction = true;
    assert.equal(decide(view).event, "build");
    view.room.playerGold[0] = 1;
    assert.equal(decide(view).event, "take-income");
    assert.deepEqual(decide(view).args, [view.room.turnId]);
});

test("Architect can choose two cheap builds over a single expensive one to finish", () => {
    const view = position({role: "7_1", hand: ["manor", "church", "tavern"], gold: 3, limit: 2});
    view.room.buildDistricts = 3;
    assert.deepEqual(decide(view).builds.sort(), ["church", "tavern"]);
});

test("a fourth ordinary color earns the configured rainbow bonus, keeping printed costs", () => {
    const view = position({city: ["castle", "market", "temple", "keep"], hand: ["watchtower", "palace"], gold: 5});
    view.setup.rules.bonuses.allColors = 8;
    const result = decide(view);
    assert.deepEqual(result.args, [0]);
    assert.equal(result.score, view.room.playerScore[0] + 9);
});

test("in the final round compare doing nothing with spending Treasury gold and a Map Room card", () => {
    const view = position({
        city: ["imperial_treasury", "map_room", "palace", "castle", "town_hall"],
        hand: ["church"], gold: 2, rivals: [["castle", "palace", "cathedral", "town_hall", "fortress", "temple", "tavern"]]
    });
    view.room.ender = 1;
    view.room.playerScore[1] = 26;
    view.room.playerGold[1] = 0;
    assert.equal(view.room.playerScore[0], 27);
    assert.equal(decide(view).event, "end-turn");
});

test("Den of Thieves may use cards even when all six coins are available", () => {
    const view = position({city: ["imperial_treasury", "palace", "castle", "cathedral", "town_hall"],
        hand: ["den_of_thieves", "castle", "castle", "palace", "manor"], gold: 6});
    view.room.ender = 1;
    view.room.playerScore[1] = 33;
    const result = decide(view);
    assert.equal(result.event, "build-den-of-thieves");
    assert.equal(result.score, 34);
    assert.deepEqual(result.args, [[1, 2, 3, 4], 0]);
});

test("draft explains roles and attacks skip own roles and open discards, without mutating input", () => {
    const view = position({role: "1_1", action: "choose"});
    view.room.phase = 1;
    view.room.characterFace = ["7_1", "8_1"];
    view.player.choose = ["1_1", "4_1", "5_1"];
    view.player.character = [];
    const bot = createBot(api);
    const original = structuredClone(view);
    const decision = bot.decide(view);
    assert.deepEqual(view, original);
    assert.equal(decision.revision, 22);
    assert.equal(decision.ranking.find(x => x.role === "1_1").risk, 0);
    view.room.phase = 2;
    view.player.action = "assassin-action";
    view.player.character = ["1_1", "2_1"];
    const result = bot.decide(view);
    assert.equal(result.event, "kill-character");
    assert.ok(result.weights.every(x => !["1_1", "2_1", "7_1", "8_1"].includes(x.role)));
    view.room.currentPlayer = 1;
    assert.equal(bot.decide(view), null);
});

test("first chooser rules out a hidden discard without seeing the server role map", () => {
    const view = position({role: "1_1", action: "choose"});
    const bot = createBot(api);
    view.room.phase = 1;
    view.room.playerCharacter = [[], [], [], []];
    view.room.characterFace = ["2_1", "5_1"];
    view.player.character = [];
    view.player.choose = ["1_1", "3_1", "4_1", "6_1", "8_1"];
    bot.decide(view);
    view.player.choose.length = 0;
    view.room.phase = 2;
    view.player.character = ["1_1"];
    view.player.action = "assassin-action";
    assert.deepEqual(bot.decide(view).weights.map(w => w.role).sort(), ["3_1", "4_1", "6_1", "8_1"]);
});

function fullDraft(king, choose) {
    const view = position({king, rivals: Array.from({length: 7}, () => [])});
    view.setup = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    Object.assign(view.room, {phase: 1, currentCharacter: "0", characterInGame: view.setup.characters,
        playerCharacter: Array.from({length: 8}, (_, slot) => king && slot >= king ? [0] : [])});
    Object.assign(view.player, {action: "choose", character: [], choose});
    return view;
}

test("only the last chooser knows that the other offered role cannot threaten their turn", () => {
    const option = (king, pair) => decide(fullDraft(king, pair)).ranking.find(r => r.role === pair[1]);
    const thief = ["1_1", "2_1"];
    assert.equal(option(1, thief).safe, true);
    assert.equal(option(1, thief).catchRisk, 0);
    assert.equal(option(2, thief).safe, false);
    assert.ok(option(2, thief).catchRisk > 0);
    const architect = ["3_1", "7_1"];
    const last = option(1, architect);
    const prior = option(2, architect);
    assert.ok(prior.threats.some(t => t.attacker === "3_1"));
    assert.ok(!last.threats.some(t => t.attacker === "3_1"));
    assert.ok(last.handCard > prior.handCard);
});

test("the missing role can only return to the last seat of the original draft", () => {
    const view = fullDraft(0, ["1_1", "2_1", "3_1", "4_1", "5_1", "6_1", "7_1", "8_1"]);
    const bot = createBot(api);
    bot.decide(view);
    Object.assign(view.room, {phase: 2, currentCharacter: "1_1", king: 3,
        playerCharacter: [["1_1"], [0], [0], [0], [0], [0], [0], [0]]});
    Object.assign(view.player, {action: "assassin-action", choose: null, character: ["1_1"]});
    const collector = () => bot.decide(view).weights.find(w => w.role === "9_3");
    assert.equal(collector().likelySlot, 7);
    view.room.playerCharacter[7] = ["2_1"];
    assert.equal(collector(), undefined);
});

function secondDraft(options, choose, face, prior = 0) {
    const view = position({rivals: [[], [], [], []], ...options});
    view.setup = botPreset(["--second-line", "--no-repeat-discard", "--triple-arsenal-chest"]);
    Object.assign(view.room, {phase: 1, currentCharacter: "0", roundNumber: 1, tookResource: false,
        characterInGame: view.setup.characters, characterFace: face, buildDistricts: -1});
    const size = Object.keys(view.room.playerCharacter).length;
    view.room.playerCharacter = Array.from({length: size}, (_, i) =>
        (i - view.room.king + size) % size < prior ? [0] : []);
    Object.assign(view.player, {action: "choose", character: [], choose});
    return view;
}

function liveLineup(view) {
    view.setup = botPreset(["--setup", fileURLToPath(new URL("../bot/setup-second-line.json", import.meta.url))]);
    view.room.characterInGame = view.setup.characters;
    return view;
}

const openingHand = ["dragon_gate", "trading_post", "docks", "church"];

function openingPick(hand, choose, prior) {
    const view = liveLineup(secondDraft({king: 3, hand, rivals: [[], [], [], [], []]}, choose, ["7_2"], prior));
    view.slot = view.room.currentPlayer = 3 + prior;
    Object.assign(view.room, {playerHand: Array(6).fill(4), districtDeckCount: 57, turnId: 0});
    return view;
}

test("first pick values denying the opening build and passing Witch exposes the Alchemist's refund", () => {
    const bot = adaptiveFactories[2](api);
    const crown = openingPick(["town_hall", "forgery", "barracks", "barracks"],
        ["1_2", "2_2", "3_2", "4_2", "5_2", "6_2", "8_2"], 0);
    const witch = bot.decide(crown).ranking[0];
    assert.equal(witch.role, "1_2");
    assert.deepEqual(witch.possession.turn.builds, ["barracks"]);
    const view = openingPick(openingHand, ["1_2", "3_2", "5_2", "6_2", "8_2"], 2);
    const before = structuredClone(view);
    const ranking = bot.decide(view).ranking;
    assert.deepEqual(view, before);
    const alchemist = ranking.find(r => r.role === "6_2");
    const diplomat = ranking.find(r => r.role === "8_2");
    const abbot = ranking.find(r => r.role === "5_2");
    assert.equal(ranking[0].role, "1_2");
    assert.equal(ranking[1], abbot);
    assert.deepEqual(abbot.builds, ["church"]);
    assert.equal(alchemist.ability, 2);
    assert.ok(alchemist.witchPass.risk > abbot.witchPass.risk);
    assert.ok(alchemist.witchPass.risk > diplomat.witchPass.risk);
    assert.ok(diplomat.score > alchemist.score);
    assert.deepEqual(alchemist.witchPass.holders.map(h => h.slot), [0, 1, 2]);
    view.room.buildingBan = true;
    const banned = bot.decide(view).ranking;
    assert.equal(banned.find(r => r.role === "6_2").witchPass.risk, banned.find(r => r.role === "5_2").witchPass.risk);
    assert.equal(banned.find(r => r.role === "8_2").exchangeForecast, undefined);
});

test("opening control rewards taking the Witch before another seat without inflating hit probabilities", () => {
    for (const [slot, hand, roles, handoff] of [
        [2, ["great_wall", "manor", "market", "cathedral"], ["1_2", "4_2", "5_2", "7_2", "8_2", "9_2"], 0.8],
        [3, ["church", "palace", "barracks", "architects_workshop"], ["1_2", "5_2", "7_2", "8_2", "9_2"], 0.75]
    ]) {
        const view = liveLineup(secondDraft({king: 2, hand}, roles, ["2_2", "6_2"], slot - 2));
        view.setup.districts.unique.masons_guild = 1;
        view.slot = view.room.currentPlayer = slot;
        Object.assign(view.room, {playerHand: Array(5).fill(4), districtDeckCount: 62, turnId: 0});
        const old = createBot(api, {...adaptive[2].weights, openingWitchControl: 0}).decide(view).ranking;
        const neutral = old.find(r => r.role === "1_2");
        assert.equal(neutral.control, 0);
        const bot = adaptiveFactories[2](api);
        const [first] = bot.decide(view).ranking;
        assert.equal(first.role, "1_2");
        assert.deepEqual(first.possession, neutral.possession);
        assert.ok(first.control > 0);
        assert.equal(first.control, handoff * first.possession.chance * Math.min(4, first.possession.turn.value));
        assert.ok(Math.abs(first.score - neutral.score - first.control) < 1e-10);
        view.room.roundNumber++;
        assert.equal(bot.decide(view).ranking.find(r => r.role === "1_2").control, 0);
    }
});

test("possessed Wizard views the previous unplayed seat instead of doubling down on the victim", () => {
    const view = liveLineup(position({role: "3_2", action: "wizard-player-action", gold: 4,
        hand: ["observatory", "market", "market", "trading_post"], rivals: [[], [], [], []]}));
    view.player.character = ["1_2"];
    Object.assign(view.room, {roundNumber: 1, turnId: 2, witched: "3_2", witchedstate: 1,
        playerGold: [4, 2, 2, 4, 2], playerHand: [4, 4, 4, 4, 4],
        playerCharacter: [["1_2"], [0], [0], ["3_2"], [0]]});
    const bot = adaptiveFactories[2](api);
    const play = playBotTurn(view, {bot, hands: {4: ["castle", "manor", "monastery", "temple"]}});
    const seen = bot.decide({...view, knownHands: {4: ["castle", "manor", "monastery", "temple"]}});
    assert.equal(seen.targets.find(t => t.slot === 4).information, 0);
    const move = play("wizard-choose-player");
    assert.deepEqual(move.args, [4]);
    const victim = move.targets.find(t => t.slot === 3);
    assert.equal(victim.disruption, 0);
    assert.ok(move.targets[0].disruption > 0 && move.targets[0].information > victim.information);
    play("wizard-choose-card");
    assert.equal(view.room.playerHand[4], 3);
    assert.equal(view.room.playerHand[3], 4);
});

test("planning uses an affordable remembered district of the preceding seat even with the crown", () => {
    const view = liveLineup(position({role: "9_2", gold: 3, hand: ["monastery", "barracks"], rivals: [[], [], [], []]}));
    const bot = adaptiveFactories[2](api);
    const choose = knownHands => bot.decide({...view, knownHands}).builds[0];
    assert.equal(choose({4: ["church"]}), "barracks");
    assert.equal(choose({4: ["prison"]}), "monastery");
    assert.equal(choose({4: ["papal_residence"]}), choose({}));
    assert.equal(choose({1: ["prison"]}), choose({}));
    view.room.king = 4;
    view.room.playerDistricts[0] = cards(["church"]);
    view.knownHands = {4: ["monastery"]};
    assert.deepEqual(evaluate(api, view).competitive, [5]);
    assert.deepEqual(view.room.playerDistricts[4], []);
});

test("Wizard values disrupting an unplayed opponent only when the strong build has no replacement", () => {
    const view = liveLineup(position({role: "3_2", action: "wizard-card-action", hand: [], gold: 0,
        rivals: [[], [], [], []]}));
    Object.assign(view.room, {phase: 3, targetSlot: 4, roundNumber: 1});
    view.player.choose = cards(["poor_house", "market"]);
    const move = decide(view);
    assert.deepEqual(move.args, [0]);
    assert.ok(move.denial > 0);
    view.player.choose = cards(["castle", "harbor"]);
    assert.equal(decide(view).denial, 0);
    view.player.choose = cards(["poor_house", "market"]);
    view.room.playerCharacter[4] = ["2_2"];
    assert.equal(decide(view).denial, 0);
});

test("a missing Witch favors Abbot while Diplomat estimates a possible trade without assuming a target", () => {
    const view = openingPick(openingHand, ["3_2", "4_2", "5_2", "6_2", "8_2"], 2);
    const bot = adaptiveFactories[2](api);
    const pick = bot.decide(view).ranking;
    assert.equal(pick[0].role, "5_2");
    assert.equal(pick[0].ability, 1);
    const diplomat = pick.find(r => r.role === "8_2");
    assert.equal(diplomat.exchange, undefined);
    assert.equal(diplomat.exchangeForecast.give, "trading_post");
    assert.ok(diplomat.exchangeForecast.chance > 0 && diplomat.exchangeForecast.chance < 1);
    assert.ok(diplomat.ability > 0);
    view.room.playerHand = [0, 0, 0, 0, 0, 4];
    assert.equal(bot.decide(view).ranking.find(r => r.role === "8_2").exchangeForecast, undefined);
});

function openingTurn(role, action, target = []) {
    const view = liveLineup(position({role, action, hand: openingHand, king: 3, rivals: [[], [], target, [], []]}));
    view.slot = 5;
    Object.assign(view.room, {currentPlayer: 5, characterInGame: view.setup.characters, roundNumber: 1,
        tookResource: false, incomeAction: true, characterFace: ["7_2"], districtDeckCount: 57,
        playerHand: [4, 4, 4, 4 - target.length, 4, 4], playerCharacter: [[0], [0], [0], ["2_2"], ["4_2"], [role]]});
    return view;
}

test("a tied Abbot can pay for Church, take alms, then collect the resource and blue income", () => {
    const view = openingTurn("5_2", "abbat-action");
    const act = playBotTurn(view);
    assert.deepEqual(act("build").args, [3]);
    assert.equal(view.room.playerGold[5], 0);
    const [donor] = act("abbat-steal").args;
    assert.equal(view.room.playerGold[donor], 1);
    assert.equal(view.room.playerGold[5], 1);
    const [resource] = act("take-resources").args;
    if (resource === "card") act("take-card");
    assert.equal(view.player.hand.length, resource === "card" ? 4 : 3);
    act("mixed-income");
    assert.equal(view.room.playerGold[5], resource === "card" ? 2 : 4);
});

test("opening Diplomat builds Trading Post to buy Barracks but keeps Church with no legal target", () => {
    const view = openingTurn("8_2", "diplomat-action", ["barracks"]);
    const act = playBotTurn(view);
    assert.deepEqual(act("take-resources").args, ["coins"]);
    assert.deepEqual(act("build").args, [1]);
    assert.deepEqual(act("exchange-districts").args, [0, 3, 0]);
    assert.equal(view.room.playerDistricts[5][0].type, "barracks");
    assert.equal(view.room.playerDistricts[3][0].type, "trading_post");
    assert.equal(view.room.playerGold[5], 1);
    assert.equal(view.room.playerGold[3], 3);
    act("take-income");
    assert.equal(view.room.playerGold[5], 2);
    for (const target of [[], ["keep"]]) {
        const fallback = openingTurn("8_2", "diplomat-action", target);
        const play = playBotTurn(fallback);
        play("take-resources");
        assert.deepEqual(play("build").args, [3]);
        assert.equal(fallback.room.playerDistricts[5][0].type, "church");
    }
});

test("round one Queen has one possible Emperor neighbor among three earlier picks and a hidden discard", () => {
    const view = liveLineup(secondDraft({king: 1, hand: ["barracks", "monastery", "stone_bridge", "poor_house"]},
        ["7_2", "8_2", "9_2"], ["6_2", "3_2"], 3));
    view.slot = view.room.currentPlayer = 4;
    view.room.playerHand = [4, 4, 4, 4, 4];
    const queen = adaptiveFactories[2](api).decide(view).ranking.find(r => r.role === "9_2");
    assert.equal(queen.forecast.emperor.nextSlot, 0);
    assert.equal(queen.forecast.emperor.nextChance, 0);
    // The last seat cannot hold a missing rank. Only the earlier
    // neighbor can, and a non-uniform pick differs from a random deal
    const adjacent = queen.scenario.holders["4_2"][3];
    assert.ok(adjacent > 0 && adjacent < 1);
    assert.equal(queen.scenario.holders["4_2"][0], undefined);
    assert.ok(Math.abs(queen.forecast.emperor.neighborChance - adjacent) < 1e-10);
    assert.ok(Math.abs(queen.ability - 3 * adjacent) < 1e-10);
});

test("the next seat can pick Emperor but may not give the crown to its current owner", () => {
    const view = liveLineup(secondDraft({king: 0}, ["2_2", "3_2", "4_2", "5_2", "6_2", "9_2"], ["7_2", "8_2"]));
    const option = role => decide(view).ranking.find(r => r.role === role).forecast;
    const first = option("3_2").emperor;
    assert.ok(first.nextChance > 0);
    assert.equal(first.receive, 0);
    assert.equal(option("4_2").emperor.nextChance, 0);
    assert.equal(option("5_2").abbot.loss, 0);
    view.room.king = 4;
    view.room.playerCharacter[4] = [0];
    view.player.choose.shift();
    const forecast = option("3_2").emperor;
    assert.ok(forecast.nextChance > 0 && forecast.receive > 0 && forecast.receive < 1);
    assert.ok(forecast.fromNext > 0 && forecast.fromNext <= forecast.nextChance);
    assert.ok(Math.abs(forecast.receive - forecast.card - forecast.coin) < 1e-9);
    view.player.choose = ["3_2", "4_2"];
    view.room.king = 1;
    view.room.playerCharacter = [[], [0], [0], [0], [0]];
    assert.equal(option("3_2").emperor.receive, 0);
});

test("only the last player at a full table can receive the missing Emperor from the hidden discard", () => {
    const roles = ["1_2", "2_2", "3_2", "5_2", "6_2", "7_2", "8_2", "9_2"];
    const first = liveLineup(fullDraft(0, roles));
    const ranking = decide(first).ranking;
    const crown = ranking.find(r => r.role === "9_2").forecast.emperor;
    assert.equal(crown.nextChance, 0);
    assert.ok(crown.neighborChance > 0);
    const penultimate = liveLineup(fullDraft(2, ["3_2", "9_2"]));
    const beforeLast = decide(penultimate).ranking.find(r => r.role === "9_2");
    assert.ok(beforeLast.forecast.emperor.nextChance > 0);
});

test("Abbot exposure compares end balances, accounts for ties and never spends a forecast", () => {
    const view = position({role: "4_1", gold: 2, hand: ["palace"], rivals: [[], [], [], []]});
    view.setup.characters[4] = "5_2";
    Object.assign(view.room, {tookResource: false, characterFace: ["7_1", "8_1", "6_1"],
        playerCharacter: [["4_1"], [0], ["2_1"], ["1_1"], ["3_1"]], playerGold: [2, 1, 3, 0, 0]});
    const bot = createBot(api);
    const move = bot.decide(view);
    assert.equal(move.forecasts.coins.abbot.loss, 1);
    assert.equal(move.forecasts.card.abbot.loss, 0);
    assert.deepEqual(move.args, ["card"]);
    view.room.playerGold[2] = 4;
    assert.equal(bot.decide(view).forecasts.coins.abbot.loss, 0.5);
    view.room.playerGold[1] = 4;
    const tied = bot.decide(view).forecasts.coins.abbot;
    assert.equal(tied.richest, 1);
    assert.equal(tied.loss, 0);
    view.room.playerGold[1] = 0;
    view.room.assassined = "5_2";
    const safe = bot.decide(view);
    assert.deepEqual(safe.args, ["coins"]);
    assert.equal(safe.forecasts?.coins.abbot.loss ?? 0, 0);
    assert.equal(view.room.playerGold[0], 2);
});

test("before rank five the build spends exposed gold, a later draft pick risks its starting balance", () => {
    const view = liveLineup(secondDraft({king: 4, gold: 6, hand: ["palace"]},
        ["2_2", "4_2", "5_2", "7_2", "9_2"], ["3_2", "6_2"], 1));
    Object.assign(view.room, {roundNumber: 4, playerGold: [6, 0, 1, 0, 1]});
    const options = decide(view).ranking;
    const early = options.find(r => r.role === "2_2").forecast.abbot;
    const late = options.find(r => r.role === "9_2").forecast.abbot;
    assert.equal(early.gold, 1);
    assert.equal(late.gold, 6);
    assert.ok(early.loss < late.loss && late.loss > 0 && late.loss < 1);
});

test("a late pick checks whether losing one coin to the Abbot breaks a specific build", () => {
    const view = liveLineup(secondDraft({hand: ["sloboda"], gold: 4},
        ["1_2", "3_2", "5_2", "6_2", "7_2", "9_2"], ["2_2", "8_2"]));
    const option = () => adaptiveFactories[2](api).decide(view).ranking.find(p => p.role === "6_2");
    const rich = option();
    assert.deepEqual(rich.builds, ["sloboda"]);
    assert.ok(rich.forecast.abbot.loss > 0);
    assert.equal(rich.forecast.emperor.receive, 0);
    assert.deepEqual(rich.fallback.builds, []);
    assert.ok(rich.fallback.loss > 0);
    view.player.choose[2] = "4_2";
    assert.equal(option().fallback, undefined);
});

test("Navigator inspects the four real cards before choosing whether to fund them or look again", () => {
    for (const [deck, resource] of [
        [["library", "quarry", "poor_house", "artisans_court"], "coins"],
        [["market", "market", "docks", "church"], "card"]
    ]) {
        const view = liveLineup(position({role: "7_2", action: "navigator-action", gold: 0,
            city: ["factory", "docks"], hand: ["church", "trading_post"], rivals: [[], [], [], []]}));
        Object.assign(view.room, {roundNumber: 3, playerCharacter: [["7_2"], ["1_2"], ["2_2"], ["3_2"], ["4_2"]],
            tookResource: false, buildDistricts: -1});
        const act = playBotTurn(view, {deck: [...deck, "castle", "fortress"]});
        assert.deepEqual(act("navigator-resources").args, ["card"]);
        assert.equal(view.room.tookResource, false);
        assert.equal(view.player.hand.length, 6);
        const choice = act("take-resources");
        assert.deepEqual(choice.args, [resource]);
        assert.equal(choice.navigatorPlan.left, 5);
        if (resource === "card") act("take-card");
        assert.equal(view.room.playerGold[0], resource === "coins" ? 2 : 0);
        assert.equal(view.player.hand.length, resource === "coins" ? 6 : 7);
    }
});

test("round three Navigator values four cards over a larger blackmail target with an early Treasury", () => {
    const view = liveLineup(position({role: "7_2", action: "navigator-action", king: 3, hand: ["barracks"],
        city: ["manor", "castle", "seminary"], rivals: [["monastery", "church", "gold_mine"], ["palace"],
            ["imperial_treasury"], ["poor_house", "barracks"]]}));
    view.slot = view.room.currentPlayer = 3;
    Object.assign(view.room, {roundNumber: 3, characterFace: ["2_2", "6_2"], playerGold: [0, 0, 2, 5, 2],
        playerHand: [2, 2, 3, 1, 3], playerScore: [11, 11, 5, 10, 7], tookResource: false, buildDistricts: -1});
    const bot = adaptiveFactories[2](api);
    const move = bot.decide(view);
    assert.equal(move.event, "navigator-resources");
    assert.deepEqual(move.args, ["card"]);
    assert.ok(move.blackmailRisk > 0);
    view.setup.rules.preventRepeatedRandomDiscard = false;
    assert.ok(bot.decide(view).blackmailRisk < move.blackmailRisk);
    view.room.ender = 1;
    const final = bot.decide(view);
    assert.deepEqual(final.args, ["coins"]);
    assert.equal(final.blackmailRisk, 0);
    view.room.ender = null;
    view.player.action = null;
    view.player.hand = cards(["barracks", "castle", "monastery", "docks", "church"]);
    view.room.playerHand[3] = 5;
    assert.deepEqual(bot.decide(view).args, ["coins"]);
});

test("round five a rich first pick with no hand prices the four-coin fee and prefers Blackmailer", () => {
    const view = liveLineup(secondDraft({king: 3, city: ["manor", "castle", "seminary", "basilica"],
        rivals: [["monastery", "church", "gold_mine"], ["palace"], ["barracks", "barracks", "church"],
            ["poor_house", "imperial_treasury", "monastery"]], hand: []},
        ["2_2", "3_2", "4_2", "5_2", "8_2", "9_2"], ["1_2", "7_2"]));
    view.slot = view.room.currentPlayer = 3;
    Object.assign(view.room, {roundNumber: 5, playerGold: [0, 3, 2, 9, 3], playerHand: [1, 1, 4, 0, 2],
        playerScore: [16, 11, 5, 8, 15]});
    const bot = adaptiveFactories[2](api);
    const {ranking} = bot.decide(view);
    assert.equal(ranking[0].role, "2_2");
    const diplomat = ranking.find(r => r.role === "8_2");
    assert.equal(diplomat.threats.find(t => t.attacker === "2_2").fee, 4);
    Object.assign(view.room, {phase: 2, currentCharacter: "2_2", buildDistricts: 1,
        playerCharacter: [[0], [0], [0], ["2_2"], [0]]});
    Object.assign(view.player, {action: "blackmailer-action", character: ["2_2"], choose: null});
    assert.deepEqual(bot.decide(view).weights.slice(0, 2).map(t => t.likelySlot).sort(), [1, 4]);
});

test("round seven Blackmailer anticipates a rich empty-handed Alchemist drawing and building", () => {
    const view = liveLineup(secondDraft({king: 4, hand: ["judicial_chamber"],
        city: ["manor", "castle", "seminary", "basilica", "docks"],
        rivals: [["monastery", "church", "gold_mine", "harbor", "great_wall"],
            ["palace", "museum"], ["stone_bridge", "barracks", "church", "imperial_treasury"],
            ["poor_house", "citadel", "monastery", "barracks", "palace"]]},
        ["2_2", "5_2", "6_2", "7_2", "9_2"], ["8_2", "3_2"], 1));
    Object.assign(view.room, {roundNumber: 7, playerGold: [2, 7, 1, 2, 1], playerHand: [1, 0, 6, 1, 1],
        playerScore: [20, 21, 10, 17, 21]});
    const bot = adaptiveFactories[2](api);
    assert.equal(bot.decide(view).ranking[0].role, "2_2");
    const blue = structuredClone(view);
    blue.slot = blue.room.currentPlayer = 1;
    blue.room.playerCharacter[0] = [0];
    blue.player.hand = [];
    blue.player.choose.shift();
    const pick = adaptiveFactories[2](api).decide(blue).ranking[0];
    assert.equal(pick.role, "6_2");
    assert.equal(pick.resource, "card");
    Object.assign(view.room, {phase: 2, currentCharacter: "2_2", buildDistricts: 1,
        playerCharacter: [["2_2"], [0], [0], [0], [0]]});
    Object.assign(view.player, {action: "blackmailer-action", character: ["2_2"], choose: null});
    const attack = bot.decide(view);
    assert.equal(attack.args[0], "6_2");
    assert.equal(attack.weights[0].likelySlot, 1);
    view.room.districtDeckCount = 0;
    const empty = bot.decide(view).weights.find(w => w.role === "6_2");
    assert.ok(empty.score < attack.weights[0].score);
});

test("Witch estimates one protected turn, then chooses a real target without claiming a second resource", () => {
    const view = secondDraft({hand: ["sloboda", "arsenal", "secret_vault", "capitol"]},
        ["1_2", "3_2", "4_2", "7_2", "8_2", "9_2"], ["6_2", "2_2"]);
    view.room.playerHand = [4, 4, 4, 4, 4];
    const bot = adaptiveFactories[2](api);
    const original = structuredClone(view);
    const pick = bot.decide(view).ranking[0];
    assert.deepEqual(view, original);
    assert.equal(pick.role, "1_2");
    assert.equal(pick.risk, 0);
    assert.equal(pick.safeFinish, false);
    const owners = Object.values(pick.scenario.holders[pick.possession.role]);
    assert.ok(Math.abs(pick.possession.chance - owners.reduce((s, w) => s + w, 0)) < 1e-10);
    assert.ok(pick.possession.chance > 0 && pick.possession.chance < 1);
    assert.deepEqual(pick.possession.turn.builds, ["arsenal"]);
    Object.assign(view.room, {phase: 2, currentCharacter: "1_2", playerCharacter: [["1_2"], [0], [0], [0], [0]]});
    Object.assign(view.player, {action: "witch-action", character: ["1_2"], choose: null});
    assert.deepEqual(bot.decide(view).args, ["coins"]);
    view.room.tookResource = true;
    view.room.playerGold[0] += 2;
    const target = bot.decide(view);
    assert.equal(target.event, "bewitch-character");
    assert.equal(target.args[0], pick.possession.role);
    assert.equal(target.weights.filter(t => t.chance > 0).length, 5);
    assert.ok(Math.abs(target.weights.reduce((sum, t) => sum + t.chance, 0) - 4) < 1e-10);
    assert.ok(!target.weights.some(t => t.role === "5_2" && t.chance));
    assert.ok(!target.weights.some(t => t.turn?.builds.includes("sloboda")));
});

test("a trailing crown can pass the Witch to an outsider but must weigh possession when ready", () => {
    const view = secondDraft({gold: 0, hand: ["monastery", "laboratory", "palace"],
        rivals: [[], ["market", "barracks", "manor", "monastery", "laboratory"],
            ["temple", "market", "manor"], ["prison", "tavern"]]},
        ["1_2", "3_2", "4_2", "6_2", "7_2", "8_2"], ["2_2", "9_2"]);
    Object.assign(view.room, {playerGold: [0, 0, 3, 2, 2], playerHand: [3, 2, 2, 1, 2], playerScore: [0, 0, 17, 6, 3]});
    const rank = () => adaptiveFactories[2](api).decide(view).ranking;
    const pick = rank().find(p => p.role === "7_2");
    const {next, leader, before, after} = pick.witchPass.handoff;
    assert.deepEqual([next, leader], [1, 2]);
    assert.ok(after > before && pick.witchPass.risk < 0.5);
    view.room.playerGold[1] = 20;
    assert.ok(rank().every(r => !r.witchPass?.handoff));
    view.room.playerGold[1] = 0;
    view.room.playerDistricts[0] = cards(["market", "barracks", "manor", "monastery", "laboratory", "palace"]);
    view.room.playerScore[0] = 25;
    view.room.playerGold[0] = 2;
    view.room.playerHand[0] = 1;
    view.player.hand = cards(["tavern"]);
    const finish = rank();
    assert.equal(finish[0].role, "1_2");
    assert.equal(finish[0].possession.turn.wins, true);
    assert.equal(finish[0].safeFinish, false);
    const {risk, holders} = finish.find(r => r.role === "6_2").witchPass;
    assert.ok(risk > 0 && risk < 1);
    assert.ok(Math.abs(risk - holders.reduce((s, p) => s + p.share * p.chance, 0)) < 1e-10);
});

test("the last chooser can leave the Witch unused without risk", () => {
    const view = secondDraft({king: 1}, ["1_2", "6_2"], ["9_2", "3_2"], 4);
    const other = decide(view).ranking.find(r => r.role === "6_2");
    assert.equal(other.witchPass, undefined);
    assert.ok(!other.threats.some(t => t.attacker === "1_2"));
});

test("round five Alchemist is an attractive possession for an earlier Witch with a funded hand", () => {
    const view = secondDraft({king: 3, city: ["watchtower", "prison", "monastery", "arsenal"],
        rivals: [["monastery", "manor", "poor_house"], ["castle", "market", "factory"],
            ["papal_residence", "cathedral"], ["great_wall", "castle", "barracks"]],
        hand: ["docks", "watchtower"]}, ["3_2", "6_2", "9_2"], ["5_2", "8_2"], 3);
    view.slot = 1;
    Object.assign(view.room, {currentPlayer: 1, roundNumber: 5, playerGold: [6, 1, 2, 2, 0], playerHand: [1, 2, 7, 5, 5]});
    const rank = () => adaptiveFactories[2](api).decide(view).ranking;
    const choices = rank();
    const alchemist = choices.find(p => p.role === "6_2");
    assert.equal(choices[0].role, "3_2");
    const {holders, taken} = alchemist.priorWitch;
    assert.deepEqual(holders.map(h => h.slot), [0, 3, 4]);
    assert.ok(taken > 0 && taken < 1);
    assert.ok(Math.abs(taken - holders.reduce((s, p) => s + p.chance, 0)) < 1e-10);
    assert.equal(alchemist.priorWitch.holders.find(p => p.slot === 3).budget, 4);
    const chance = p => p.threats.find(t => t.attacker === "1_2")?.chance ?? 0;
    assert.ok(chance(alchemist) > chance(choices[0]));
    view.room.playerGold[3] = 0;
    assert.ok(chance(rank().find(p => p.role === "6_2")) < chance(alchemist));
    view.room.characterFace = ["1_2", "8_2"];
    assert.equal(rank()[0].role, "6_2");
    assert.equal(chance(rank()[0]), 0);
});

// Replay each decision independently. Earlier changes can alter the later
// hands, so each seat gets its own offer and the board it actually saw.
function fourthRoundPick(slot, hand, choose, role, action) {
    const view = liveLineup(secondDraft({king: 3, city: ["basilica", "barracks"], hand,
        rivals: [["poor_house", "harbor"], ["manor", "palace"], ["citadel", "town_hall", "barracks"],
            ["cathedral", "church", "framework"], ["docks"]]}, choose, ["7_2"], (slot + 3) % 6));
    view.slot = view.room.currentPlayer = slot;
    Object.assign(view.room, {roundNumber: 4, playerHand: [6, 4, 2, 0, 2, 3], playerGold: [5, 1, 5, 0, 3, 3],
        playerScore: [8, 8, 8, 14, 10, 3]});
    const bot = adaptiveFactories[2](api);
    // Remember only what the seat saw. Fix the recorded role even if a
    // changed building plan would also change its draft preference.
    assert.ok(bot.decide(view).ranking.some(pick => pick.role === role));
    Object.assign(view.room, {phase: 2, currentCharacter: role, buildDistricts: 1,
        playerCharacter: [[0], [0], [0], [0], [0], ["2_2"]]});
    view.room.playerCharacter[slot] = [role];
    Object.assign(view.player, {action, character: [role], choose: null});
    return {view, bot};
}

test("round four Blackmailer bluffs the early Abbot, keeping later income outside the bribe", () => {
    const {view, bot} = fourthRoundPick(5, ["dragon_gate", "trading_post", "church"],
        ["2_2", "3_2", "4_2", "6_2", "9_2"], "2_2", "blackmailer-action");
    const ban = structuredClone(view);
    ban.room.buildingBan = true;
    const restricted = bot.decide(ban);
    assert.equal(restricted.weights.find(w => w.role === "5_2").pressure, 0);
    const move = playBotTurn(view, {bot})("threat-character");
    assert.deepEqual(move.args, ["6_2", "5_2"]);
    assert.deepEqual(view.room.blackmailed, ["5_2", "6_2"]);
    assert.equal(view.player.trueBlackmailed, "6_2");
    const abbot = move.weights[1];
    assert.equal(abbot.chance, 1);
    assert.equal(abbot.likelySlot, 4);
    const purple = abbot.holders.find(h => h.slot === 4);
    assert.ok(purple.share > 0.9 && purple.share < 1);
    assert.equal(abbot.fee, purple.share);
    assert.ok(abbot.pressure > 0);
    assert.ok(abbot.bluffScore > move.weights.find(w => w.role === "3_2").bluffScore);
});

test("round four Wizard funds the stolen Flea Market from a new Laboratory and preserves Well", () => {
    const {view, bot} = fourthRoundPick(0, ["market", "palace", "catacombs", "laboratory", "well_of_wishes", "judicial_chamber"],
        ["3_2", "4_2", "6_2", "9_2"], "3_2", "wizard-player-action");
    Object.assign(view.room, {turnId: 20, tookResource: true, playerGold: [7, 1, 5, 0, 3, 3],
        playerHand: [6, 4, 2, 0, 2, 2], playerScore: [8, 8, 8, 14, 10, 5]});
    view.room.playerDistricts[5].push(...cards(["church"]));
    const act = playBotTurn(view, {bot, hands: {4: ["town_hall", "flea_market"]}});
    assert.deepEqual(act("wizard-choose-player").args, [4]);
    assert.deepEqual(act("wizard-choose-card").args, [1]);
    assert.equal(view.player.hand.at(-1).wizard, true);
    const final = structuredClone(view);
    final.room.ender = 3;
    assert.deepEqual(bot.decide(final).builds, ["well_of_wishes", "flea_market"]);
    const first = act("build");
    assert.deepEqual(first.builds, ["laboratory", "flea_market"]);
    assert.equal(view.room.playerGold[0], 1);
    assert.equal(view.room.buildDistricts, 0);
    assert.deepEqual(act("laboratory-action").args, [0, 2]);
    assert.equal(view.room.playerGold[0], 3);
    act("build");
    assert.equal(view.room.playerGold[0], 1);
    assert.equal(view.room.playerScore[0], 16);
    assert.equal(view.room.playerScore[0], first.score);
    assert.deepEqual(view.room.playerDistricts[0].slice(-2).map(c => c.type), ["laboratory", "flea_market"]);
    assert.ok(view.player.hand.some(c => c.type === "well_of_wishes"));
});

function abbotWithFramework() {
    const {view, bot} = fourthRoundPick(4, ["town_hall", "flea_market"],
        ["2_2", "3_2", "4_2", "5_2", "6_2", "9_2"], "5_2", null);
    // The crown has moved. Orange chose before purple, not after it.
    Object.assign(view.room, {king: 5, turnId: 22, tookResource: true, incomeAction: true,
        playerCharacter: [["3_2"], ["4_2"], [0], [0], ["5_2"], ["2_2"]],
        playerGold: [0, 4, 4, 0, 4, 2], playerHand: [5, 4, 2, 0, 2, 2], playerScore: [18, 8, 8, 14, 10, 5]});
    view.room.playerDistricts[0].push(...cards(["well_of_wishes", "flea_market"]));
    view.room.playerDistricts[5].push(...cards(["church"]));
    view.player.hand = cards(["town_hall", "manor"]);
    view.knownDiscard = ["market"];
    return {view, bot};
}

test("round four Abbot draws before building when the earlier Diplomat can take Framework", () => {
    for (const hit of [true, false]) {
        const {view, bot} = abbotWithFramework();
        const act = playBotTurn(view, {bot, deck: hit ? ["market", "laboratory"] : ["market", "trading_post"]});
        const search = act("mixed-income");
        assert.deepEqual(search.args, [2, 22]);
        assert.equal(search.exposure, 1);
        assert.equal(search.upgrade.seen, 2);
        assert.deepEqual(search.fallback, ["manor"]);
        assert.equal(view.room.playerGold[4], 4);
        assert.equal(view.player.hand.length, 4);
        assert.equal(view.room.incomeAction, false);
        if (hit) {
            const revision = view.room.stateRevision;
            assert.deepEqual(act("framework-action").args, [3, 2, revision]);
            assert.equal(view.room.playerDistricts[4][2].type, "laboratory");
            assert.equal(view.room.playerGold[4], 4);
        } else {
            assert.deepEqual(act("build").builds, ["manor"]);
            assert.equal(view.room.playerGold[4], 1);
        }
    }
});

test("Abbot cannot assume an exchange against a protected Framework, or search after spending the build", () => {
    const {view, bot} = abbotWithFramework();
    for (const update of [{assassined: "8_2"}, {witched: "8_2"}, {banditShareSlot: 4}]) {
        const guarded = structuredClone(view);
        Object.assign(guarded.room, update);
        assert.equal(bot.decide(guarded).exposure ?? 0, 0);
    }
    const short = structuredClone(view);
    short.room.playerGold[4] = 3;
    short.room.districtDeckCount = 1;
    const split = bot.decide(short);
    assert.equal(split.event, "mixed-income");
    assert.deepEqual(split.args, [1, 22]);
    assert.equal(split.upgrade.seen, 1);
    assert.equal(split.upgrade.budget, 4);
    short.room.districtDeckCount = 0;
    assert.equal(bot.decide(short).upgrade, undefined);
    view.room.buildDistricts = 0;
    assert.equal(bot.decide(view).upgrade, undefined);
});

test("Blackmailer infers wealthy earlier picks from the missing Alchemist and Diplomat", () => {
    const view = secondDraft({king: 2, gold: 4, city: ["manor", "barracks"],
        rivals: [["library", "market", "castle"], ["monastery", "observatory", "castle"],
            ["cathedral", "sloboda", "tavern"], ["arsenal", "tavern", "poor_house"]]},
        ["1_2", "2_2", "3_2"], ["7_2", "9_2"], 3);
    Object.assign(view.room, {roundNumber: 4, playerGold: [4, 1, 1, 0, 6], playerHand: [6, 2, 0, 5, 2],
        playerScore: [6, 12, 11, 12, 8]});
    const bot = adaptiveFactories[2](api);
    bot.decide(view);
    Object.assign(view.room, {phase: 2, currentCharacter: "2_2", buildDistricts: 1,
        playerCharacter: [["2_2"], [0], [0], [0], [0]]});
    Object.assign(view.player, {action: "blackmailer-action", character: ["2_2"], choose: null});
    const move = bot.decide(view);
    assert.deepEqual(move.args, ["6_2", "8_2"]);
    assert.ok(move.weights.slice(0, 2).every(t => t.likelySlot === 4));
});

test("opening Blackmailer prefers the Wizard's choice of four and accounts for the first Witch's target", () => {
    const view = liveLineup(secondDraft({hand: ["harbor", "monastery", "monument", "citadel"],
        rivals: [[], [], [], [], []]}, ["2_2", "3_2", "7_2", "8_2", "9_2"], ["5_2"], 2));
    view.slot = view.room.currentPlayer = 2;
    view.room.playerHand = [4, 4, 4, 4, 4, 4];
    const bot = adaptiveFactories[2](api);
    assert.equal(bot.decide(view).ranking[0].role, "2_2");
    Object.assign(view.room, {phase: 2, currentCharacter: "2_2", buildDistricts: 1, witched: "6_2",
        playerCharacter: [["1_2"], [0], ["2_2"], [0], [0], [0]], playerGold: [4, 2, 2, 2, 2, 2]});
    Object.assign(view.player, {action: "blackmailer-action", character: ["2_2"], choose: null});
    const move = bot.decide(view);
    const chance = (decision, role) => decision.weights.find(t => t.role === role)?.chance ?? 0;
    assert.equal(move.args[0], "3_2");
    assert.ok(chance(move, "3_2") > chance(move, "8_2"));
    assert.ok(chance(move, "8_2") > chance(move, "7_2"));
    assert.equal(chance(move, "4_2"), 0);
    assert.ok(!move.weights.some(t => t.holders?.some(h => h.slot === 1 && h.share)));
    assert.ok(!move.args.includes("6_2"));

    const short = structuredClone(view);
    short.room.playerHand.fill(1);
    short.player.hand.length = 1;
    assert.ok(chance(bot.decide(short), "3_2") < chance(move, "3_2"));
    const ban = structuredClone(view);
    ban.room.buildingBan = true;
    assert.equal(bot.decide(ban).args[0], "7_2");

    // A replacement who missed the draft cannot reconstruct the same exclusion.
    assert.ok(chance(decide(view), "4_2") > 0);
    // The second chooser did not know which card the crown took.
    view.room.playerCharacter = [[0], ["1_2"], ["2_2"], [0], [0], [0]];
    assert.ok(chance(bot.decide(view), "4_2") > 0);
});

test("round seven Blackmailer targets a funded builder and leaves Navigator to the poorer seat", () => {
    const view = secondDraft({city: ["watchtower", "prison", "monastery", "flea_market"],
        rivals: [["monastery", "manor", "poor_house", "watchtower", "market"],
            ["castle", "market", "factory", "forgery", "arsenal"],
            ["papal_residence", "tavern", "manor", "memorial"],
            ["castle", "barracks", "cathedral", "observatory"]],
        hand: ["imperial_treasury", "town_hall", "secret_vault", "artisans_court", "school_of_magic", "mirror_hall"]},
        ["2_2", "4_2", "7_2", "9_2"], ["3_2", "8_2"], 2);
    view.slot = 2;
    Object.assign(view.room, {currentPlayer: 2, roundNumber: 7, playerGold: [3, 1, 1, 8, 1],
        playerHand: [4, 2, 6, 2, 3], playerScore: [8, 16, 19, 13, 16]});
    const bot = adaptiveFactories[2](api);
    bot.decide(view);
    Object.assign(view.room, {phase: 2, currentCharacter: "2_2", buildDistricts: 1, witched: "6_2",
        playerCharacter: [["1_2"], [0], ["2_2"], [0], [0]]});
    view.room.playerGold[0] = 5;
    Object.assign(view.player, {action: "blackmailer-action", character: ["2_2"], choose: null});
    const move = bot.decide(view);
    assert.deepEqual(move.args, ["9_2", "4_2"]);
    assert.ok(move.weights[0].goldAtRisk > move.weights[1].goldAtRisk);
    assert.ok(move.weights.slice(0, 2).every(t => t.likelySlot === 3));
    assert.ok(!move.weights.some(t => t.role === "6_2"));
    // The Witch picked first and targeted the missing Alchemist. This
    // accounts for blue's pick and leaves the Abbot in the hidden discard.
    assert.ok(!move.weights.some(t => t.role === "5_2"));
    const navigator = move.weights.find(t => t.role === "7_2");
    const purple = navigator.holders.find(p => p.slot === 4);
    assert.ok(purple.share > navigator.holders.find(p => p.slot === 3).share);
    assert.equal(purple.goldIfCoins, 3);
    assert.ok(navigator.goldAtRisk < move.weights[1].goldAtRisk);
    // Change only public balances. A different seat now needs to save up.
    view.room.playerGold[3] = 1;
    view.room.playerGold[4] = 8;
    const reversed = bot.decide(view);
    assert.ok(reversed.weights.slice(0, 2).every(t => t.likelySlot === 4));
    const shares = reversed.weights.find(t => t.role === "7_2").holders;
    assert.ok(shares.find(p => p.slot === 3).share > shares.find(p => p.slot === 4).share);
});

test("a second expensive card weakens Wizard insurance when Alchemist can refund Sloboda", () => {
    const view = secondDraft({gold: 5, city: ["cathedral"],
        hand: ["sloboda", "secret_vault", "capitol", "watchtower", "prison", "manor"],
        rivals: [["arsenal", "tavern"], ["manor", "barracks"], ["library", "market"], ["monastery", "observatory"]]},
        ["3_2", "4_2", "6_2", "7_2", "8_2", "9_2"], ["2_2", "1_2"]);
    Object.assign(view.room, {roundNumber: 3, playerGold: [5, 6, 2, 2, 0], playerHand: [6, 3, 2, 2, 2]});
    const first = adaptiveFactories[2](api).decide(view).ranking[0];
    assert.equal(first.role, "6_2");
    assert.deepEqual(first.builds, ["sloboda"]);
    assert.equal(first.ability, 6);
});

test("Alchemist prefers a double-size Monument to an idle Poor House but keeps an immediate payout", () => {
    const view = position({role: "6_2", gold: 6, hand: ["monument", "harbor", "poor_house"],
        city: ["arsenal", "tavern"], rivals: [["cathedral", "sloboda", "tavern"], ["manor", "barracks"],
            ["library", "market", "castle"], ["monastery", "observatory"]]});
    view.setup = botPreset(["--second-line"]);
    Object.assign(view.room, {roundNumber: 3, king: 4, characterFace: ["2_2", "1_2"], characterInGame: view.setup.characters,
        playerScore: [4, 12, 6, 12, 7], playerGold: [6, 0, 2, 1, 0], playerHand: [3, 5, 2, 2, 1]});
    const bot = adaptiveFactories[2](api);
    assert.deepEqual(bot.decide(view).builds, ["monument"]);
    // Isolate the zero-balance payout without an available Arsenal attack.
    view.room.playerDistricts[0] = cards(["barracks", "tavern"]);
    view.room.playerGold[0] = 4;
    assert.deepEqual(bot.decide(view).builds, ["poor_house"]);
});

test("second-line abilities work with the other ranks unchanged, including a possessed Blackmailer", () => {
    const view = opening({gold: 0, role: "2_2", action: "blackmailer-action"});
    view.setup.characters[0] = "1_2";
    view.setup.characters[1] = "2_2";
    Object.assign(view.room, {playerGold: [0, 0, 0, 0, 0], witched: "2_2", witchedstate: 1,
        tookResource: true, characterFace: ["4_1", "7_1"]});
    view.player.character = ["1_2"];
    const threat = decide(view);
    assert.equal(threat.event, "threat-character");
    assert.equal(new Set(threat.args).size, 2);
    for (const role of threat.args) assert.ok(["3_1", "5_1", "6_1", "8_1", "9_3"].includes(role));
    Object.assign(view.player, {action: "blackmailed-open", trueBlackmailed: threat.args[0]});
    view.room.currentCharacter = threat.args[1];
    assert.deepEqual(decide(view).args, ["no"]);
    view.room.currentCharacter = threat.args[0];
    assert.deepEqual(decide(view).args, ["yes"]);
    view.player.action = "blackmailed-response";
    delete view.player.trueBlackmailed;
    view.room.playerGold[0] = 1;
    assert.deepEqual(decide(view).args, ["yes"]);
});

test("blackmail fee rounds down and an isolated marker does not prove it is genuine", () => {
    const view = position({role: "6_2", action: "blackmailed-response", hand: []});
    view.room.blackmailed = ["6_2"];
    for (const [gold, fee] of [[0, 0], [1, 0], [2, 1], [3, 1], [4, 2], [5, 2]]) {
        view.room.playerGold[0] = gold;
        const answer = decide(view);
        assert.equal(answer.fee, fee);
        assert.equal(answer.threat.chance, 0.5);
        assert.equal(answer.afterPayment.budget, gold - fee);
        if (!fee || gold === 3) assert.deepEqual(answer.args, ["yes"]);
    }
});

test("the same exposed cash warrants different responses after the other target refuses", () => {
    const view = position({role: "9_2", action: "blackmailed-response", gold: 4, hand: [], rivals: [[], [], [], []]});
    view.setup = botPreset(["--second-line"]);
    Object.assign(view.room, {characterInGame: view.setup.characters, blackmailed: ["9_2"],
        playerCharacter: [["9_2"], ["2_2"], ["6_2"], ["4_2"], ["3_2"]], characterFace: ["1_2", "8_2"],
        playerHand: [0, 3, 4, 3, 5], playerGold: [4, 0, 7, 1, 0]});
    view.blackmail = {board: {...view.room, currentPlayer: 1, currentCharacter: "2_2",
        playerCharacter: [[0], ["2_2"], [0], [0], [0]], blackmailed: ["6_2", "9_2"]}};
    const low = decide(view);
    assert.ok(low.threat.chance < 0.5 && low.refusal > low.afterPayment.value);
    assert.deepEqual(low.args, ["no"]);
    view.blackmail.unopened = "6_2";
    const high = decide(view);
    assert.equal(high.threat.chance, 0.99);
    assert.deepEqual(high.args, ["yes"]);
    view.room.players = {1: {trueBlackmailed: "6_2"}};
    assert.deepEqual(decide(view), high);
});

test("99 percent is a probability, not a forced payment when paying cannot improve the result", () => {
    const view = position({role: "6_2", action: "blackmailed-response", gold: 3, hand: ["manor"],
        rivals: [["palace", "temple", "market", "castle", "tavern", "monastery", "prison"], [], [], []]});
    view.setup = botPreset(["--second-line"]);
    Object.assign(view.room, {ender: 1, characterInGame: view.setup.characters, blackmailed: ["6_2"]});
    view.blackmail = {board: {blackmailed: ["3_2", "6_2"]}, unopened: "3_2"};
    const answer = decide(view);
    assert.equal(answer.threat.chance, 0.99);
    assert.equal(answer.afterPayment.value, answer.afterLoss.value);
    assert.ok(answer.afterBluff.value > answer.afterPayment.value);
    assert.ok(Math.abs(answer.refusal - (0.99 * answer.afterLoss.value + 0.01 * answer.afterBluff.value)) < 1e-9);
    assert.deepEqual(answer.args, ["no"]);
});

test("after an unopened refusal compare builds after paying from both resource options", () => {
    const view = position({role: "6_2", gold: 1, hand: ["market"], rivals: [[], [], [], []]});
    view.setup = botPreset(["--second-line"]);
    Object.assign(view.room, {roundNumber: 5, tookResource: false, buildDistricts: -1,
        characterInGame: view.setup.characters, blackmailed: ["6_2"], characterFace: ["1_2", "8_2"]});
    view.blackmail = {board: {...view.room, currentPlayer: 1, currentCharacter: "2_2",
        blackmailed: ["3_2", "6_2"]}, unopened: "3_2"};
    const bot = adaptiveFactories[2](api);
    view.startingCounts = {castle: 2, market: 1};
    const cash = bot.decide(view);
    assert.equal(cash.threat.chance, 0.99);
    assert.deepEqual(cash.args, ["coins"]);
    assert.equal(cash.coins.fee, 1);
    assert.equal(cash.coins.afterPayment.budget, 2);
    assert.deepEqual(cash.coins.afterPayment.builds, ["market"]);
    assert.equal(cash.draw.fee, 0);
    assert.deepEqual(cash.draw.paidPlans, [{budget: 1, builds: [], chance: 1}]);
    view.room.playerHand[0] = 0;
    view.player.hand = [];
    view.startingCounts = {tavern: 2};
    const draw = bot.decide(view);
    assert.deepEqual(draw.args, ["card"]);
    assert.equal(draw.draw.fee, 0);
    assert.deepEqual(draw.draw.paidPlans, [{budget: 1, builds: ["tavern"], chance: 1}]);
});

test("under blackmail the resource, revealed cards and actual payment each get a new plan", () => {
    const view = position({role: "6_2", gold: 1, hand: []});
    view.setup = botPreset(["--second-line"]);
    Object.assign(view.room, {characterInGame: view.setup.characters, tookResource: false, buildDistricts: -1,
        blackmailed: ["6_2"], roundNumber: 5});
    const bot = adaptiveFactories[2](api);
    const resource = bot.decide(view);
    assert.deepEqual(resource.args, ["card"]);
    assert.equal(resource.coins.fee, 1);
    assert.ok(resource.draw.seen > 0);
    view.room.phase = 3;
    view.room.tookResource = true;
    Object.assign(view.player, {chooseSource: "districtDeck", choose: cards(["tavern", "castle"])});
    const selected = bot.decide(view);
    assert.deepEqual(selected.args, [0]);
    view.room.phase = 2;
    view.room.playerHand[0] = 1;
    Object.assign(view.player, {hand: cards(["tavern"]), action: "blackmailed-response", choose: null});
    const answer = bot.decide(view);
    assert.equal(answer.fee, 0);
    assert.deepEqual(answer.afterPayment.builds, ["tavern"]);
    assert.deepEqual(answer.args, ["yes"]);
});

test("round six Abbot can still build after a genuine threat takes all six coins", () => {
    const view = position({role: "5_2", action: "blackmailed-response", gold: 6, king: 1,
        city: ["papal_residence", "cathedral", "manor"], hand: ["memorial", "tavern", "tavern"]});
    view.setup = botPreset(["--second-line"]);
    Object.assign(view.room, {roundNumber: 6, buildDistricts: -1, incomeAction: false,
        characterInGame: view.setup.characters, playerGold: [6, 0, 1, 7],
        playerCharacter: [["5_2"], ["2_2"], ["4_2"], [0]]});
    const move = adaptiveFactories[2](api).decide(view);
    assert.deepEqual(move.args, ["no"]);
    assert.equal(move.afterPayment.budget, 7);
    assert.equal(move.afterLoss.budget, 4);
    assert.equal(move.afterLoss.bonus, 1);
    assert.equal(move.afterLoss.color, 3);
});

function blackmailTurn({cities, hands, roles, gold, scores, turn, real, victim = 2, blackmail,
    setup = botPreset(["--second-line", "--no-repeat-discard", "--triple-arsenal-chest"])}) {
    const {game} = support.createRoom(5);
    const {room, state} = game;
    const act = (slot, event, ...args) => game.userEvent(room.playerSlots[slot], event, args);
    act(0, "start-game", setup.characters, setup.districts.unique, null, setup.timer,
        setup.districts.basic, {starting: setup.starting, rules: setup.rules});
    Object.assign(room, {phase: 2, currentCharacter: roles[victim], currentPlayer: victim, tookResource: false,
        incomeAction: false, buildDistricts: -1, blackmailed: [roles[victim]], ...turn});
    state.currentIndCharacter = Number(roles[victim][0]);
    state.trueBlackmailed = real;
    state.players[0].trueBlackmailed = real;
    const bots = cities.map(() => adaptiveFactories[2](api));
    for (const [slot, id] of roles.entries()) {
        state.characterRoles[id] = slot;
        room.playerCharacter[slot] = [id > roles[victim] ? 0 : id];
        room.playerDistricts[slot] = cards(cities[slot]);
        room.playerGold[slot] = gold[slot];
        room.playerScore[slot] = scores[slot];
        room.playerHand[slot] = hands[slot].length;
        Object.assign(state.players[slot], {action: null, character: [id], hand: cards(hands[slot])});
    }
    const advance = () => {
        const slot = room.currentPlayer;
        const move = bots[slot].decide({setup, slot, room, player: state.players[slot], blackmail});
        act(slot, move.event, ...move.args);
        return move;
    };
    return {advance, room, state};
}

test("round three blackmailed Navigator budgets the ability before the response and keeps two coins on a bluff", () => {
    const setup = liveLineup(position()).setup;
    setup.districts.unique.masons_guild = 1;
    const turn = {king: 0, roundNumber: 3, turnId: 15, characterFace: ["5_2", "9_2"], witched: "6_2"};
    const board = {...turn, king: 4, phase: 2, currentPlayer: 0, currentCharacter: "2_2", citySize: 7,
        characterInGame: setup.characters, playerCharacter: [["2_2"], [0], [0], [0], ["1_2"]],
        playerDistricts: [["observatory", "market"], ["factory", "docks"], ["prison", "manor"],
            ["palace"], ["seminary"]].map(cards),
        playerHand: [3, 2, 2, 2, 7], playerGold: [2, 0, 3, 0, 4], playerScore: [6, 8, 5, 5, 4],
        districtDeckCount: 54, districtDiscardCount: 2, blackmailed: ["3_2", "7_2"]};
    const {advance, room, state} = blackmailTurn({setup, turn, victim: 1, blackmail: {board},
        cities: [["observatory", "market", "monastery"], ["factory", "docks"], ["prison", "manor", "manor"],
            ["palace", "church"], ["seminary"]],
        hands: [["castle"], ["harbor", "citadel"], ["market", "docks"], ["cathedral"],
            ["prison", "castle", "library", "barracks", "church", "temple", "docks"]],
        roles: ["2_2", "7_2", "3_2", "4_2", "1_2"], real: "3_2", gold: [2, 0, 0, 2, 4], scores: [9, 8, 8, 7, 4]});
    const move = advance();
    assert.equal(move.event, "take-resources");
    assert.deepEqual(move.args, ["coins"]);
    assert.equal(move.coins.afterBluff.navigator.resource, "card");
    assert.equal(state.players[1].action, "blackmailed-response");
    assert.deepEqual(advance().args, ["no"]);
    assert.equal(advance().event, "blackmailed-open");
    assert.equal(state.players[1].action, "navigator-action");
    const ability = advance();
    assert.equal(ability.event, "navigator-resources");
    assert.deepEqual(ability.args, ["card"]);
    assert.equal(room.playerGold[1], 2);
    assert.equal(room.playerHand[1], 6);
});

test("round eight Emperor pays one, collects both income sources and wins with Treasury", () => {
    const {advance, room, state} = blackmailTurn({
        cities: [
            ["watchtower", "prison", "monastery", "flea_market", "church", "sloboda"],
            ["monastery", "manor", "poor_house", "watchtower", "market"],
            ["castle", "market", "factory", "forgery", "arsenal", "artisans_court"],
            ["papal_residence", "tavern", "manor", "memorial", "palace"],
            ["castle", "barracks", "cathedral", "observatory", "well_of_wishes", "tavern"]
        ],
        hands: [["tavern", "trading_post"], ["docks", "town_hall"],
            ["imperial_treasury", "town_hall", "secret_vault", "school_of_magic", "mirror_hall"],
            ["tavern"], ["cathedral", "old_chest"]],
        roles: ["2_2", "1_2", "4_2", "8_2", "3_2"], real: "4_2",
        gold: [2, 4, 1, 6, 0], scores: [16, 16, 23, 18, 26],
        turn: {king: 1, roundNumber: 8, turnId: 39, characterFace: ["6_2", "7_2"], witched: "8_2", witchedstate: 2}
    });
    assert.deepEqual(advance().args, ["coins"]);
    assert.equal(state.players[2].action, "blackmailed-response");
    const response = advance();
    assert.deepEqual(response.args, ["yes"]);
    assert.equal(room.playerGold[2], 2);
    assert.equal(response.afterPayment.budget, 4);
    assert.equal(response.afterPayment.wins, true);
    assert.deepEqual(response.afterPayment.builds, ["imperial_treasury"]);
    assert.equal(response.afterLoss.budget, 2);
    assert.equal(response.afterLoss.wins, false);
    const crown = advance();
    assert.deepEqual(crown.args, [0, "coin"]);
    assert.equal(advance().event, "take-income");
    assert.equal(room.playerGold[2], 4);
    assert.deepEqual(advance().builds, ["imperial_treasury"]);
    assert.equal(room.ender, 2);
    for (let step = 0; room.phase && step < 20; step++) advance();
    assert.equal(room.phase, 0);
    assert.equal(room.playerScore[2], 35);
    assert.deepEqual(room.winnerPlayers, [2]);
});

test("round nine Alchemist takes gold and risks refusal when paying would lose the game", () => {
    const original = ["imperial_treasury", "town_hall", "secret_vault", "school_of_magic", "mirror_hall"];
    for (const [real, hand, expected] of [
        ["6_2", original, 23],
        ["5_2", original, 33],
        ["5_2", original.slice(1), 31],
        ["5_2", [...original, "prison"], 33]
    ]) {
        const {advance, room} = blackmailTurn({
            cities: [
                ["watchtower", "prison", "monastery", "flea_market", "church", "sloboda", "trading_post"],
                ["monastery", "manor", "poor_house", "watchtower", "barracks", "town_hall", "docks"],
                ["castle", "market", "factory", "forgery", "artisans_court"],
                ["papal_residence", "tavern", "manor", "memorial", "palace"],
                ["castle", "market", "observatory", "well_of_wishes", "tavern", "old_chest"]
            ],
            hands: [["tavern"], [], hand, ["tavern", "prison"], ["cathedral"]],
            roles: ["2_2", "4_2", "6_2", "9_2", "5_2"], real,
            gold: [5, 2, 3, 5, 1], scores: [25, 27, 20, 18, 19],
            turn: {king: 4, roundNumber: 9, turnId: 44, characterFace: ["3_2", "8_2"], ender: 0}
        });
        assert.deepEqual(advance().args, ["coins"]);
        const answer = advance();
        assert.deepEqual(answer.args, ["no"]);
        assert.equal(answer.afterPayment.wins, false);
        assert.equal(answer.afterBluff.wins, true);
        assert.equal(answer.afterBluff.score, hand.includes("imperial_treasury") ? 33 : 31);
        assert.deepEqual(advance().args, [real === "6_2" ? "yes" : "no"]);
        if (real !== "6_2") {
            const build = advance();
            if (expected === 31) {
                assert.equal(build.event, "build-mirror");
                assert.deepEqual(build.builds, ["well_of_wishes"]);
            } else assert.deepEqual(build.builds, ["imperial_treasury"]);
        }
        for (let step = 0; room.phase && step < 20; step++) advance();
        assert.equal(room.phase, 0);
        assert.equal(room.playerScore[2], expected);
        assert.deepEqual(room.winnerPlayers, [real === "6_2" ? 1 : 2]);
    }
});

test("Emperor excludes the crown holder and Abbot cannot turn missing cards into income", () => {
    const view = position({role: "4_2", king: 2, action: "emperor-action"});
    Object.assign(view.room, {playerGold: [0, 0, 8, 0], playerHand: [2, 1, 4, 0]});
    assert.deepEqual(decide(view).args, [1, "card"]);
    view.player.action = "emperor-nores-action";
    view.room.currentCharacter = "0";
    assert.equal(decide(view).event, "emperor-crown");
    const abbot = position({role: "5_2", hand: [], city: ["temple", "church"], action: "abbat-action", gold: 4});
    Object.assign(abbot.room, {incomeAction: true, districtDeckCount: 0, playerGold: [4, 4, 1, 2]});
    const payment = decide(abbot);
    assert.equal(payment.event, "mixed-income");
    assert.deepEqual(payment.args, [0, abbot.room.turnId]);
    abbot.room.districtDiscardCount = 1;
    assert.deepEqual(decide(abbot).args, [1, abbot.room.turnId]);
    abbot.room.playerGold[3] = 5;
    assert.equal(decide(abbot).event, "abbat-steal");
    assert.deepEqual(decide(abbot).args, [3]);
});

test("round two Emperor chooses second with either payment and takes the resource he needs", () => {
    const view = position({role: "4_2", action: "emperor-action", city: ["great_wall"],
        rivals: [["monastery"], ["castle"], ["papal_residence"], ["castle"]],
        hand: ["factory", "imperial_treasury", "market", "town_hall"]});
    view.slot = 2;
    view.setup = botPreset(["--second-line", "--no-repeat-discard", "--triple-arsenal-chest"]);
    Object.assign(view.room, {currentPlayer: 2, characterInGame: view.setup.characters, characterFace: ["7_2", "5_2"],
        incomeAction: true, playerGold: [2, 4, 2, 0, 2], playerHand: [3, 2, 4, 7, 3]});
    const bot = adaptiveFactories[2](api);
    const cash = bot.decide(view);
    assert.deepEqual(cash.args, [1, "coin"]);
    assert.equal(cash.crown.nextPick, 2);
    view.player.hand = [];
    view.room.playerHand[2] = 0;
    const draw = bot.decide(view);
    assert.deepEqual(draw.args, [1, "card"]);
    assert.equal(draw.crown.nextPick, 2);
    view.room.playerHand[1] = 0;
    assert.deepEqual(bot.decide(view).args, [4, "card"]);
});

test("Emperor counts occupied seats, accepts a free transfer and ignores pick order in the final round", () => {
    const view = position({role: "4_2", action: "emperor-nores-action", king: 1, rivals: [[], ["memorial"], []]});
    delete view.room.playerCharacter[3];
    view.room.currentCharacter = "0";
    const free = decide(view);
    assert.equal(free.args[0], 2);
    assert.equal(free.crown.nextPick, 2);
    assert.equal(free.crown.payment, null);
    view.room.playerCharacter[3] = [0];
    view.room.playerDistricts[3] = cards(["memorial"]);
    view.room.playerDistricts[2] = [];
    view.room.playerScore[3] = 3;
    view.room.playerScore[2] = 0;
    view.room.ender = 1;
    const last = decide(view);
    assert.equal(last.args[0], 2);
    assert.equal(last.crown.nextPick, null);
});

test("Emperor prefers the coin that enables construction to an earlier seat without it", () => {
    const view = position({role: "4_2", action: "emperor-action", king: 1, gold: 4, hand: ["factory"]});
    view.room.playerGold[3] = 0;
    const move = decide(view);
    assert.deepEqual(move.args, [2, "coin"]);
    assert.equal(move.crown.nextPick, 3);
});

test("Emperor cannot collect from an empty table and never asks the current crown holder", () => {
    const view = position({role: "4_2", action: "emperor-action", king: 3, hand: []});
    Object.assign(view.room, {playerGold: [2, 0, 0, 5], playerHand: [0, 0, 0, 3]});
    const move = decide(view);
    assert.deepEqual(move.args, [2, "coin"]);
    assert.equal(move.crown.payment, null);
    assert.equal(move.crown.nextPick, 3);
    view.room.playerHand[1] = 1;
    assert.deepEqual(decide(view).args, [1, "card"]);
});

test("Wizard can take and build a duplicate after using the ordinary allowance", () => {
    const view = position({role: "3_2", hand: [], gold: 1, city: ["temple"], action: "wizard-card-action"});
    Object.assign(view.room, {phase: 3, buildDistricts: 0, targetSlot: 1});
    view.player.choose = cards(["palace", "temple"]);
    const take = decide(view);
    assert.equal(take.event, "wizard-choose-card");
    assert.deepEqual(take.args, [1]);
    assert.equal(view.player.choose[1].wizard, undefined);
    view.room.phase = 2;
    view.room.playerHand[0] = 1;
    view.player.hand = [{...view.player.choose[1], wizard: true}];
    view.player.action = null;
    assert.deepEqual(decide(view).builds, ["temple"]);
    delete view.player.hand[0].wizard;
    assert.equal(decide(view).event, "end-turn");
});

test("round six Wizard searches four cards for a winning finish instead of taking a known Secret Vault", () => {
    const view = position({role: "3_2", action: "wizard-player-action", hand: [], gold: 1, king: 4,
        city: ["arsenal", "tavern", "poor_house", "fortress", "harbor", "manor"],
        rivals: [["cathedral", "manor", "tavern", "prison", "capitol", "watchtower"],
            ["sloboda", "barracks", "factory", "old_chest"], ["library", "market", "castle", "trading_post"],
            ["monastery", "observatory", "castle", "keep"]]});
    view.setup = botPreset(["--second-line", "--triple-arsenal-chest", "--no-repeat-discard"]);
    view.knownHands = {1: ["secret_vault"]};
    Object.assign(view.room, {roundNumber: 6, characterInGame: view.setup.characters, characterFace: ["8_2", "5_2"],
        tookResource: false, playerGold: [1, 5, 1, 5, 1], playerHand: [0, 1, 4, 4, 1],
        playerCharacter: [["3_2"], ["2_2"], [0], [0], [0]]});
    const bot = adaptiveFactories[2](api);
    const move = bot.decide(view);
    assert.equal(move.event, "wizard-choose-player");
    assert.ok([2, 3].includes(move.args[0]));
    assert.equal(move.finish.budget, 3);
    assert.equal(move.finish.chance, hitChance(75, 40, 4));
    assert.equal(move.finish.rainbowChance, hitChance(75, 9, 4));
    assert.equal(move.finish.hands.find(h => h.slot === 1).chance, 0);
    for (const [target, offer, index, score] of [
        [2, ["tavern", "architects_workshop", "church", "artisans_court"], 2, 29],
        [3, ["mirror_hall", "monument", "market", "docks"], 3, 27]
    ]) {
        const next = structuredClone(view);
        Object.assign(next.room, {phase: 3, targetSlot: target});
        Object.assign(next.player, {action: "wizard-card-action", choose: cards(offer)});
        assert.deepEqual(bot.decide(next).args, [index]);
        next.room.phase = 2;
        next.room.playerHand[0]++;
        next.room.playerHand[target]--;
        next.player.hand = [{...next.player.choose[index], wizard: true}];
        next.player.action = next.player.choose = null;
        assert.deepEqual(bot.decide(next).args, ["coins"]);
        next.room.tookResource = true;
        next.room.playerGold[0] += 2;
        assert.equal(bot.decide(next).score, score);
    }
});

test("Wizard respects known duplicate finishers, partial hands and a spent resource with no deck", () => {
    const view = position({role: "3_2", action: "wizard-player-action", hand: [], gold: 1,
        city: ["temple", "castle", "manor", "market", "prison", "park"]});
    Object.assign(view.room, {districtDeckCount: 0, playerHand: [0, 4, 1, 1], buildDistricts: 0});
    view.knownHands = {1: ["castle", "church"], 2: ["temple"]};
    const move = decide(view);
    assert.deepEqual(move.args, [2]);
    assert.equal(move.finish.chance, 1);
    assert.equal(move.finish.budget, 1);
    assert.equal(move.finish.hands.find(h => h.slot === 1).seen, 2);
    view.room.buildingBan = true;
    assert.equal(decide(view).finish, undefined);
});

function diplomat(city, opponents, gold = 1, hand = []) {
    const view = position({role: "8_2", action: "diplomat-action", city, gold, hand,
        rivals: [...opponents, ...Array.from({length: 4 - opponents.length}, () => [])]});
    view.setup = botPreset(["--second-line"]);
    Object.assign(view.room, {roundNumber: 5, incomeAction: true, characterInGame: view.setup.characters});
    return view;
}

function secondRoundDiplomat() {
    const view = liveLineup(diplomat(["manor", "architects_workshop"], [["seminary", "quarry"],
        ["poor_house"], ["barracks"], ["castle"], ["watchtower"]], 0, ["forgery", "watchtower", "manor"]));
    view.slot = 3;
    Object.assign(view.room, {king: 4, currentPlayer: 3, roundNumber: 2, turnId: 12, tookResource: false,
        characterFace: ["3_2"], witched: "6_2", witchedstate: 2, playerCharacter: [["4_2"], ["5_2"], ["2_2"], ["8_2"], ["6_2"], ["1_2"]],
        playerScore: [7, 8, 4, 3, 4, 1], playerHand: [3, 2, 7, 3, 2, 4], playerGold: [0, 0, 3, 1, 7, 3]});
    return view;
}

test("round two Diplomat trades Barracks for Poor House, spends down and receives the coin only at turn end", () => {
    const view = secondRoundDiplomat();
    const play = playBotTurn(view);
    assert.deepEqual(play("take-resources").args, ["coins"]);
    assert.equal(view.room.playerGold[3], 3);
    const income = play("take-income");
    assert.equal(income.exchange.receive, "poor_house");
    assert.equal(income.exchange.relief, 1);
    assert.equal(view.room.playerGold[3], 4);
    const {args, exchange} = play("exchange-districts");
    assert.deepEqual(args, [0, 2, 0]);
    assert.ok(exchange.opening > 0);
    assert.equal(exchange.cost, 1);
    assert.equal(exchange.relief, 1);
    assert.equal(exchange.endGold, 1);
    assert.equal(view.room.playerDistricts[2][0].type, "barracks");
    assert.equal(view.room.playerDistricts[4][0].type, "castle");
    assert.equal(view.room.playerGold[2], 4);
    assert.equal(view.room.playerGold[3], 3);
    assert.deepEqual(play("build").builds, ["manor"]);
    assert.equal(view.room.playerScore[3], 7);
    assert.equal(view.room.playerGold[3], 0);
    play("end-turn");
    assert.equal(view.room.playerGold[3], exchange.endGold);
    assert.equal(view.room.playerScore[3], exchange.total);
});

test("Poor House payout and opening preference are independent and neither can fund a construction", () => {
    const view = secondRoundDiplomat();
    Object.assign(view.room, {incomeAction: false, tookResource: true, roundNumber: 4});
    view.room.playerGold[3] = 4;
    const bot = adaptiveFactories[2](api);
    const late = bot.decide(view).exchange;
    assert.equal(late.receive, "poor_house");
    assert.equal(late.opening, 0);
    assert.equal(late.relief, 1);
    view.room.roundNumber = 2;
    view.player.hand = cards(["manor"]);
    view.room.playerHand[3] = 1;
    view.room.playerGold[3] = 3;
    const short = bot.decide(view).exchange;
    assert.ok(short.opening > 0);
    assert.deepEqual(short.builds, []);
    assert.equal(short.relief, 0);
    assert.equal(short.endGold, 2);
    view.room.playerGold[3] = 0;
    assert.notEqual(bot.decide(view).exchange?.receive, "poor_house");
});

test("Diplomat projects both the Court and Poor House on a cost-two trade without growth", () => {
    const view = diplomat(["artisans_court", "market"], [["poor_house"]], 2);
    Object.assign(view.room, {incomeAction: false, roundNumber: 3});
    const play = playBotTurn(view);
    const {exchange} = play("exchange-districts");
    assert.equal(exchange.give, "market");
    assert.equal(exchange.cost, 2);
    assert.equal(exchange.relief, 1);
    assert.equal(exchange.court, 1);
    assert.equal(exchange.endGold, 2);
    assert.equal(view.room.playerGold[0], 0);
    play("end-turn");
    assert.equal(view.room.playerGold[0], 2);
});

test("Diplomat uses opening priorities for top specials in both directions, without changing actual points", () => {
    const bot = adaptiveFactories[2](api);
    for (const type of ["gold_mine", "laboratory", "poor_house", "framework", "forgery"]) {
        const view = diplomat(["barracks"], [[type]], 5);
        Object.assign(view.room, {incomeAction: false, buildDistricts: 0});
        for (const round of [1, 2, 3]) {
            view.room.roundNumber = round;
            const trade = bot.decide(view).exchange;
            assert.equal(trade.receive, type);
            assert.ok(trade.opening > 0);
            assert.equal(trade.total, api.districts[type].cost);
        }
        view.room.ender = 1;
        assert.equal(bot.decide(view).exchange?.opening ?? 0, 0);
    }
    const own = diplomat(["poor_house"], [["citadel"]], 5);
    Object.assign(own.room, {incomeAction: false, buildDistricts: 0, roundNumber: 2});
    assert.equal(bot.decide(own).exchange, undefined);
    assert.equal(createBot(api, {openingPriority: 0}).decide(own).exchange.receive, "citadel");
    own.room.roundNumber = 4;
    assert.equal(bot.decide(own).exchange.receive, "citadel");
});

test("an acquired Framework spent on Citadel does not keep a second opening premium", () => {
    const view = diplomat(["barracks"], [["framework"]], 0, ["citadel"]);
    Object.assign(view.room, {incomeAction: false, roundNumber: 2});
    const play = playBotTurn(view);
    const {exchange} = play("exchange-districts");
    assert.equal(exchange.receive, "framework");
    assert.deepEqual(exchange.builds, ["citadel"]);
    assert.equal(exchange.opening, 0);
    play("framework-action");
    assert.deepEqual(view.room.playerDistricts[0].map(c => c.type), ["citadel"]);
    assert.equal(view.room.playerScore[0], exchange.total);
});

function orangeDiplomat() {
    const view = liveLineup(diplomat(["basilica", "barracks", "well_of_wishes", "flea_market"],
        [["poor_house", "harbor"], ["manor", "palace", "docks"], ["citadel", "town_hall", "barracks"],
            ["cathedral", "church", "framework", "manor"], ["docks", "church"]], 0, ["seminary"]));
    view.slot = 3;
    Object.assign(view.room, {king: 5, currentPlayer: 3, roundNumber: 4, turnId: 24,
        characterFace: ["7_2"], characterInGame: view.setup.characters,
        playerCharacter: [["3_2"], ["4_2"], ["6_2"], ["8_2"], ["5_2"], ["2_2"]],
        playerScore: [18, 8, 11, 14, 13, 5], playerHand: [5, 4, 1, 1, 1, 2], playerGold: [0, 4, 3, 0, 3, 5]});
    return view;
}

test("round four Diplomat keeps printed value and gains a new income source by taking Palace", () => {
    const view = orangeDiplomat();
    const play = playBotTurn(view);
    const {exchange} = play("exchange-districts");
    assert.deepEqual([exchange.give, exchange.receive, exchange.cost], ["town_hall", "palace", 0]);
    assert.equal(exchange.nominal, 0);
    assert.ok(exchange.futureIncome > 0 && exchange.newSource);
    assert.equal(exchange.alternatives.damage.receive, "well_of_wishes");
    assert.equal(exchange.alternatives.damage.damage, 2);
    assert.equal(view.room.playerDistricts[2][1].type, "town_hall");
    assert.equal(view.room.playerDistricts[3][1].type, "palace");
    assert.equal(api.getColorIncome(view.room.playerDistricts[3], 4), 1);
    assert.equal(view.room.playerScore[3], 14);
    assert.equal(api.calculateDistrictScoreDetails(view.room.playerDistricts[3]).nominal, 14);
    play("take-income");
    assert.equal(view.room.playerGold[3], 3);
});

test("Diplomat distinguishes Well and Basilica on printed cost even when their score swings tie", () => {
    for (const reverse of [true, false]) {
        const view = orangeDiplomat();
        if (reverse) view.room.playerDistricts[0].reverse();
        view.room.playerDistricts[2].splice(1, 1);
        view.room.playerDistricts[4].shift();
        view.room.playerScore[2] -= 5;
        view.room.playerScore[4] -= 5;
        const {exchange} = playBotTurn(view)("exchange-districts");
        assert.equal(exchange.give, "town_hall");
        assert.equal(exchange.receive, "well_of_wishes");
        assert.equal(exchange.nominal, 0);
        assert.equal(view.room.playerScore[3], 14);
        assert.equal(view.room.playerScore[0], 16);
    }
});

function orangeAbbot() {
    const view = orangeDiplomat();
    Object.assign(view.room, {roundNumber: 5, turnId: 27, king: 4, currentCharacter: "5_2",
        characterFace: ["2_2"], witched: "6_2", witchedstate: 2,
        playerCharacter: [[0], ["4_2"], [0], ["5_2"], [0], ["1_2"]],
        playerScore: [16, 14, 11, 14, 13, 5], playerHand: [5, 3, 1, 2, 1, 2], playerGold: [0, 3, 3, 4, 2, 6]});
    view.room.playerDistricts[0][0] = cards(["town_hall"])[0];
    view.room.playerDistricts[3][1] = cards(["basilica"])[0];
    view.room.playerDistricts[1].push(...cards(["sloboda"]));
    Object.assign(view.player, {action: null, character: ["5_2"], hand: cards(["seminary", "monastery"])});
    return view;
}

test("round five Abbot spends on Seminary when both builds score 18 and the next resource covers Monastery", () => {
    const view = orangeAbbot();
    const play = playBotTurn(view);
    const move = play("build");
    assert.deepEqual(move.builds, ["seminary"]);
    assert.equal(view.room.playerGold[3], 0);
    assert.equal(view.room.playerScore[3], 18);
    assert.equal(api.calculateDistrictScoreDetails(view.room.playerDistricts[3]).nominal, 17);
    assert.deepEqual(play("mixed-income").args, [0, 27]);
    assert.equal(view.room.playerGold[3], 1);
    assert.equal(view.player.hand[0].type, "monastery");
    assert.equal(view.player.hand[0].cost, view.room.playerGold[3] + 2);
});

test("Abbot keeps a useful reserve for a costlier card and follows the printed tie-break at scoring", () => {
    const view = orangeAbbot();
    const bot = adaptiveFactories[2](api);
    const lowerRisk = structuredClone(view);
    lowerRisk.setup.rules.preventRepeatedRandomDiscard = false;
    assert.deepEqual(bot.decide(lowerRisk).builds, ["monastery"]);
    view.player.hand.push(...cards(["laboratory"]));
    view.room.playerHand[3]++;
    assert.deepEqual(bot.decide(view).builds, ["monastery"]);
    view.room.ender = 0;
    assert.deepEqual(bot.decide(view).builds, ["seminary"]);
});

test("opening Diplomat keeps the Prison when buying a Monastery would compete with the Seminary", () => {
    const view = liveLineup(position({role: "8_2", action: "diplomat-action", city: ["castle"],
        rivals: [[], ["monastery"], ["seminary"], ["prison"], []], hand: ["church", "flea_market", "sloboda"]}));
    view.slot = 4;
    Object.assign(view.room, {currentPlayer: 4, roundNumber: 1, buildDistricts: 0, incomeAction: false,
        characterFace: ["5_2"], playerGold: [4, 4, 3, 0, 1, 2], playerHand: [3, 4, 2, 4, 3, 4],
        playerScore: [4, 0, 3, 4, 2, 0], playerCharacter: [["1_2"], ["6_2"], ["2_2"], ["3_2"], ["8_2"], [0]]});
    const bot = adaptiveFactories[2](api);
    const before = structuredClone(view);
    before.room.playerDistricts[4] = [];
    before.room.playerScore[4] = 0;
    before.room.playerHand[4] = 4;
    before.room.playerGold[4] = 2;
    before.room.buildDistricts = 1;
    before.room.incomeAction = true;
    before.player.hand.splice(2, 0, ...cards(["prison"]));
    const build = bot.decide(before);
    assert.deepEqual(build.builds, ["prison"]);
    assert.equal(build.exchange, undefined);
    assert.equal(bot.decide(view).event, "end-turn");
    // The previous owner gives up their only blue district. With no second
    // blue neighbor it is safe to buy the same card.
    view.room.playerDistricts[3] = cards(["harbor"]);
    const swap = bot.decide(view);
    assert.equal(swap.event, "exchange-districts");
    assert.deepEqual(swap.args, [0, 2, 0]);
    view.room.playerDistricts[3] = cards(["seminary"]);
    view.room.ender = 0;
    assert.equal(bot.decide(view).event, "exchange-districts");
});

test("round three Diplomat values the three-district economy above a one-district Treasury", () => {
    const view = liveLineup(diplomat(["manor", "castle", "seminary"], [["monastery", "church", "gold_mine"],
        ["palace"], ["imperial_treasury"], ["poor_house", "barracks"]], 0, ["monastery", "stone_bridge", "mirror_hall"]));
    view.slot = view.room.currentPlayer = 4;
    view.player.character = ["1_2"];
    Object.assign(view.room, {king: 3, roundNumber: 3, turnId: 15, characterFace: ["2_2", "6_2"],
        playerGold: [0, 0, 4, 11, 2], playerHand: [2, 2, 3, 1, 3], playerScore: [11, 11, 5, 16, 7],
        playerCharacter: [["4_2"], ["3_2"], ["8_2"], ["7_2"], ["1_2"]], witched: "8_2", witchedstate: 1});
    assert.equal(evaluate(api, view).threatSlot, 1);
    const bot = adaptiveFactories[2](api);
    const collect = bot.decide(view);
    assert.equal(collect.event, "take-income");
    assert.equal(collect.exchange.payout, 1);
    view.room.playerGold[4]++;
    view.room.incomeAction = false;
    const swap = bot.decide(view);
    assert.deepEqual(swap.args, [1, 1, 2]);
    assert.equal(swap.exchange.receive, "gold_mine");
    assert.equal(swap.exchange.alternatives.damage.damage, 13);
    assert.equal(swap.exchange.alternatives.damage.rivalLoss, 2);
    view.room.ender = 0;
    const finish = bot.decide(view);
    assert.equal(finish.exchange.receive, "imperial_treasury");
    assert.equal(finish.exchange.rivalLoss, finish.exchange.damage);
    assert.equal(finish.exchange.rivalBonuses.imperial_treasury, -11);
});

test("round five Diplomat can trade a Barracks for the Mine and fund Citadel next turn", () => {
    const view = liveLineup(diplomat(["manor", "castle", "seminary", "basilica", "docks"],
        [["monastery", "church", "gold_mine", "harbor"], ["palace"], ["barracks", "barracks", "church"],
            ["poor_house", "imperial_treasury", "monastery", "stone_bridge"]], 0, ["citadel"]));
    view.slot = view.room.currentPlayer = 3;
    Object.assign(view.room, {king: 4, roundNumber: 5, turnId: 24, characterFace: ["1_2", "7_2"],
        playerGold: [0, 7, 2, 4, 1], playerHand: [1, 0, 4, 1, 2], playerScore: [20, 15, 5, 8, 18],
        playerCharacter: [["4_2"], ["2_2"], [0], ["8_2"], ["5_2"]]});
    const bot = adaptiveFactories[2](api);
    const collect = bot.decide(view);
    assert.equal(collect.event, "take-income");
    assert.equal(collect.exchange.payout, 2);
    view.room.incomeAction = false;
    view.room.playerGold[3] += 2;
    const swap = bot.decide(view);
    assert.equal(swap.event, "exchange-districts");
    assert.equal(swap.exchange.give, "barracks");
    assert.equal(swap.exchange.receive, "gold_mine");
    assert.equal(swap.exchange.cost, 3);
    assert.ok(swap.exchange.followup > 0);
    assert.deepEqual(swap.exchange.builds, []);
    assert.equal(swap.exchange.alternatives.points.receive, "stone_bridge");
});

test("round two Diplomat buys the double Abbot income instead of protecting only a Watchtower", () => {
    const view = diplomat(["great_wall", "prison"], [["monastery"], ["castle", "market"],
        ["papal_residence"], ["castle", "watchtower"]], 2, ["cathedral", "well_of_wishes"]);
    view.slot = 4;
    Object.assign(view.room, {king: 4, currentPlayer: 4, turnId: 10, roundNumber: 2, buildDistricts: 0,
        characterFace: ["7_2", "5_2"], playerHand: [2, 2, 3, 7, 2], playerGold: [2, 6, 2, 0, 2]});
    const bot = adaptiveFactories[2](api);
    for (const collect of [true, false]) {
        view.room.incomeAction = collect;
        view.room.playerGold[4] = collect ? 2 : 3;
        const move = bot.decide(view);
        assert.equal(move.event, "exchange-districts");
        assert.deepEqual(move.args, [0, 3, 0]);
        assert.equal(move.exchange.cost, 2);
        assert.equal(move.exchange.payout, Number(collect));
        assert.equal(move.exchange.futureIncome, 0.75);
        assert.equal(move.exchange.points, 2);
        assert.equal(move.exchange.rivalIncomeLoss, 0.75);
    }
});

test("round four Diplomat collects two coins then buys three future Factory discounts", () => {
    const view = diplomat(["castle", "prison", "monastery", "arsenal"], [["monastery", "manor", "poor_house"],
        ["castle", "market", "factory"], ["papal_residence", "cathedral"], ["great_wall", "watchtower", "barracks"]],
        3, ["cathedral", "well_of_wishes", "old_chest", "tavern", "observatory"]);
    view.slot = 4;
    Object.assign(view.room, {king: 3, currentPlayer: 4, turnId: 20, roundNumber: 4, buildDistricts: 0,
        characterFace: ["2_2", "3_2"], playerHand: [1, 2, 7, 5, 5], playerGold: [3, 1, 2, 2, 1]});
    const bot = adaptiveFactories[2](api);
    const start = structuredClone(view);
    start.room.playerDistricts[4].pop();
    start.player.hand.splice(3, 0, ...cards(["barracks"]));
    start.room.playerHand[4]++;
    start.room.playerScore[4] = 7;
    start.room.playerGold[4] = 2;
    start.room.buildDistricts = 1;
    start.room.tookResource = false;
    assert.deepEqual(bot.decide(start).args, ["coins"]);
    start.room.playerGold[4] += 2;
    start.room.tookResource = true;
    const build = bot.decide(start);
    assert.equal(build.event, "build");
    assert.deepEqual(build.args, [3]);
    assert.equal(build.exchange.give, "barracks");
    assert.equal(build.exchange.receive, "factory");
    const first = bot.decide(view);
    assert.equal(first.event, "take-income");
    assert.equal(first.exchange.payout, 2);
    assert.equal(first.exchange.receive, "factory");
    view.room.incomeAction = false;
    view.room.playerGold[4] = 3;
    const swap = bot.decide(view);
    assert.equal(swap.event, "exchange-districts");
    assert.deepEqual(swap.args, [2, 2, 2]);
    assert.equal(swap.exchange.cost, 2);
    assert.equal(swap.exchange.factorySavings, 3);
    assert.equal(swap.exchange.alternatives.points.points, 3);
    view.player.hand = cards(["cathedral", "tavern"]);
    view.room.playerHand[4] = 2;
    assert.notEqual(bot.decide(view).exchange.receive, "factory");
});

test("Diplomat counts only usable Factory discounts and limits them to remaining city space", () => {
    const view = diplomat(["castle"], [["factory"]], 2,
        ["observatory", "observatory", "secret_vault", "old_chest", "library"]);
    view.room.buildDistricts = 0;
    view.player.hand[3].buildDiscount = 1;
    assert.equal(decide(view).exchange.factorySavings, 2);
    view.room.citySize = 2;
    assert.equal(decide(view).exchange.factorySavings, 1);
    view.room.ender = 2;
    assert.equal(decide(view).exchange.factorySavings, 0);
});

test("Diplomat values the Wall only with exposed targets and stops valuing development at scoring", () => {
    const view = diplomat(["castle", "watchtower"], [["great_wall"]], 3);
    assert.equal(decide(view).exchange.protection, 0);
    view.room.playerDistricts[0].push(...cards(["laboratory"]));
    assert.ok(decide(view).exchange.protection > 0);
    // Leave only enough gold to trade the Castle, not the Keep itself.
    view.room.incomeAction = false;
    view.room.playerDistricts[0].splice(2, 0, ...cards(["keep"]));
    assert.equal(decide(view).exchange.give, "castle");
    assert.equal(decide(view).exchange.protection, 0);
    view.room.playerDistricts[0] = cards(["castle", "laboratory"]);
    view.room.ender = 2;
    const last = decide(view).exchange;
    assert.equal(last.protection, 0);
    assert.equal(last.futureIncome, 0);
    assert.equal(last.rivalIncomeLoss, 0);
});

test("Diplomat collects before losing military income or funding an exchange, never twice", () => {
    for (const gold of [0, 1]) {
        const view = diplomat(["watchtower"], [["market"]], gold);
        const income = decide(view);
        assert.equal(income.event, "take-income");
        assert.equal(income.exchange.before, 1);
        assert.equal(income.exchange.after, 0);
        view.room.playerGold[0]++;
        view.room.incomeAction = false;
        const swap = decide(view);
        assert.equal(swap.event, "exchange-districts");
        assert.equal(swap.exchange.payout, 0);
    }
    const tooExpensive = diplomat(["tavern"], [["fortress"]], 3);
    assert.equal(decide(tooExpensive).exchange, undefined);
});

test("Diplomat can acquire income before collecting and use the proceeds for construction", () => {
    const view = diplomat(["temple"], [["watchtower"]], 1, ["market"]);
    const swap = decide(view);
    assert.equal(swap.event, "exchange-districts");
    assert.equal(swap.exchange.fundsBuild, true);
    assert.deepEqual(swap.exchange.builds, ["market"]);
    assert.equal(swap.exchange.payout, 1);
    const doubled = diplomat(["fortress"], [["citadel"]]);
    assert.equal(decide(doubled).exchange.payout, 2);
    const school = diplomat(["library", "prison"], [["school_of_magic"]], 0);
    assert.equal(decide(school).exchange.payout, 2);
});

test("Diplomat compares diverse swaps including a rainbow and special district combinations", () => {
    const rainbow = diplomat(["market", "manor", "prison", "library", "tavern"], [["church", "manor"], ["cathedral"]]);
    const result = decide(rainbow).exchange;
    assert.equal(result.bonuses.all_colors, 3);
    assert.ok(result.evaluated > 1);
    for (const field of ["income", "points", "damage"]) assert.ok(result.alternatives[field]);
    const well = diplomat(["manor", "library", "laboratory", "park"], [["well_of_wishes"]], 2);
    const combo = decide(well).exchange;
    assert.equal(combo.receive, "well_of_wishes");
    assert.equal(combo.bonuses.well_of_wishes, 3);
    const rival = diplomat(["tavern"], [["temple", "market", "manor", "barracks", "library"]], 0);
    const attack = decide(rival).exchange;
    assert.equal(attack.points, 0);
    assert.equal(attack.damage, 3);
    assert.equal(attack.rivalBonuses.all_colors, -3);
    assert.equal(attack.cost, 0);
});

test("the second lineup resolves all nine abilities through the ordinary clients and game engine", () => {
    const config = botPreset(["--second-line", "--no-repeat-discard", "--triple-arsenal-chest"]);
    const observed = new Set(), roles = new Set(), resources = new Set();
    // A different draft can separate the Queen and rank four. Check
    // coverage across deals without requiring them to be neighbors in each.
    const results = [1, 2, 3, 8].map(seed => playMatch({config, seed, factories: Array(5).fill(adaptiveFactories[2]),
        onDecision(move, {room, player}) {
            if (room.phase === 2) roles.add(room.currentCharacter);
            if (move.event === "take-resources") {
                const key = seed + "/" + room.turnId;
                assert.ok(!resources.has(key));
                resources.add(key);
            }
            if (room.currentCharacter === "7_2") {
                assert.ok(!move.event.startsWith("build") && move.event !== "framework-action");
                if (move.event === "navigator-resources") observed.add("navigator-" + move.args[0]);
            }
            if (move.event === "build" && player.hand[move.args[0]].wizard) observed.add("wizard-build");
        },
        onState(room) {
            for (const effect of room.roleEffects ?? []) observed.add(effect.type);
            for (const payment of room.payoutReceipts ?? []) {
                if (payment.gold > 0 && !payment.district) observed.add("paid-" + payment.role);
            }
            if (room.cityAction?.type === "exchange") observed.add("diplomat");
        }
    }));
    assert.deepEqual([...roles].sort(), secondLine);
    assert.equal(resources.size, results.reduce((sum, game) => sum + game.rounds * 5, 0));
    for (const event of ["possession", "roses", "wizard-take", "wizard-build", "emperor-crown",
        "paid-5_2", "paid-6_2", "navigator-coins", "navigator-card", "diplomat", "queen-neighbor", "paid-9_2"])
        assert.ok(observed.has(event), event);
    for (const event of ["bewitch-character", "threat-character", "blackmailed-response", "blackmailed-open",
        "wizard-choose-card", "emperor-crown", "abbat-steal", "mixed-income", "exchange-districts"])
        assert.ok(results.some(game => game.counts[event] > 0), event);
});

test("bots complete games using only delivered events and commands accepted by GameState", t => {
    let seed = 77;
    t.mock.method(Math, "random", () => (seed = seed * 16807 % 2147483647) / 2147483647);
    for (const players of [2, 3, 4, 5, 6, 7, 8]) {
        const result = playMatch({players, onDecision(decision, {room, player}) {
            assert.ok(decision.reason);
            assert.ok(!("gameSetup" in room) && !("players" in room) && !("characterRoles" in room));
            assert.ok(Array.isArray(player.hand));
        }});
        assert.ok(result.winners.length > 0);
        assert.ok(result.counts.build > 0);
    }
    const config = api.getDefaultSetup(5);
    Object.assign(config.districts.unique, {museum: 1, arsenal: 1, observatory: 1, capitol: 1, forgery: 1, park: 1});
    for (const characters of [
        ["1_1", "2_1", "3_2", "4_1", "5_2", "6_2", "7_3", "8_1", "9_4"],
        ["1_2", "2_1", "3_1", "4_4", "5_1", "6_3", "7_2", "8_3", "9_3"],
        ["1_3", "2_2", "3_3", "4_2", "5_4", "6_4", "7_1", "8_4", "9_2"],
        ["1_4", "2_4", "3_4", "4_3", "5_3", "6_1", "7_4", "8_2", "9_1"]
    ]) {
        config.characters = characters;
        assert.ok(playMatch({players: 5, config}).winners.length > 0);
    }
});

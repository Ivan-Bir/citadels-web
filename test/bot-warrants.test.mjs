import {playMatch} from "../bot/tools/bot-match.mjs";
import {serverFactory} from "../bot/server-strategy.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import {createBotClient} from "../bot/client.mjs";
import {adaptiveFactories} from "../bot/strategies.mjs";
import {context} from "../bot/position.mjs";
import {defaultWeights} from "../bot/index.mjs";
import {plan} from "../bot/plans.mjs";
import {pendingWarrant, placeWarrants} from "../bot/warrants.mjs";
import {observeWarrants} from "../bot/memory.mjs";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";

const cards = line => line ? line.split(" ").map(support.district) : [];

// Only GameState knows the genuine token. A bot sees the same opening
// board in both runs and the other seat always elects to open the warrant
function play({city = "", magistrate = "", hand = "gold_mine palace cathedral fortress",
    marked = true, genuine = true, final = false, collectFirst = false} = {}) {
    const setup = api.getDefaultSetup(6);
    setup.characters = ["1_3", "2_3", "3_1", "4_1", "5_4", "6_4", "7_2", "8_3", "9_4"];
    const log = [];
    const client = createBotClient({userId: "host", send(event, ...args) {
        log.push([event, ...args]);
        game.userEvent("host", event, args);
    }}, adaptiveFactories[2](api));
    const {game} = support.createRoom(6, (target, event, data) => {
        if (event === "setup-error" || event === "message") assert.fail(data);
        if (target === "host" || target.has?.("host")) client.receive(event, data);
    });
    game.userEvent("host", "start-game", [setup.characters, setup.districts.unique, null, support.timer,
        setup.districts.basic, {rules: setup.rules, starting: setup.starting}]);
    const {room, state} = game;
    const marks = final ? ["2_3", "5_4", "6_4"] : ["6_4", "7_2", "9_4"];
    Object.assign(room, {phase: 2, currentCharacter: "6_4", currentPlayer: 0, turnId: 6, king: 2,
        roundNumber: final ? 9 : 1, tookResource: true, incomeAction: true, buildDistricts: 1,
        characterFace: ["8_3"], magistrated: marked ? marks : [], ender: final ? 2 : null});
    Object.assign(state, {currentIndCharacter: 6, characterRoles: {}, firstBuilding: false,
        trueMagistrated: !marked ? null : genuine ? "6_4" : marks.find(r => r !== "6_4")});
    const leader = final ? "palace castle manor church prison market docks" : "";
    for (const [i, id] of ["6_4", "1_3", "4_1", "2_3", "3_1", "5_4"].entries()) {
        state.characterRoles[id] = i;
        room.playerCharacter[i] = [id];
        room.playerDistricts[i] = cards([city, magistrate, leader][i]);
        room.playerGold[i] = i === 0 ? 6 : 0;
        Object.assign(state.players[i], {hand: cards(i === 0 ? hand : ""), character: [id],
            action: null, choose: null});
        room.playerHand[i] = state.players[i].hand.length;
    }
    game.refreshScoreDetails();
    if (collectFirst) game.userEvent("host", "take-income", [room.turnId]);
    game.userJoin({userId: "host", userName: "Player"});
    const round = room.roundNumber;
    const beforeReveal = [];
    let opened = false;
    for (let n = 0; n < 12 && room.phase && room.roundNumber === round; n++) {
        if (room.currentPlayer === 1) {
            opened = true;
            game.userEvent("player-1", "magistrate-open", ["yes"]);
        } else {
            assert.equal(room.currentPlayer, 0);
            assert.ok(client.act());
            if (!opened) beforeReveal.push(log.at(-1));
        }
    }
    assert.equal(room.phase, final ? 0 : 1);
    return {beforeReveal, opened, log, room};
}

test("Moneylender keeps the mine, but builds a district immune to a duplicate before income", () => {
    for (const genuine of [true, false]) {
        const pass = play({genuine});
        assert.deepEqual(pass.log.map(([event]) => event), ["take-income", "end-turn"]);
        assert.equal(pass.room.playerGold[0], 6);
        assert.equal(pass.room.playerHand[0], 4);
        const safe = play({genuine, magistrate: "market", hand: "gold_mine palace market fortress"});
        assert.deepEqual(safe.log[0], ["build", 2]);
        assert.equal(safe.opened, false);
        assert.equal(safe.room.playerScore[0], 3);
        assert.equal(safe.room.playerGold[0], 4);
    }
    assert.deepEqual(play({marked: false}).log[0], ["build", 0]);
});

test("a chance to win outranks a certain loss, but the Magistrate cannot be gifted a winning city", () => {
    for (const collectFirst of [true, false]) {
        const chase = {city: "tavern trading_post church manor prison barracks", hand: "gold_mine castle",
            magistrate: "castle", final: true, collectFirst};
        const bluff = play({...chase, genuine: false});
        const risk = play(chase);
        assert.deepEqual(bluff.beforeReveal, risk.beforeReveal);
        assert.deepEqual(bluff.log[0], ["build", 0]);
        assert.deepEqual(bluff.room.winnerPlayers, [0]);
        assert.equal(bluff.room.playerScore[0], 26);
        assert.deepEqual(risk.room.winnerPlayers, [2]);
        for (const red of ["barracks", "fortress"]) {
            const secure = play({city: "palace castle monastery " + red + " harbor town_hall",
                magistrate: "palace castle church prison market docks", hand: "gold_mine", final: true, collectFirst});
            assert.equal(secure.opened, false);
            assert.equal(secure.log.at(-1)[0], "end-turn");
            assert.deepEqual(secure.room.winnerPlayers, [0]);
        }
    }
});

function architect(magistrate = "market") {
    const setup = api.getDefaultSetup(4);
    setup.characters[0] = "1_3";
    setup.districts.unique.gold_mine = 1;
    const room = {roundNumber: 1, turnId: 2, phase: 2, king: 1, currentCharacter: "7_1", currentPlayer: 0,
        characterFace: [], characterInGame: setup.characters, playerCharacter: [["7_1"], ["1_3"], [0], [0]],
        playerDistricts: [[], cards(magistrate), [], []], playerHand: [2, 1, 2, 2], playerGold: [8, 2, 2, 2],
        playerScore: [0, 2, 0, 0], districtDeckCount: 40, districtDiscardCount: 0, citySize: 7,
        magistrated: ["7_1"], buildDistricts: 3, tookResource: true, roleHistory: {}};
    const player = {hand: cards("gold_mine market"), character: ["7_1"], action: null};
    return context(api, {room, player, slot: 0, setup, weights: defaultWeights});
}

function markedSpy(hand) {
    const setup = api.getDefaultSetup(6);
    Object.assign(setup.districts.unique, {great_wall: 1, forgery: 1, gold_mine: 1});
    setup.districts.basic.citadel = 1;
    setup.characters = ["1_3", "2_3", "3_1", "4_1", "5_4", "6_4", "7_2", "8_3", "9_4"];
    const room = {roundNumber: 1, turnId: 2, phase: 2, king: 1, currentCharacter: "2_3", currentPlayer: 0,
        characterFace: ["6_4"], characterInGame: setup.characters, playerCharacter: [["2_3"], ["1_3"], [0], [0], [0], [0]],
        playerDistricts: [[], cards("market"), [], [], [], []], playerHand: [6, 3, 4, 4, 4, 4],
        playerGold: [6, 2, 2, 2, 2, 0], playerScore: [0, 2, 0, 0, 0, 0], districtDeckCount: 61,
        districtDiscardCount: 0, citySize: 7, buildDistricts: 1, tookResource: true, roleHistory: {},
        magistrated: ["2_3", "4_1", "8_3"]};
    return {room, player: {hand: cards(hand), character: ["2_3"], action: null}, slot: 0, setup};
}

test("a marked opening Spy keeps a windfall for later when the other targets have no city income", () => {
    const view = markedSpy("barracks great_wall citadel prison forgery laboratory");
    const ctx = context(api, {...view, weights: defaultWeights});
    assert.deepEqual(plan(ctx).builds, ["prison"]);
    view.room.magistrated = [];
    assert.deepEqual(plan(ctx).builds, ["laboratory"]);
});

test("the Spy keeps a funded mine when every alternative is also an expensive opening gift", () => {
    const view = markedSpy("gold_mine fortress fortress cathedral cathedral palace");
    assert.equal(adaptiveFactories[2](api).decide(view).event, "end-turn");
    view.room.magistrated = [];
    const safe = adaptiveFactories[2](api).decide(view);
    assert.deepEqual([safe.event, safe.args], ["build", [0]]);
});

test("the King distinguishes a repeated genuine warrant from a repeated decoy", () => {
    const setup = api.getDefaultSetup(6);
    setup.districts.unique.gold_mine = 1;
    setup.characters = ["1_3", "2_3", "3_1", "4_1", "5_4", "6_4", "7_2", "8_3", "9_4"];
    const marks = ["2_3", "4_1", "6_4"];
    const room = {roundNumber: 3, turnId: 15, phase: 2, king: 0, currentCharacter: "4_1", currentPlayer: 0,
        characterFace: ["7_2"], characterInGame: setup.characters, playerCharacter: [["4_1"], ["1_3"], ["2_3"], [0], [0], [0]],
        playerDistricts: [[], cards("market church"), [], [], [], []], playerHand: [4, 2, 4, 4, 4, 4],
        playerGold: [6, 2, 2, 2, 2, 0], playerScore: [0, 4, 0, 0, 0, 0], districtDeckCount: 55,
        districtDiscardCount: 0, citySize: 7, buildDistricts: 1, tookResource: true,
        roleHistory: {"1_3": {round: 3, actions: [{type: "warrants", roles: marks}]}}, magistrated: marks};
    const player = {hand: cards("gold_mine palace cathedral fortress"), character: ["4_1"], action: null};
    const choose = (target, slot = 1, rounds = [1, 2]) => {
        const captures = rounds.map(round => ({round, target, marks}));
        return adaptiveFactories[2](api).decide({room, player, slot: 0, setup, warrantHistory: {[slot]: {captures}}});
    };
    assert.equal(choose("4_1").event, "end-turn");
    assert.equal(choose("4_1", 2).event, "build");
    const decoy = choose("6_4");
    assert.deepEqual([decoy.event, decoy.args], ["build", [0]]);
    // The first confiscation on the King might set up a switch to the
    // Moneylender. Only repeated evidence justifies exposing the mine
    room.currentCharacter = "6_4";
    room.playerCharacter[0] = player.character = ["6_4"];
    room.playerCharacter[3] = ["4_1"];
    room.king = 3;
    assert.equal(choose("4_1", 1, [2]).event, "end-turn");
    assert.equal(choose("4_1").event, "build");
});

test("a protected first build clears the risk for the next build even when the token remains visible", () => {
    const ctx = architect();
    assert.deepEqual(plan(ctx).builds, ["market", "gold_mine"]);
    ctx.setup.rules.magistrateOverLimit = true;
    const decoy = plan(ctx);
    assert.deepEqual(decoy.builds, ["market", "gold_mine"]);
    assert.ok(decoy.warrant.chance > 0);
    ctx.player.hand.pop();
    assert.equal(plan(ctx), null);
    const history = ctx.room.roleHistory["7_1"] = {round: 1, actions: [], builds: [], districts: []};
    history.builds.push({district: "market", framework: true});
    assert.ok(pendingWarrant(ctx, "7_1"));
    history.builds.push({district: "necropolis"});
    history.districts.push({district: "necropolis"});
    assert.ok(pendingWarrant(ctx, "7_1"));
    history.builds.push({district: "stable"});
    assert.equal(pendingWarrant(ctx, "7_1"), undefined);
    assert.ok(plan(ctx).builds.includes("gold_mine"));
});

test("the Architect tests a warrant with the same first card and spends only an actual refund", () => {
    for (const genuine of [true, false]) {
        const setup = api.getDefaultSetup(4);
        setup.characters[0] = "1_3";
        setup.districts.unique.gold_mine = 1;
        const moves = [];
        const agent = adaptiveFactories[2](api);
        const client = createBotClient({userId: "host", send(event, ...args) {
            game.userEvent("host", event, args);
        }}, {decide(view) {
            const move = agent.decide(view);
            moves.push(move);
            return move;
        }});
        const {game} = support.createRoom(4, (target, event, data) => {
            if (event === "setup-error" || event === "message") assert.fail(data);
            if (target === "host" || target.has?.("host")) client.receive(event, data);
        });
        game.userEvent("host", "start-game", [setup.characters, setup.districts.unique, null, support.timer,
            setup.districts.basic, {rules: setup.rules, starting: setup.starting}]);
        const {room, state} = game;
        Object.assign(room, {roundNumber: 2, turnId: 7, phase: 2, king: 2, currentCharacter: "7_1",
            currentPlayer: 0, characterFace: ["2_1", "3_1"], magistrated: ["5_1", "7_1", "8_1"],
            buildDistricts: 3, tookResource: true, incomeAction: false, roleHistory: {}});
        Object.assign(state, {currentIndCharacter: 6, characterRoles: {}, firstBuilding: false,
            trueMagistrated: genuine ? "7_1" : "8_1"});
        for (const [i, id] of ["7_1", "1_3", "4_1", "5_1"].entries()) {
            state.characterRoles[id] = i;
            room.playerCharacter[i] = [id];
            room.playerDistricts[i] = cards(["", "market", "church", "manor"][i]);
            room.playerGold[i] = i ? 2 : 6;
            Object.assign(state.players[i], {hand: cards(i ? "castle" : "gold_mine temple"),
                character: [id], action: null, choose: null});
            room.playerHand[i] = state.players[i].hand.length;
        }
        game.refreshScoreDetails();
        game.userJoin({userId: "host", userName: "Player"});
        assert.ok(client.act());
        assert.deepEqual(moves[0].builds, ["temple"]);
        assert.deepEqual(moves[0].afterConfiscation.builds, ["gold_mine"]);
        assert.equal(room.currentPlayer, 1);
        assert.equal(room.playerGold[0], 5);
        game.userEvent("player-1", "magistrate-open", [genuine ? "yes" : "no"]);
        assert.equal(room.buildDistricts, 2);
        assert.equal(room.playerGold[0], genuine ? 6 : 5);
        assert.ok(client.act());
        assert.equal(moves[1].event, genuine ? "build" : "end-turn");
        assert.deepEqual(room.playerDistricts[0].map(c => c.type), [genuine ? "gold_mine" : "temple"]);
        assert.equal(room.playerGold[0], genuine ? 0 : 5);
    }
});

test("a refund does not restore a build slot or the Bandit's share", () => {
    const ctx = architect("church");
    ctx.me.gold = ctx.room.playerGold[0] = 6;
    const available = plan(ctx);
    assert.deepEqual(available.builds, ["market"]);
    assert.deepEqual(available.warrant.recovery.builds, ["gold_mine"]);
    assert.equal(plan(ctx, 6, "7_1", 1), null);
    ctx.room.banditShareSlot = 0;
    assert.equal(plan(ctx), null);
});

test("the Architect can probe cheaply even when a more expensive probe unlocks the same card", () => {
    const ctx = architect("church");
    ctx.player.hand = cards("observatory market docks palace castle");
    ctx.me.cards = ctx.room.playerHand[0] = ctx.player.hand.length;
    ctx.me.gold = ctx.room.playerGold[0] = 4;
    ctx.room.magistrated = ["7_1", "8_1"];
    const best = plan(ctx);
    assert.deepEqual(best.builds, ["market"]);
    assert.deepEqual(best.warrant.recovery.builds, ["observatory"]);
    assert.equal(best.warrant.recovery.gold, 0);
    assert.equal(best.gold, 2);
});

test("a confiscated Factory cannot discount the next district", () => {
    const ctx = architect("church");
    ctx.player.hand = cards("factory gold_mine");
    ctx.me.gold = ctx.room.playerGold[0] = 5;
    assert.equal(plan(ctx), null);
});

function closingArchitect(cities, scores, hand, gold, ender) {
    const setup = api.getDefaultSetup(4);
    setup.characters[0] = "1_3";
    setup.districts.unique.gold_mine = 1;
    const player = {hand: cards(hand), character: ["7_1"], action: null};
    const room = {roundNumber: 8, turnId: 32, phase: 2, king: 2, currentCharacter: "7_1", currentPlayer: 0,
        characterFace: ["2_1", "3_1"], characterInGame: setup.characters, playerCharacter: [["7_1"], ["1_3"], ["4_1"], ["5_1"]],
        playerDistricts: cities.map(cards), playerHand: [player.hand.length, 3, 2, 2], playerGold: [gold, 2, 2, 2],
        playerScore: scores, districtDeckCount: 25, districtDiscardCount: 4, citySize: 7,
        magistrated: ["7_1"], buildDistricts: 3, tookResource: true, roleHistory: {}, ender};
    return adaptiveFactories[2](api).decide({room, player, slot: 0, setup});
}

test("a profitable second build cannot justify completing the Magistrate's winning city", () => {
    const move = closingArchitect(["church tavern prison barracks manor", "palace castle manor monastery market fortress",
        "church", "manor"], [11, 22, 2, 3], "gold_mine temple", 6, null);
    assert.equal(move.event, "end-turn");
});

test("a protected opener survives pruning when three builds are needed to win", () => {
    const move = closingArchitect(["castle manor market prison barracks", "temple",
        "church monastery cathedral temple manor castle trading_post", "manor"], [14, 1, 24, 3],
        "watchtower temple harbor docks", 10, 2);
    assert.equal(move.builds[0], "temple");
    assert.deepEqual(move.builds.slice(1).sort(), ["docks", "harbor"]);
    assert.equal(move.score, 24);
});

test("warrant appeal ignores the order of tokens and excludes impossible confiscations", () => {
    const ctx = architect();
    ctx.room.magistrated = ["5_1", "6_1", "7_1"];
    const before = pendingWarrant(ctx, "7_1").chance;
    ctx.room.magistrated.reverse();
    assert.equal(pendingWarrant(ctx, "7_1").chance, before);
    ctx.room.magistrated = ["7_1"];
    assert.ok(pendingWarrant(ctx, "7_1").chance > before);
    ctx.room.playerCharacter[1] = [0];
    ctx.room.playerCharacter[0].push("1_3");
    assert.equal(pendingWarrant(ctx, "7_1"), undefined);
});

test("a funded pass and an exposed district are different public responses to a warrant", () => {
    const before = {stateRevision: 35, phase: 2, turnId: 8, roundNumber: 2, currentCharacter: "4_1",
        playerSlots: ["me", "crown", "magistrate", "fourth"], currentPlayer: 1,
        playerCharacter: [[0], ["4_1"], ["1_3"], [0]], playerGold: [2, 5, 2, 4], playerHand: [2, 3, 4, 2],
        tookResource: true, buildDistricts: 1, magistrated: ["4_1", "6_4", "8_3"]};
    const after = {...before, stateRevision: 36, currentPlayer: 3, currentCharacter: "6_4", turnId: 9};
    const passed = observeWarrants({}, before, after, 0);
    assert.deepEqual(passed, {1: {passes: 1, builds: 0}});
    const offered = {...before, stateRevision: 36, currentPlayer: 2, targetSlot: 1};
    assert.deepEqual(observeWarrants({}, before, offered, 0), {1: {passes: 0, builds: 1}});
    for (const change of [{magistrated: []}, {buildingBan: true}, {buildDistricts: 0}, {tookResource: false},
        {playerHand: [2, 0, 4, 2]}, {playerGold: [2, 1, 2, 4]}, {roleHistory: {"4_1": {builds: [{}]}}}])
        assert.deepEqual(observeWarrants({}, {...before, ...change}, after, 0), {});
    assert.deepEqual(observeWarrants(passed, after, {...after, stateRevision: 39}, 0), {});
    assert.deepEqual(observeWarrants(passed, after, {...after, stateRevision: 37,
        playerSlots: after.playerSlots.with(1, "new")}, 0), {});
});

test("only a public confiscation teaches a target, once for the actual Magistrate", () => {
    const marks = ["2_3", "4_1", "8_3"];
    const table = {phase: 2, roundNumber: 2, playerSlots: ["me", "first", "second", "other"],
        currentCharacter: "4_1", currentPlayer: 0, playerCharacter: [["4_1"], ["2_3"], ["1_3"], [0]],
        magistrated: marks.slice(1)};
    const issued = {type: "warrants", roles: marks};
    const taken = {type: "confiscate", roles: ["4_1"], district: "market"};
    const state = (stateRevision, actions, changes) => ({...table, stateRevision,
        roleHistory: {"1_3": {round: 2, actor: "second", actorSlot: 2, actions}}, ...changes});
    const before = state(3, [issued], {magistrated: marks});
    const offered = state(4, [issued], {targetSlot: 0, currentPlayer: 2});
    const declined = state(5, [issued], {magistrated: ["8_3"]});
    const after = state(5, [issued, taken], {magistrated: []});
    const later = {...after, stateRevision: 6};
    const draft = {...later, stateRevision: 7, phase: 1, roundNumber: 3};
    const unknown = observeWarrants({}, before, offered, 0);
    assert.deepEqual(unknown, {});
    assert.deepEqual(observeWarrants(unknown, offered, declined, 0), {});
    const known = observeWarrants(unknown, offered, after, 0);
    assert.deepEqual(known, {2: {captures: [{round: 2, target: "4_1", marks}]}});
    assert.deepEqual(observeWarrants(known, after, later, 0), known);
    assert.deepEqual(observeWarrants(known, later, draft, 0), known);
    assert.deepEqual(observeWarrants(known, after, {...later, playerSlots: table.playerSlots.with(2, "new")}, 0), {});
});

function warrantTable() {
    const ctx = {closest: 5, setup: {starting: {gold: 2}}, room: {roundNumber: 2},
        player: {hand: cards("castle market")}};
    const target = (role, slot, score) => ({role, score, holders: [{slot, share: 1, contribution: score}]});
    const ranked = [target("6_4", 1, 6), target("4_1", 2, 4), target("8_3", 3, 3), target("3_1", 4, 2)];
    return {ctx, ranked, place: () => placeWarrants(ctx, ranked)};
}

test("a wealthy decoy can protect a different genuine warrant, until the victim keeps building", () => {
    const {ctx, ranked, place} = warrantTable();
    ctx.warrantHistory = {1: {passes: 5}, 2: {passes: 7}, 3: {builds: 5}};
    const decoy = place();
    assert.equal(decoy[0].role, "8_3");
    assert.ok(decoy.slice(1, 3).some(t => t.role === "6_4"));
    ctx.warrantHistory = {1: {builds: 7}, 2: {passes: 5}, 3: {passes: 7}};
    const trusted = place();
    assert.equal(trusted[0].role, "6_4");
    // Independent predictions after the Theater cannot double the payoff
    ranked[0].holders.push({...ranked[0].holders[0], slot: 4});
    ctx.warrantHistory[4] = ctx.warrantHistory[1];
    assert.equal(place()[0].forecastValue, trusted[0].forecastValue);
});

test("the same public triple can hide different targets, but a decisive warrant takes priority", () => {
    const {ctx, ranked, place} = warrantTable();
    const sample = () => ["castle", "manor", "church", "palace", "market", "barracks"].map(type => {
        ctx.player.hand = cards(type + " market");
        const picks = place().slice(0, 3).map(t => t.role);
        assert.equal(new Set(picks).size, 3);
        assert.deepEqual(place().slice(0, 3).map(t => t.role), picks);
        return picks;
    });
    const open = sample();
    assert.equal(new Set(open.map(ids => ids.toSorted().join())).size, 1);
    assert.ok(new Set(open.map(ids => ids[0])).size > 1);
    ctx.closest = 1;
    ranked[0].holders[0].ready = true;
    assert.ok(sample().every(ids => ids[0] === "6_4"));
});

test("a Navigator can receive a decoy but never the genuine warrant, including a predicted duel attack", () => {
    const config = api.getDefaultSetup(2);
    config.characters[0] = "1_3";
    config.characters[6] = "7_2";
    let decoys = 0, calls = 0;
    for (const seed of [1, 13, 38]) {
        playMatch({players: 2, config, seed, factories: [serverFactory, serverFactory], onDecision(move) {
            if (move.event !== "magistrate-character") return;
            calls++;
            assert.equal(new Set(move.args).size, 3);
            assert.notEqual(move.args[0], "7_2");
            if (move.args.includes("7_2")) decoys++;
        }});
    }
    assert.ok(calls > 0 && decoys > 0);
});

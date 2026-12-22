import test from "node:test";
import assert from "node:assert/strict";
import {sendDemoState} from "../bot/tools/bot-demo-view.mjs";
import {demoRoom} from "../bot/tools/bot-demo-room.mjs";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {botPreset, secondLine} from "../bot/tools/bot-preset.mjs";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";

function fixture() {
    const room = {hostId: "host", phase: 1, spectators: new Set(["host", "other"]),
        onlinePlayers: new Set(["host", "other", "bot"]), playerSlots: ["bot", "human"],
        playerCharacter: [[0], [0]]};
    const state = {discarded: ["3_1"], characterDeck: ["7_1"], players: {
        0: {hand: [{type: "church", instanceId: "private"}, {type: "church"}], character: ["2_1"]},
        1: {hand: [{type: "market"}], character: ["1_1"]}
    }};
    const clients = new Map([["bot", {}]]);
    const sent = new Map();
    const channel = {send(target, event, data) {
        for (const id of typeof target === "string" ? [target] : target) sent.set(id, data);
    }};
    const send = () => sendDemoState(channel, {room, state}, clients, new Set(["host", "other"]), room);
    return {room, state, clients, sent, send};
}

test("only the observing demo host sees bot hands, hidden roles and the face-down discard", () => {
    const {room, state, sent, send} = fixture();
    send();
    assert.deepEqual(sent.get("host").demoView, {hands: {0: ["church", "church"]}, roles: {0: ["2_1"]}, hiddenDiscard: "3_1"});
    assert.equal(sent.get("other").demoView, undefined);
    assert.equal(room.demoView, undefined);
    state.discarded = ["8_1"];
    state.players[0].hand.length = 0;
    room.playerCharacter[0] = [];
    send();
    assert.deepEqual(sent.get("host").demoView, {hands: {0: []}, roles: {0: []}, hiddenDiscard: "8_1"});
});

test("only the demo host with dev info sees a genuine outstanding blackmail token", () => {
    const {room, state, clients, sent, send} = fixture();
    state.trueBlackmailed = "6_2";
    room.blackmailed = ["4_2", "6_2"];
    send();
    assert.equal(sent.get("host").demoView.trueBlackmailed, "6_2");
    assert.equal(sent.get("other").demoView, undefined);
    assert.equal(room.trueBlackmailed, undefined);
    const channel = {send(target, event, data) {assert.equal(data.demoView, undefined);}};
    sendDemoState(channel, {room, state}, clients, new Set(["host"]), room, {showInfo: false});
    room.blackmailed = ["4_2"];
    send();
    assert.equal(sent.get("host").demoView.trueBlackmailed, undefined);
});

test("demo dev info shows just the cards rejected this round, including duplicates and Scholar discards", async () => {
    const status = {phase: "waiting", steps: 0, delay: 1000};
    const Room = demoRoom(support.createRoom(0).game.constructor, {practice: false, paused: true,
        roomId: "test", preset: botPreset(), status});
    const views = {};
    const game = new Room("host", {roomId: "test"}, {send(target, event, data) {
        if (event !== "state") return;
        for (const id of typeof target === "string" ? [target] : target) views[id] = data;
    }}, {games: {citadels: {id: "test"}}});
    game.userJoin({userId: "host", userName: "Host"});
    await Promise.resolve();
    game.userJoin({userId: "other", userName: "Other"});
    const {room, state} = game;
    const player = state.players[0];
    const choose = (event, types) => {
        Object.assign(room, {phase: 3, currentPlayer: 0, currentCharacter: "7_3", turnId: 1});
        Object.assign(player, {action: event === "scholar-response" ? event : null, chooseSource: "districtDeck",
            choose: types.map(support.district)});
        game.userEvent("bot-0", event, [1]);
    };
    choose("scholar-response", ["temple", "castle", "temple", "church", "market", "palace", "manor"]);
    const rejected = ["temple", "temple", "church", "market", "palace", "manor"];
    assert.deepEqual(views.host.demoView.choiceDiscards, {0: rejected});
    assert.equal(views.other.demoView, undefined);
    assert.equal(room.choiceDiscards, undefined);
    assert.equal(status.choiceDiscards, undefined);
    game.userEvent("host", "demo-info", [false]);
    choose("take-card", ["market", "tavern"]);
    assert.equal(views.host.demoView, undefined);
    game.userEvent("host", "demo-info", [true]);
    assert.deepEqual(views.host.demoView.choiceDiscards, {0: [...rejected, "market"]});
    room.roundNumber++;
    game.userEvent("host", "demo-info", [true]);
    assert.equal(views.host.demoView.choiceDiscards, undefined);
});

test("demo labels follow the current assignment and disappear on reveal without shifting indexes", () => {
    const {room, state, sent, send} = fixture();
    room.playerCharacter[0] = ["2_1", 0];
    state.players[0].character = ["2_1", "7_1"];
    send();
    assert.deepEqual(sent.get("host").demoView.roles[0], [null, "7_1"]);
    state.players[0].character[1] = "6_1";
    send();
    assert.deepEqual(sent.get("host").demoView.roles[0], [null, "6_1"]);
    room.playerCharacter[0][1] = "6_1";
    send();
    assert.deepEqual(sent.get("host").demoView.roles[0], [null, null]);
});

test("demo inspection stops when the host plays, the host changes or the match ends", () => {
    const {room, sent, send} = fixture();
    room.playerSlots[1] = "host";
    send();
    assert.equal(sent.get("host").demoView, undefined);
    room.hostId = "other";
    send();
    assert.equal(sent.get("host").demoView, undefined);
    assert.ok(sent.get("other").demoView);
    room.phase = 0;
    send();
    assert.equal(sent.get("other").demoView, undefined);
});

test("the exported second-line setup reaches the paused demo without any extra districts", async () => {
    const path = fileURLToPath(new URL("../bot/setup-second-line.json", import.meta.url));
    const preset = botPreset(["--setup", path, "--triple-arsenal-chest"]);
    assert.throws(() => botPreset(["--setup", "--paused"]), /--setup/);
    assert.deepEqual(api.getStartErrors(preset, 5), []);
    const status = {phase: "waiting", delay: 1000, steps: 0};
    const Room = demoRoom(support.createRoom(0).game.constructor, {practice: false, botCount: 5,
        paused: true, roomId: "test", preset, status});
    const game = new Room("viewer", {roomId: "test"}, {send() {}}, {games: {citadels: {id: "test"}}});
    game.userJoin({userId: "viewer", userName: "Viewer"});
    await Promise.resolve();
    assert.equal(status.phase, "paused");
    assert.equal(status.initialDeckCount, 61);
    assert.equal(status.preventRepeatedRandomDiscard, true);
    assert.deepEqual(game.room.gameSetup.characters, secondLine);
    assert.deepEqual(game.room.gameSetup.districts, preset.districts);
    assert.deepEqual(game.room.gameSetup.starting, preset.starting);
    assert.deepEqual(game.room.gameSetup.rules, preset.rules);
    assert.equal(status.unique.old_chest, undefined);
    assert.equal(status.unique.arsenal, undefined);
    for (const {hand} of Object.values(game.state.players)) {
        assert.equal(hand.length, 4);
        assert.equal(hand.filter(c => c.kind === 9).length, 1);
    }
});

test("eight demo bots leave the host observing and return the random discard only on pick eight", async t => {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const status = {phase: "waiting", delay: 1000, steps: 0};
    const preset = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    Object.assign(preset.districts.unique, {arsenal: 3, old_chest: 3});
    preset.rules.preventRepeatedRandomDiscard = true;
    const Room = demoRoom(support.createRoom(0).game.constructor, {practice: false, botCount: 8,
        paused: false, roomId: "test", preset, status});
    let observer;
    const game = new Room("viewer", {roomId: "test"}, {send(target, event, data) {
        if (event === "state" && target === "viewer") observer = data;
    }}, {games: {citadels: {id: "test"}}});
    game.userJoin({userId: "viewer", userName: "Viewer"});
    await Promise.resolve();
    assert.ok(game.room.spectators.has("viewer"));
    assert.equal(status.initialDeckCount, 68);
    assert.deepEqual(game.room.playerSlots.map(id => game.room.playerNames[id]),
        [..."АБВГДЕЖЗ"].map(letter => "Бот " + letter));
    assert.equal(Object.keys(observer.demoView.hands).length, 8);
    const hidden = observer.demoView.hiddenDiscard;
    assert.ok(preset.characters.includes(hidden));
    for (const size of [8, 7, 6, 5, 4, 3, 2]) {
        const {choose} = game.state.players[game.room.currentPlayer];
        assert.equal(choose.length, size);
        assert.ok(!choose.includes(hidden));
        t.mock.timers.tick(1000);
    }
    const last = game.state.players[game.room.currentPlayer].choose;
    assert.equal(last.length, 2);
    assert.ok(last.includes(hidden));
    assert.equal(observer.demoView.hiddenDiscard, hidden);
    t.mock.timers.tick(1000);
    assert.equal(game.room.phase, 2);
    assert.equal(observer.demoView.hiddenDiscard, hidden);
    assert.equal(status.steps, 8);
});

for (const botCount of [4, 5])
test(`practice with ${botCount} bots waits for the human, hides bot details and resumes after a human pick`, async t => {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const status = {phase: "waiting", delay: 1000, steps: 0};
    const preset = api.parseSetup(readFileSync(new URL("../bot/setup-v1.json", import.meta.url), "utf8"));
    preset.rules.preventRepeatedRandomDiscard = botCount === 5;
    const Room = demoRoom(support.createRoom(0).game.constructor, {practice: true, botCount, paused: false,
        roomId: "test", preset, status});
    const states = new Map();
    const game = new Room("human", {roomId: "test"}, {send(target, event, payload) {
        if (event !== "state") return;
        for (const id of typeof target === "string" ? [target] : target) states.set(id, payload);
    }}, {games: {citadels: {id: "test"}}});
    const join = userId => game.userJoin({userId, userName: userId});
    join("human");
    await Promise.resolve();
    assert.deepEqual(game.room.playerSlots.slice(0, 5), ["bot-0", "bot-1", "bot-2", "bot-3", "human"]);
    assert.equal(game.room.districtDeckCount, 96 - 4 * (botCount + 1));
    assert.equal(status.players, botCount + 1);
    assert.equal(game.state.gameRules.preventRepeatedRandomDiscard, botCount === 5);
    assert.equal(game.room.characterFace.length, 6 - botCount);
    if (botCount === 5) assert.equal(game.room.playerNames[game.room.playerSlots[5]], "Бот Д");
    assert.equal(game.room.timerSettings.enabled, false);
    for (let n = 0; n < 5 && status.phase === "playing"; n++) t.mock.timers.tick(1000);
    assert.equal(status.phase, "player");
    assert.equal(game.room.currentPlayer, 4);
    const hand = structuredClone(game.state.players[4].hand);
    assert.equal(hand.length, 4);
    game.userLeft("human");
    join("human");
    join("other");
    const revision = game.room.stateRevision;
    assert.equal(states.get("human").canToggleDemoView, true);
    assert.equal(states.get("human").demoView, undefined);
    game.userEvent("other", "demo-info", [true]);
    assert.equal(states.get("other").demoView, undefined);
    game.userEvent("human", "demo-info", [true]);
    const details = states.get("human").demoView;
    assert.deepEqual(Object.keys(details.hands), botCount === 5 ? ["0", "1", "2", "3", "5"] : ["0", "1", "2", "3"]);
    assert.equal(details.hiddenDiscard, game.state.discarded[0]);
    assert.equal(details.roles[4], undefined);
    assert.equal(game.room.demoView, undefined);
    game.userEvent("human", "demo-info", [false]);
    assert.equal(states.get("human").demoView, undefined);
    t.mock.timers.tick(60000);
    assert.equal(game.room.stateRevision, revision);
    assert.deepEqual(game.state.players[4].hand, hand);
    game.userEvent("human", "take-character", [0]);
    assert.equal(game.state.players[4].character.length, 1);
    const afterPick = game.room.stateRevision;
    t.mock.timers.tick(1000);
    if (game.room.stateRevision === afterPick) assert.equal(game.room.currentPlayer, 4);
    else assert.ok(game.room.stateRevision > afterPick);
    assert.notEqual(status.phase, "stalled");
});

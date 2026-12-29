import test from "node:test";
import assert from "node:assert/strict";
import {setImmediate as settle} from "node:timers/promises";
import {fileURLToPath} from "node:url";
import support from "../test-support/game.cjs";
import api from "../public/setup.js";
import {botPreset, secondLine} from "../bot/tools/bot-preset.mjs";
import {adaptive, adaptiveFactories} from "../bot/strategies.mjs";
import {hostedRoom} from "../test-support/bot-host.mjs";

const send = (game, event, ...args) => game.userEvent("host", event, args);
function observeProfile(t) {
    const profile = adaptive.findIndex(({id}) => id === "late_tempo");
    const original = adaptiveFactories[profile];
    t.after(() => { adaptiveFactories[profile] = original; });
    return adaptiveFactories[profile] = t.mock.fn(original);
}

function lobby(count = 0) {
    const result = hostedRoom(0);
    result.game.userJoin({userId: "host", userName: "Host"});
    for (let i = 0; i < count; i++) send(result.game, "add-bot");
    return result;
}

function start(game) {
    const {districts} = botPreset();
    const characters = ["1_4", "2_4", "3_4", "4_4", "5_4", "6_4", "7_3", "8_4", "9_1"];
    send(game, "start-game", characters, districts.unique, null, support.timer, districts.basic);
    assert.equal(game.room.phase, 1);
}

test("only the host changes the lobby bot count and humans keep their seats", () => {
    const {game} = lobby();
    const {room} = game;
    send(game, "players-join", 2);
    game.userEvent("other", "add-bot", []);
    assert.deepEqual(room.botIds, []);
    for (let i = 0; i < 9; i++) send(game, "add-bot");
    assert.equal(room.botIds.length, 7);
    assert.equal(room.playerSlots[2], "host");
    assert.equal(new Set(room.playerSlots).size, 8);
    assert.equal(game.getPlayerCount(), 1);
    assert.equal(game.getActivePlayerCount(), 1);
    assert.equal(room.spectators.size, 0);
    const bot = room.botIds.at(-1);
    game.userEvent("other", "remove-bot", []);
    game.userEvent("other", "remove-player", [bot]);
    send(game, "give-host", bot);
    assert.equal(room.hostId, "host");
    assert.equal(room.botIds.length, 7);
    send(game, "remove-bot");
    assert.equal(room.playerSlots[7], null);
    assert.ok(!Object.hasOwn(room.playerNames, bot));
    assert.equal(room.spectators.size, 0);
    for (let i = 0; i < 8; i++) send(game, "remove-bot");
    assert.deepEqual(room.playerSlots.filter(Boolean), ["host"]);
});

test("each active name group fills eight seats without repeats and survives a snapshot", t => {
    let roll;
    t.mock.method(Math, "random", () => roll);
    const groups = [0, 1, 2, 4, 5, 6, 7, 8, 9];
    const firstNames = new Set();
    for (const [index, group] of groups.entries()) {
        roll = (index + .5) / groups.length;
        const {game} = lobby(8);
        assert.equal(game.state.botNameGroup, group);
        const names = game.room.botIds.map(id => game.room.playerNames[id]);
        assert.equal(new Set(names).size, 8);
        firstNames.add(names[0]);
        send(game, "remove-bot");
        const {game: restored} = support.createRoom(0);
        restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
        send(restored, "add-bot");
        assert.deepEqual(restored.room.botIds.map(id => restored.room.playerNames[id]), names);
        assert.equal(new Set(restored.room.botIds).size, 8);
    }
    assert.equal(firstNames.size, groups.length);
});

test("a retired name group is replaced only for new bots in restored rooms", t => {
    t.mock.method(Math, "random", () => 0);
    const saved = JSON.parse(JSON.stringify(lobby(1).game.getSnapshot()));
    saved.state.botNameGroup = 3;
    const first = saved.room.botIds[0];
    saved.room.playerNames[first] = "Злопамятность";
    const {game} = support.createRoom(0);
    game.setSnapshot(saved);
    send(game, "add-bot");
    send(game, "add-bot");
    assert.equal(game.state.botNameGroup, 0);
    assert.deepEqual(game.room.botIds.map(id => game.room.playerNames[id]), ["Злопамятность", "Wine", "Beer"]);
});

test("a bot inherits only an existing vacant seat, then yields its hand and pending choice to a human", async t => {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const factory = observeProfile(t);
    const {game, messages} = lobby(5);
    const {room, state} = game;
    start(game);
    await settle();
    assert.equal(factory.mock.callCount(), 1);
    assert.equal(messages.filter(m => m.event === "bot-task").length, 1);
    const slot = room.currentPlayer, id = room.playerSlots[slot], original = state.players[slot];
    const hand = structuredClone(original.hand);
    const offer = [...original.choose];
    send(game, "remove-bot");
    send(game, "skip-empty-turn", slot, room.stateRevision);
    send(game, "remove-empty-slot", slot, room.stateRevision);
    send(game, "add-bot", slot, room.stateRevision);
    send(game, "add-bot", 7, room.stateRevision);
    game.userEvent(id, "take-character", [0]);
    assert.equal(room.playerSlots[slot], id);
    assert.equal(room.playerSlots[7], null);
    assert.equal(room.currentPlayer, slot);
    assert.equal(room.botIds.length, 5);
    send(game, "remove-player", id);
    assert.equal(room.playerSlots[slot], null);
    assert.ok(!room.spectators.has(id));
    game.userEvent("other", "add-bot", [slot, room.stateRevision]);
    send(game, "add-bot", slot, room.stateRevision - 1);
    assert.equal(room.playerSlots[slot], null);
    send(game, "add-bot", slot, room.stateRevision);
    const replacement = room.playerSlots[slot];
    assert.ok(room.botIds.includes(replacement));
    assert.notEqual(replacement, id);
    assert.equal(state.players[slot], original);
    assert.deepEqual(original.hand, hand);
    assert.deepEqual(original.choose, offer);
    await settle();
    assert.equal(factory.mock.callCount(), 1);
    assert.equal(messages.filter(m => m.event === "bot-task").length, 2);
    send(game, "remove-player", replacement);
    send(game, "toggle-lock");
    messages.length = 0;
    send(game, "players-join", slot);
    assert.deepEqual(messages.find(m => m.event === "player-state" && m.target === "host").data.hand, hand);
    t.mock.timers.tick(2000);
    assert.equal(room.currentPlayer, slot);
    assert.deepEqual(original.choose, offer);
    send(game, "take-character", 0);
    assert.notEqual(room.currentPlayer, slot);
    send(game, "abort-game");
});

test("a full setup overrides preset modifiers and reaches the ordinary bot table unchanged", () => {
    const path = fileURLToPath(new URL("../bot/setup-second-line.json", import.meta.url));
    const preset = botPreset(["--setup", path, "--triple-arsenal-chest"]);
    assert.throws(() => botPreset(["--setup", "--expert"]), /--setup/);
    const {game} = lobby(5);
    const {characters, districts, starting, rules} = preset;
    send(game, "start-game", characters, districts.unique, null, support.timer, districts.basic, {starting, rules});
    assert.equal(game.room.phase, 1);
    assert.equal(game.room.districtDeckCount, 61);
    assert.deepEqual(game.room.gameSetup.characters, secondLine);
    assert.deepEqual(game.room.gameSetup.districts, districts);
    assert.deepEqual(game.room.gameSetup.starting, starting);
    assert.deepEqual(game.room.gameSetup.rules, rules);
    assert.equal(districts.unique.old_chest, undefined);
    assert.equal(districts.unique.arsenal, undefined);
    for (const {hand} of Object.values(game.state.players)) {
        assert.equal(hand.length, 4);
        assert.equal(hand.filter(c => c.kind === 9).length, 1);
    }
    send(game, "abort-game");
});

test("only the eighth bot receives the face-down discard and the host sees no choices in player-state", async t => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const {game, messages} = lobby(8);
    start(game);
    const {room, state} = game;
    const hidden = state.discarded[0];
    assert.ok(room.characterInGame.includes(hidden));
    for (let pick = 0; pick < 8; pick++) {
        await settle();
        const {choose} = state.players[room.currentPlayer];
        assert.equal(choose.length, Math.max(2, 8 - pick));
        assert.equal(choose.includes(hidden), pick === 7);
        t.mock.timers.tick(1500);
    }
    assert.equal(room.phase, 2);
    for (const {event, data} of messages) {
        if (event === "player-state") assert.deepEqual(data, {});
        if (event === "state") assert.ok(!data.players && !data.discarded && !data.characterDeck);
    }
    send(game, "abort-game");
});

test("bots finish a restored game through private seat messages and never receive human achievements", async t => {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const factory = observeProfile(t);
    let seed = 311;
    t.mock.method(Math, "random", () => (seed = seed * 16807 % 2147483647) / 2147483647);
    const {game} = lobby(6);
    start(game);
    await settle();
    t.mock.timers.tick(1500);
    assert.equal(Object.keys(game.state.characterRoles).length, 1);
    const snapshot = JSON.parse(JSON.stringify(game.getSnapshot()));
    const obsolete = {testMode: true, demoView: {hands: {0: ["castle"]}}, canToggleDemoView: true, demoPaused: true};
    Object.assign(snapshot.room, obsolete);
    send(game, "abort-game");
    const {game: restored, messages, achievements} = hostedRoom(0);
    restored.setSnapshot(snapshot);
    const {room} = restored;
    for (const key of Object.keys(obsolete)) assert.ok(!Object.hasOwn(room, key));
    restored.userJoin({userId: "host", userName: "Host"});
    for (let step = 0; room.phase && step < 1000; step++) {
        await settle();
        t.mock.timers.tick(1500);
    }
    assert.equal(room.gameEndReason, "completed");
    assert.equal(factory.mock.callCount(), 2);
    assert.equal(new Set(messages.filter(m => m.event === "bot-task").map(m => m.data.view.slot)).size, 6);
    assert.ok(room.winnerPlayers.length > 0);
    assert.deepEqual(achievements, []);
    for (const {target, event, data} of messages) {
        if (event === "player-state") {
            assert.equal(target, "host");
            assert.deepEqual(data, {});
        }
        if (event === "state") {
            assert.deepEqual([...target], ["host"]);
            assert.ok(!data.players && !data.gameSetup && !data.demoView);
        }
        assert.notEqual(event, "message");
    }
    start(restored);
    await settle();
    t.mock.timers.tick(1500);
    assert.equal(Object.keys(restored.state.characterRoles).length, 1);
    send(restored, "abort-game");
});

test("four bots added with the lobby plus share a host expert and wait for their draft turn", async t => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const profile = adaptive.findIndex(p => p.id === "late_tempo");
    const original = adaptiveFactories[profile];
    t.after(() => { adaptiveFactories[profile] = original; });
    const decisions = [];
    let connected = 0;
    adaptiveFactories[profile] = (api, policy) => {
        assert.equal(typeof policy?.draft, "function");
        assert.equal(typeof policy?.action, "function");
        connected++;
        const expert = original(api, policy);
        return {decide(view) {
            const move = expert.decide(view);
            decisions.push({slot: view.slot, move});
            return move;
        }};
    };
    let seed = 311;
    t.mock.method(Math, "random", () => (seed = seed * 16807 % 2147483647) / 2147483647);
    const {game} = hostedRoom(1);
    for (let i = 0; i < 4; i++) send(game, "add-bot");
    const setup = api.getDefaultSetup(5);
    send(game, "start-game", setup.characters, setup.districts.unique, null, support.timer, setup.districts.basic);
    await settle();
    assert.equal(connected, 1);
    assert.equal(decisions.length, 1);
    const {slot, move} = decisions[0];
    assert.equal(move.event, "take-character");
    const pick = move.ranking[0];
    assert.ok(pick.samples > 0);
    assert.ok(game.room.botIds.includes(game.room.playerSlots[slot]));
    t.mock.timers.tick(1499);
    assert.deepEqual(game.state.characterRoles, {});
    t.mock.timers.tick(1);
    assert.equal(game.state.characterRoles[pick.role], slot);
    assert.equal(decisions.length, 1);
    send(game, "abort-game");
});

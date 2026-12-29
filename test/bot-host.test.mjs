import test from "node:test";
import assert from "node:assert/strict";
import {setImmediate as settle} from "node:timers/promises";
import api from "../public/setup.js";
import rules from "../public/rules.js";
import createHost from "../public/bot-host.js";
import {createPlanner} from "../bot/planner.mjs";
import {serverFactory} from "../bot/server-strategy.mjs";
import {expertModels} from "../bot/strategies.mjs";
import support from "../test-support/game.cjs";
import {wire} from "../test-support/bot-host.mjs";

async function table(t, size, hidden = false) {
    t.mock.timers.enable({apis: ["setTimeout", "Date"], now: 1800000000000});
    let seed = 732245;
    t.mock.method(Math, "random", () => (seed = seed * 16807 % 2147483647) / 2147483647);
    const {game, messages} = support.createRoom(0);
    const {room, state} = game;
    const send = (id, event, ...args) => game.userEvent(id, event, args);
    const join = userId => game.userJoin({userId, userName: "Private " + userId});
    for (const id of ["host", "viewer", "next"]) join(id);
    room.authUsers = {host: "not for a worker"};
    room.chatLastMessages = [{text: "private chat"}];
    for (let i = 0; i < size; i++) send("host", "add-bot");
    const config = api.getDefaultSetup(size);
    send("host", "start-game", config.characters, config.districts.unique, null,
        support.timer, config.districts.basic, {rules: {...config.rules, hidePlayerNames: hidden}});
    await settle();
    const tasks = () => messages.filter(m => m.event === "bot-task");
    const latest = () => wire(tasks().at(-1).data);
    const answer = (id, task, event = "take-character", args = [0]) => send(id, "bot-answer", task.id, event, args);
    t.after(() => send(room.hostId, "abort-game"));
    return {game, messages, room, state, send, join, tasks, latest, answer};
}

test("the room never computes on its own and sends one anonymized seat only to the connected host", async t => {
    const {room, state, messages, tasks, latest, send, answer} = await table(t, 5, true);
    const task = latest();
    assert.equal(tasks().length, 1);
    assert.equal(tasks()[0].target, "host");
    assert.deepEqual(task.view.player, wire(state.players[room.currentPlayer]));
    assert.doesNotMatch(JSON.stringify(task), /Private |not for a worker|private chat|cit-bot-|hostId|playerAliases|characterRoles|"players"|"districtDeck":/);
    for (const {event, data} of messages) {
        if (event === "player-state") assert.deepEqual(data, {});
        if (event === "state") assert(!data.view && !data.frames && !data.knownHands);
    }
    for (const user of ["viewer", "next", room.botIds[0]]) {
        send(user, "bot-recover", task.id);
        answer(user, task);
    }
    for (const event of ["abort-game", "give-host", "remove-player", "constructor", "send-emote"])
        answer("host", task, event, ["next"]);
    answer("host", task, "take-character", [{}]);
    answer("host", {...task, id: "stale"});
    t.mock.timers.tick(30000);
    assert.equal(room.hostId, "host");
    assert.equal(room.phase, 1);
    assert.deepEqual(state.characterRoles, {});
    assert.equal(messages.some(m => m.event === "bot-history"), false);
    answer("host", task);
    answer("host", task, "take-character", [1]);
    t.mock.timers.tick(1);
    assert.deepEqual(Object.keys(state.characterRoles), [task.view.player.choose[0]]);
    await settle();
    answer("host", task);
    t.mock.timers.tick(3000);
    assert.equal(Object.keys(state.characterRoles).length, 1);
});

test("handoff, absence and rejoin revoke pending replies even when the host is a spectator", async t => {
    const {game, state, tasks, latest, send, answer, join} = await table(t, 6);
    const first = latest();
    answer("host", first);
    send("host", "give-host", "next");
    await settle();
    const second = latest();
    assert.equal(tasks().at(-1).target, "next");
    assert.notEqual(first.id, second.id);
    assert.deepEqual(first.view.player, second.view.player);
    answer("host", second);
    answer("next", first);
    t.mock.timers.tick(5000);
    assert.deepEqual(state.characterRoles, {});
    answer("next", second);
    game.userLeft("next");
    await settle();
    t.mock.timers.tick(5000);
    assert.equal(tasks().length, 2);
    assert.deepEqual(state.characterRoles, {});
    join("next");
    await settle();
    const rejoined = latest();
    assert.notEqual(second.id, rejoined.id);
    answer("next", rejoined);
    t.mock.timers.tick(1500);
    assert.equal(Object.keys(state.characterRoles).length, 1);
});

test("the rules reject illegal moves, then reissue a new job for the same position", async t => {
    const {state, latest, answer} = await table(t, 4);
    const bad = latest();
    answer("host", bad, "take-character", [999]);
    t.mock.timers.tick(1500);
    await settle();
    assert.deepEqual(state.characterRoles, {});
    assert.notEqual(latest().id, bad.id);
    assert.deepEqual(latest().view, bad.view);
    answer("host", latest());
    t.mock.timers.tick(1500);
    assert.equal(Object.keys(state.characterRoles).length, 1);
});

test("private Bandit choice invalidates a job without changing public revision", async t => {
    const {game, state, room, latest, send, answer} = await table(t, 4);
    const slot = room.currentPlayer;
    room.phase = 2;
    room.currentCharacter = "2_4";
    room.characterInGame[1] = "2_4";
    room.characterFace = [];
    room.playerCharacter[slot] = ["2_4"];
    room.banditMarks = {};
    Object.assign(state.players[slot], {character: ["2_4"], action: "bandit-action", choose: null});
    game.restoreBots();
    await settle();
    const a = latest();
    const args = [room.turnId, "select", "3_1"];
    answer("host", a, "bandit-mark", args);
    t.mock.timers.tick(1500);
    await settle();
    const b = latest();
    assert.equal(a.view.room.stateRevision, b.view.room.stateRevision);
    assert.equal(b.view.player.banditDraft, "3_1");
    assert.notEqual(b.id, a.id);
    send("host", "bot-answer", a.id, "bandit-mark", args);
    t.mock.timers.tick(2000);
    assert.equal(state.players[slot].banditDraft, "3_1");
});

for (const size of [2, 5]) {
    test("cold host recovers the exact expert after every accepted pick, " + size + " seats", async t => {
        const {room, messages, latest, send, answer} = await table(t, size, true);
        const experts = new Map();
        let recovered = 0, deep = 0, steps = 0;
        for (; room.roundNumber === 1 && steps < 100; steps++) {
            const task = latest();
            const {view} = task;
            const plan = createPlanner(api, rules);
            let result = plan(structuredClone(task));
            if (result.recover) {
                send("viewer", "bot-recover", task.id);
                assert.notEqual(messages.at(-1).event, "bot-history");
                send("host", "bot-recover", task.id);
                const packet = messages.at(-1);
                assert.equal(packet.target, "host");
                assert.equal(packet.event, "bot-history");
                const {frames} = wire(packet.data);
                assert(frames.every(frame => frame.view.slot === view.slot));
                result = plan(structuredClone(task), frames);
                recovered++;
            }
            if (!experts.has(view.slot)) experts.set(view.slot, serverFactory(api));
            const expected = experts.get(view.slot).decide({...view, mirrorCopies: new Set(view.mirrorCopies)});
            if (expected.ranking?.some(v => size === 2 ? v.response : v.samples > 0)) deep++;
            assert.deepEqual(wire(result), wire({id: task.id, event: expected.event, args: expected.args}));
            assert(Buffer.byteLength(JSON.stringify(result)) < 10000);
            answer("host", task, result.event, result.args);
            t.mock.timers.tick(5001);
            await settle();
            assert.notEqual(latest().id, task.id);
        }
        assert.equal(room.roundNumber, 2);
        assert(deep > 0 && recovered > 0);
        assert.equal(latest().key, null);
        if (size === 2) assert(latest().previous.duel.first.length);
    });
}

test("a new table size can add a simulation without changing the transport or the expert", async t => {
    const {latest} = await table(t, 6);
    const models = expertModels();
    const called = [];
    models[6] = {simulate(ctx, ranking) {
        called.push(ctx.players);
        ranking.reverse();
    }};
    const task = latest();
    const ordinary = createPlanner(api, rules)(structuredClone(task));
    const modified = createPlanner(api, rules, models)(structuredClone(task));
    assert.deepEqual(called, [6]);
    assert.notDeepEqual(ordinary.args, modified.args);
});

test("host bridge retries a failed worker, ignores stale results and shuts down on transfer", t => {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const workers = [], handlers = {}, sent = [];
    const socket = {on(name, fn) { handlers[name] = fn; }, emit(...args) { sent.push(args); }};
    const host = createHost(socket, "user", () => assert.fail(), () => {
        const w = {postMessage(m) { w.message = m; }, terminate() { w.dead = true; }};
        workers.push(w);
        return w;
    });
    const room = {phase: 1, botIds: ["a"], hostId: "other", stateRevision: 1};
    const task = {id: "test", view: {room}};
    host.state(room);
    handlers["bot-task"](task);
    assert.equal(workers.length, 0);
    host.state({...room, hostId: "user"});
    handlers["bot-task"](task);
    workers[0].onerror({});
    t.mock.timers.tick(500);
    assert.equal(workers.length, 2);
    assert(workers[0].dead);
    workers[0].onmessage({data: {id: "test", event: "take-character", args: [1]}});
    assert(!sent.length);
    workers[1].onmessage({data: {id: "test", recover: true}});
    handlers["bot-history"]({id: "test", frames: []});
    assert.deepEqual(workers[1].message.frames, []);
    workers[1].onmessage({data: {id: "test", event: "take-character", args: [0], ranking: ["private"]}});
    assert.deepEqual(sent, [["bot-recover", "test"], ["bot-answer", "test", "take-character", [0]]]);
    host.state(room);
    assert(workers[1].dead);
});

test("the already seen top of the deck survives administrative updates but not a draw", async t => {
    const {game, room, state, send, latest, answer} = await table(t, 4);
    const slot = room.currentPlayer;
    const cards = structuredClone(state.districtDeck.slice(0, 3));
    Object.assign(room, {phase: 3, currentCharacter: "4_1", turnId: 42, tookResource: false});
    Object.assign(state.players[slot], {action: "district-peek", chooseSource: "districtPeek",
        choose: cards, character: ["4_1"]});
    room.playerCharacter[slot] = ["4_1"];
    game.restoreBots();
    await settle();
    answer("host", latest(), "district-peek-close", []);
    t.mock.timers.tick(1500);
    await settle();
    const before = latest();
    assert.deepEqual(before.turn.peek.cards, cards);
    send("host", "give-host", "next");
    send("next", "toggle-timers-pause");
    await settle();
    const after = latest();
    assert.equal(after.turn.peek.revision + 1, room.stateRevision);
    assert.deepEqual(after.turn.peek.cards, cards);
    answer("next", after, "take-resources", ["card"]);
    t.mock.timers.tick(1500);
    await settle();
    assert.equal(room.phase, 3);
    assert.deepEqual(latest().view.player.choose, cards.slice(0, 2));
    assert.equal(latest().turn.peek, null);
});

test("a missing reply is retried and a replacement inherits the seat but no plan", async t => {
    const {room, messages, latest, tasks, send, answer} = await table(t, 2);
    const first = latest();
    send("viewer", "toggle-lock");
    await settle();
    assert.equal(tasks().length, 1);
    t.mock.timers.tick(65000);
    await settle();
    assert.notEqual(latest().id, first.id);
    const original = room.playerSlots[room.currentPlayer];
    const seat = room.currentPlayer;
    answer("host", latest());
    send("host", "remove-player", original);
    send("host", "toggle-lock");
    send("viewer", "players-join", seat);
    await settle();
    t.mock.timers.tick(3000);
    assert.equal(room.currentPlayer, seat);
    const privateState = messages.findLast(m => m.target === "viewer" && m.event === "player-state");
    assert.deepEqual(privateState.data.choose, first.view.player.choose);
    send("viewer", "take-character", 0);
    assert.notEqual(room.currentPlayer, seat);
    send("host", "remove-player", "viewer");
    send("host", "add-bot", seat, room.stateRevision);
    await settle();
    for (let n = 0; room.currentPlayer !== seat && n < 3; n++) {
        const task = latest();
        answer("host", task, task.view.player.action === "choose" ? "take-character" : "discard-character");
        t.mock.timers.tick(1500);
        await settle();
    }
    assert.equal(room.currentPlayer, seat);
    assert.notEqual(room.playerSlots[seat], original);
    const replacement = latest();
    assert.equal(replacement.key, null);
    assert.equal(replacement.previous, undefined);
    assert.deepEqual(replacement.view.knownHands, {});
    assert.deepEqual(replacement.view.player.character, [first.view.player.choose[0]]);
});

for (const hidden of [false, true]) test("only connected humans can take over during a bot turn, hidden=" + hidden, async t => {
    const {game, room, messages, state, send, latest, answer, join, tasks} = await table(t, 5, hidden);
    const view = id => wire(messages.findLast(m => m.event === "state" &&
        (m.target === id || m.target?.has?.(id))).data);
    const seat = (room.currentPlayer + 2) % 5;
    send("host", "remove-player", view("host").playerSlots[seat]);
    if (room.teamsLocked) send("host", "toggle-lock");
    send("next", "players-join", seat);
    assert.equal(room.playerSlots[seat], "next");
    const alias = view("host").playerSlots[seat];
    game.userLeft("next");
    await settle();
    const task = latest(), revision = room.stateRevision;
    send("host", "give-host", alias);
    await settle();
    assert.equal(room.hostId, "host");
    assert.equal(room.stateRevision, revision);
    assert.equal(latest().id, task.id);
    assert.equal(api.canReceiveHost(view("host"), alias), false);
    answer("host", task);
    t.mock.timers.tick(1600);
    await settle();
    assert.equal(Object.keys(state.characterRoles).length, 1);
    join("next");
    await settle();
    assert.equal(api.canReceiveHost(view("host"), alias), true);
    send("host", "give-host", alias);
    await settle();
    assert.equal(room.hostId, "next");
    assert.equal(tasks().at(-1).target, "next");
    const observer = view("next").spectators.find(id => id === "viewer" || id === state.playerAliases?.viewer);
    assert.equal(api.canReceiveHost(view("next"), observer), true);
    send("next", "give-host", observer);
    await settle();
    assert.equal(room.hostId, "viewer");
    assert.equal(tasks().at(-1).target, "viewer");
});

test("lobbies and active human-only games retain the previous transfer rules", () => {
    for (const inGame of [false, true]) {
        const {game} = inGame ? support.playingRoom() : support.createRoom();
        if (!inGame) game.userEvent("host", "add-bot", []);
        game.userLeft("player-1");
        assert.equal(game.room.playerSlots[1], "player-1");
        game.userEvent("host", "give-host", ["player-1"]);
        assert.equal(game.room.hostId, "player-1");
    }
});

"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const emotes = require("../public/emotes");
const {playingRoom} = require("../test-support/game.cjs");

test("the emote ID matches a shipped sticker; quick choices tolerate old and unavailable storage", () => {
    const ids = Object.keys(emotes.labels);
    assert.equal(ids.length, 28);
    const images = path.resolve(__dirname, "../public/emotes");
    const names = ids.map(id => id + ".webp").sort();
    assert.deepEqual(fs.readdirSync(images).filter(name => name.endsWith(".webp")).sort(), names);
    assert.deepEqual(fs.readdirSync(path.join(images, "full")).sort(), names);
    const read = (raw, selection = true) => emotes.readPreference(() => ({getItem: () => raw}), "test", selection);
    assert.deepEqual(read(null), emotes.defaults);
    assert.deepEqual(read("{oops"), emotes.defaults);
    assert.deepEqual(read("[]"), []);
    assert.deepEqual(read(JSON.stringify(["question", "unknown", {}, "2_1", "question"])), ["question","2_1"]);
    assert.deepEqual(read(JSON.stringify(ids)), ids.slice(0, 8));
    assert.deepEqual(read('["alice","alice",false,"bob"]', false), ["alice","bob"]);
    assert.deepEqual(emotes.readPreference(() => { throw Error("denied"); }, "test", true), emotes.defaults);
    assert.equal(new Set(emotes.defaults).size, 8);
    assert.ok(emotes.defaults.every(emotes.isEmote));
});

test("an emote reaches players and spectators without advancing, saving or exposing the turn", t => {
    const {game, messages} = playingRoom();
    t.after(() => game.clearTurnTimer());
    const speaker = game.room.playerSlots[2];
    for (const phase of [1, 1.5, 2, 3]) {
        game.room.phase = phase;
        const before = JSON.stringify(game.getSnapshot());
        messages.length = 0;
        game.userEvent(speaker, "send-emote", ["question", {user: "other", slot: 0}]);
        assert.deepEqual(messages.map(m => m.event), ["emote"]);
        assert.deepEqual(messages[0].data, {slot: 2, user: speaker, id: "question"});
        assert.deepEqual([...messages[0].target].sort(), [...game.room.onlinePlayers].sort());
        assert.equal(JSON.stringify(game.getSnapshot()), before);
    }
});

test("only connected, seated players in an ongoing match may send catalog IDs", t => {
    const {game, messages} = playingRoom();
    t.after(() => game.clearTurnTimer());
    game.userLeft(game.room.playerSlots[2]);
    messages.length = 0;
    const send = (user, id) => game.userEvent(user, "send-emote", [id]);
    send("spectator", "question");
    send(game.room.playerSlots[2], "1_1");
    for (const id of [null, 1, {}, [], "constructor", "__proto__", "1_4", "../icons/crown.svg"]) send("host", id);
    game.room.phase = 0;
    send("host","1_1");
    assert.deepEqual(messages, []);
    game.room.phase = 2;
    send("host","1_1");
    assert.equal(messages[0].event, "emote");
});

test("the browser enforces both cooldowns across sends, tabs and reloads", () => {
    const data = new Map();
    const storage = () => ({getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value)});
    let limiter = emotes.createCooldown(storage, "alice:room");
    function attempt(now, accepted, wait) {
        assert.equal(limiter.take(now), accepted);
        assert.equal(limiter.remaining(now), wait);
    }
    attempt(0, true, 1000);
    attempt(999, false, 1);
    attempt(1000, true, 1000);
    attempt(3000, true, 1000);
    attempt(4000, true, 1000);
    attempt(8500, true, 21500);
    assert.equal(emotes.createCooldown(storage, "bob:room").take(8500), true);
    limiter = emotes.createCooldown(storage, "alice:room");
    attempt(29999, false, 1);
    attempt(30000, true, 1000);
    attempt(31000, true, 2000);
});

test("the client cooldown still works when browser storage is unavailable", () => {
    const limiter = emotes.createCooldown(() => { throw Error("denied"); }, "test");
    assert.equal(limiter.take(0), true);
    assert.equal(limiter.take(999), false);
    assert.equal(limiter.take(1000), true);
});

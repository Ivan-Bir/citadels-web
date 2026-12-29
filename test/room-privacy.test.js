"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {createRoom, chars, timer} = require("../test-support/game.cjs");
const setup = require("../public/setup");

const users = ["host", "player-1", "player-2", "player-3", "observer-99"];
function fixture(hidden = true) {
    const result = createRoom(4);
    const {game, messages} = result;
    for (const userId of users) game.userJoin({userId, userName: "Nickname_" + userId});
    const entries = make => Object.fromEntries(users.map(user => [user, make(user)]));
    Object.assign(game.room, {
        authUsers: entries(id => ({_id: "Account_" + id, name: "Discord_" + id, gameSettings: {syncName: true}})),
        playerAvatars: entries(id => "Avatar_" + id),
        userVoice: entries(() => true), userMuteSelf: entries(() => false),
        chatLastMessages: [{sender: "Nickname_host", text: "hello", datetime: 1, user: "host", slot: 0, color: "red"}]
    });
    messages.length = 0;
    game.userEvent("host", "start-game", [chars, [], null, timer, setup.getDefaultBasicCounts(), {rules: {hidePlayerNames: hidden}}]);
    assert.equal(game.room.phase, 1);
    return result;
}
const last = (messages, id, event = "state") => messages.findLast(m => m.event === event &&
    (m.target === id || m.target.has?.(id))).data;
const save = game => JSON.parse(JSON.stringify(game.getSnapshot()));

function assertAnonymous({chatLastMessages, ...payload}, viewer) {
    if (chatLastMessages) assert.deepEqual(chatLastMessages, [{sender: "Nickname_host", text: "hello", datetime: 1}]);
    const encoded = JSON.stringify(payload);
    assert.doesNotMatch(encoded, /Nickname_|Discord_|Account_|Avatar_|playerAliases/);
    for (const id of users) if (id !== viewer) assert.ok(!encoded.includes('"' + id + '"'), id);
}

test("masked state preserves the viewer's seat, hides profiles and does not expose lobby order or action identities", () => {
    const {game, messages} = fixture();
    const {room} = game;
    room.rankEightAction = {actor: "player-2", target: "host", actorSlot: 2, targetSlot: 0};
    room.roleHistory = {"8_2": {actor: "player-2", rankEight: room.rankEightAction,
        actions: [{first: {user: "player-1"}, target: {user: "host"}}], districts: [{target: {user: "player-3"}}]}};
    game.updatePublicState();
    game.userEvent("player-2", "send-emote", ["7_2"]);
    for (const viewer of users) {
        const view = last(messages, viewer);
        const idFor = id => view.playerSlots[room.playerSlots.indexOf(id)];
        assertAnonymous(view, viewer);
        assert.equal(view.gameSetup, undefined);
        assert.equal(view.namesHidden, true);
        assert.equal(view.hostId === viewer, viewer === "host");
        assert.equal(view.playerSlots.indexOf(viewer), room.playerSlots.indexOf(viewer));
        assert.deepEqual(view.onlinePlayers, [...view.playerSlots.filter(Boolean), ...view.spectators]);
        assert.equal(view.rankEightAction.target, idFor("host"));
        assert.equal(view.roleHistory["8_2"].actions[0].first.user, idFor("player-1"));
        assert.equal(view.roleHistory["8_2"].districts[0].target.user, idFor("player-3"));
        assert.equal(last(messages, viewer, "emote").user, idFor("player-2"));
        assert.equal(last(messages, viewer, "player-state").hand?.length, viewer === "observer-99" ? undefined : 4);
    }
    assert.equal(room.rankEightAction.target, "host");
    assert.equal(room.authUsers.host.name, "Discord_host");
    for (const packet of messages) assertAnonymous(packet.data, packet.target);
});

test("both chats show nicknames without linking them to seats, colors or profiles", () => {
    const {game, messages} = fixture();
    const expected = {text: "test", sender: "Nickname_player-1", datetime: 1};
    const message = {...expected, user: "player-1", slot: 2, color: "red"};
    messages.length = 0;
    game.send("host", "profile", {name: "Discord_player-1"});
    for (const chat of ["local", "global"]) {
        game.send("host", "chat-history", {messages: [message], chat, user: "player-1"});
        game.send(game.room.onlinePlayers, "chat-message", {message, chat, slot: 2});
        assert.deepEqual(last(messages, "host", "chat-history"), {chat, messages: [expected]});
        for (const viewer of users)
            assert.deepEqual(last(messages, viewer, "chat-message"), {chat, message: expected});
    }
    game.room.playerNames["player-1"] = "Nickname_changed";
    game.updatePublicState();
    assert.equal(messages.some(m => m.event === "profile"), false);
    for (const viewer of users) {
        const view = last(messages, viewer);
        assert.deepEqual(view.chatLastMessages, [{sender: "Nickname_host", text: "hello", datetime: 1}]);
        assertAnonymous(view, viewer);
    }
    assert.equal(message.sender, "Nickname_player-1");
});

test("only the current host may reveal names, transfer ownership or remove a player by their alias", () => {
    const {game, messages} = fixture(false);
    const slots = [...game.room.playerSlots];
    game.userEvent("player-1", "set-names-hidden", [true]);
    game.userEvent("host", "set-names-hidden", ["true"]);
    assert.equal(game.room.namesHidden, false);
    game.userEvent("host", "set-names-hidden", [true]);
    const view = last(messages, "host");
    assertAnonymous(view, "host");
    for (const command of ["give-host", "remove-player"]) game.userEvent("host", command, ["player-1"]);
    assert.equal(game.room.hostId, "host");
    assert.deepEqual(game.room.playerSlots, slots);
    game.userEvent("host", "give-host", [view.playerSlots[1]]);
    assert.equal(game.room.hostId, "player-1");
    game.userEvent("host", "set-names-hidden", [false]);
    assert.equal(game.room.namesHidden, true);
    game.userEvent("player-1", "remove-player", [last(messages, "player-1").playerSlots[2]]);
    assert.equal(game.room.playerSlots[2], null);
    assert.deepEqual(last(messages, "player-2", "player-state"), {});
    game.userEvent("player-1", "set-names-hidden", [false]);
    assert.equal(last(messages, "host").playerNames["player-1"], "Nickname_player-1");
    assert.equal(last(messages, "host").authUsers["player-1"].name, "Discord_player-1");
    assert.equal(last(messages, "host").playerSlots[1], "player-1");
});

test("a hidden game keeps aliases across reconnect and restore, then retires them at the next start", () => {
    const {game, messages} = fixture();
    const view = last(messages, "host");
    const saved = save(game);
    const restored = createRoom();
    restored.game.setSnapshot(saved);
    const join = id => restored.game.userJoin({userId: id, userName: "Nickname_" + id});
    join("host");
    join("player-2");
    restored.game.userLeft("player-2");
    join("player-2");
    const after = last(restored.messages, "host");
    assertAnonymous(after, "host");
    assert.deepEqual(after.playerSlots, view.playerSlots);
    assert.deepEqual(last(restored.messages, "host", "player-state").hand, last(messages, "host", "player-state").hand);
    restored.game.userEvent("host", "set-names-hidden", [false]);
    const visible = createRoom();
    visible.game.setSnapshot(save(restored.game));
    visible.game.userJoin({userId: "host", userName: "Nickname_host"});
    assert.equal(last(visible.messages, "host").namesHidden, false);
    restored.game.userEvent("host", "set-names-hidden", [true]);
    restored.game.userEvent("host", "abort-game", []);
    assert.equal(last(restored.messages, "host").namesHidden, false);
    restored.game.userEvent("host", "start-game", [chars, [], null, timer, setup.getDefaultBasicCounts(), {rules: {hidePlayerNames: true}}]);
    const restarted = last(restored.messages, "host");
    assert.equal(restarted.namesHidden, true);
    assert.ok(restarted.playerSlots.filter(id => id && id !== "host").every(id => !view.playerSlots.includes(id)));
});

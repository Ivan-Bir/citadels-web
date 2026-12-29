"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {createRoom, playingRoom, district} = require("../test-support/game.cjs");

const collect = (game, index) => game.userEvent("host", "catacombs-action", [index]);

test("Catacombs can pay from the construction turn, once per turn and three times in total", () => {
    const {game, messages} = playingRoom();
    const {room, state} = game;
    Object.assign(room, {turnId: 1, buildDistricts: 1, tookResource: true});
    room.playerGold[0] = 4;
    state.players[0].hand = [district("catacombs")];
    room.playerHand[0] = 1;
    game.userEvent("host", "build", [0]);
    const built = room.playerDistricts[0][0];
    assert.equal(built.catacombsGold, 3);
    assert.equal(room.playerScoreDetails[0].citySize, 0);
    assert.equal(room.playerScore[0], 2);
    for (const remaining of [2, 1, 0]) {
        messages.length = 0;
        collect(game, 0);
        collect(game, 0);
        const packets = messages.filter(m => m.event === "state" && m.target.has("spectator"));
        assert.equal(packets.length, 1);
        assert.equal(packets[0].data.playerDistricts[0][0].catacombsGold, remaining);
        assert.equal(packets[0].data.playerGold[0], 5 - remaining);
        assert.deepEqual(packets[0].data.payoutReceipts, [{slot: 0, character: "8_1",
            district: "catacombs", sourceId: built.instanceId, gold: 1, cards: 0}]);
        room.turnId++;
    }
    messages.length = 0;
    collect(game, 0);
    assert.equal(messages.length, 0);
    assert.equal(room.playerGold[0], 5);
    assert.equal(built.catacombsGold, 0);
});

test("each Catacombs keeps its balance and turn limit across a snapshot, including legacy cards", () => {
    const {game} = playingRoom();
    game.room.turnId = 5;
    game.room.playerGold[0] = 0;
    game.room.playerDistricts[0] = [district("catacombs"), {...district("catacombs"), catacombsGold: 2},
        district("imperial_treasury"), {...district("catacombs"), catacombsGold: 0}];
    collect(game, 1);
    const restored = createRoom().game;
    restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
    const {room} = restored;
    collect(restored, 1);
    collect(restored, 0);
    assert.equal(room.playerGold[0], 2);
    assert.equal(room.tookResource, false);
    assert.equal(room.playerScore[0], 13);
    assert.equal(room.playerDistricts[0][0].catacombsGold, 2);
    assert.equal(room.playerDistricts[0][1].catacombsGold, 1);
    room.turnId++;
    collect(restored, 3);
    assert.equal(room.playerGold[0], 2);
});

test("Catacombs reject invalid sources, another player's turn and mandatory responses", () => {
    const {game, messages} = playingRoom();
    game.room.playerDistricts[0] = [district("catacombs"), district("poor_house")];
    game.room.playerDistricts[1] = [district("catacombs")];
    messages.length = 0;
    for (const index of [undefined, null, "0", -1, 1, 2]) collect(game, index);
    game.userEvent("player-1", "catacombs-action", [0]);
    game.state.players[0].action = "blackmailed-response";
    collect(game, 0);
    assert.equal(messages.length, 0);
});

test("Mirror Hall copies only the remaining Catacombs gold and spends it independently", () => {
    for (const remaining of [0, 1]) {
        const {game} = playingRoom();
        const {room, state} = game;
        Object.assign(room, {turnId: 2, buildDistricts: 1, tookResource: true});
        room.playerGold[0] = 6;
        room.playerDistricts[1] = [{...district("catacombs"), catacombsGold: remaining}];
        state.players[0].hand = [district("mirror_hall")];
        room.playerHand[0] = 1;
        game.userEvent("host", "build-mirror", [0, 1, 0]);
        collect(game, 0);
        assert.equal(room.playerGold[0], remaining);
        assert.equal(room.playerDistricts[0][0].catacombsGold, 0);
        assert.equal(room.playerDistricts[1][0].catacombsGold, remaining);
    }
});

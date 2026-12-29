"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const setup = require("../public/setup");
const {createRoom, playingRoom, district} = require("../test-support/game.cjs");

const act = (game, event, ...args) => game.userEvent("host", event, args);
const house = poorHouseGold => ({...district("poor_house"), poorHouseGold});
const saved = game => JSON.parse(JSON.stringify(game.getSnapshot()));

function turn(game, gold, role = "8_1", action = null) {
    const {room, state} = game;
    Object.assign(room, {phase: 2, currentPlayer: 0, currentCharacter: role, tookResource: true, buildDistricts: 1});
    room.playerGold[0] = gold;
    room.playerCharacter[0] = [role];
    state.players[0].action = action;
    state.currentIndCharacter = 8;
    state.characterRoles = {[role]: 0};
}

test("each Poor House pays four times at most, with a public balance and no receipt after depletion", () => {
    const {game, messages} = playingRoom();
    game.room.playerDistricts[0] = [district("poor_house"), house(1), house(0)];
    for (const [before, after, remaining] of [
        [1, 1, [4, 1, 0]], [0, 2, [3, 0, 0]], [0, 1, [2, 0, 0]], [3, 3, [2, 0, 0]],
        [0, 1, [1, 0, 0]], [0, 1, [0, 0, 0]], [0, 0, [0, 0, 0]]
    ]) {
        messages.length = 0;
        turn(game, before);
        act(game, "end-turn");
        const packet = messages.findLast(m => m.event === "state" && m.target.has("spectator"));
        assert.equal(packet.data.playerGold[0], after);
        assert.deepEqual(packet.data.playerDistricts[0].map(setup.getPoorHouseGold), remaining);
        const effects = messages.flatMap(m => m.data?.payoutReceipts || []).filter(r => r.district === "poor_house");
        assert.equal(effects.length, after - before);
        assert.equal(new Set(effects.map(r => r.sourceId)).size, effects.length);
        assert.equal(setup.getCityDistrictCount(game.room.playerDistricts[0]), 3);
        assert.equal(setup.calculateDistrictScore(game.room.playerDistricts[0]), 12);
    }
});

test("a new Poor House starts full and can pay on the same turn even if the Court also pays", () => {
    const {game} = playingRoom();
    turn(game, 4);
    game.room.playerDistricts[0] = [district("artisans_court")];
    game.state.players[0].hand = [district("poor_house")];
    game.room.playerHand[0] = 1;
    act(game, "build", 0);
    const built = game.room.playerDistricts[0][1];
    assert.equal(built.poorHouseGold, 4);
    assert.equal(game.room.playerGold[0], 0);
    act(game, "end-turn");
    assert.equal(game.room.playerGold[0], 1);
    assert.equal(built.poorHouseGold, 3);
    turn(game, 0);
    game.state.turnStartCitySize = 2;
    act(game, "end-turn");
    assert.equal(game.room.playerGold[0], 2);
    assert.equal(built.poorHouseGold, 2);
});

test("a Diplomat exchanges the actual balances, including zero, across a snapshot", () => {
    const {game} = playingRoom();
    turn(game, 0, "8_2", "diplomat-action");
    game.room.playerDistricts[0] = [house(0)];
    game.room.playerDistricts[1] = [house(2)];
    act(game, "exchange-districts", 0, 1, 0);
    const restored = createRoom().game;
    restored.setSnapshot(saved(game));
    assert.equal(restored.room.playerDistricts[0][0].poorHouseGold, 2);
    assert.equal(restored.room.playerDistricts[1][0].poorHouseGold, 0);
    act(restored, "end-turn");
    assert.equal(restored.room.playerGold[0], 1);
    assert.equal(restored.room.playerDistricts[0][0].poorHouseGold, 1);
    assert.equal(restored.room.playerDistricts[1][0].poorHouseGold, 0);
});

test("Mirror Hall copies the remaining supply once and never spends the original's gold", () => {
    for (const remaining of [0, 2]) {
        const {game} = playingRoom();
        turn(game, 6);
        const original = house(remaining);
        game.room.playerDistricts[1] = [original];
        game.state.players[0].hand = [district("mirror_hall")];
        game.room.playerHand[0] = 1;
        act(game, "build-mirror", 0, 1, 0);
        const copy = game.room.playerDistricts[0][0];
        assert.notStrictEqual(copy, original);
        assert.equal(copy.poorHouseGold, remaining);
        act(game, "end-turn");
        assert.equal(original.poorHouseGold, remaining);
        assert.equal(copy.poorHouseGold, Math.max(0, remaining - 1));
    }
});

test("destroying a Poor House restores its supply before it can be drawn and rebuilt", () => {
    const {game} = playingRoom();
    turn(game, 7, "8_1", "warlord-action");
    const spent = house(0);
    game.room.playerDistricts[0] = [spent];
    act(game, "destroy", 0, 0);
    assert.equal(game.state.districtDiscard[0], spent);
    assert.equal(setup.getPoorHouseGold(spent), 4);
    game.state.districtDeck = [];
    game.state.players[0].hand = [];
    game.room.playerHand[0] = 0;
    game.room.tookResource = false;
    act(game, "take-resources", "card");
    act(game, "take-card", 0);
    act(game, "build", 0);
    assert.equal(game.room.playerDistricts[0][0], spent);
    assert.equal(spent.poorHouseGold, 4);
    act(game, "end-turn");
    assert.equal(spent.poorHouseGold, 3);
});

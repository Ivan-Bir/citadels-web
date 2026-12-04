"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const setup = require("../public/setup");
const {createRoom, playingRoom, district, chars} = require("../test-support/game.cjs");

const snapshotOf = game => JSON.parse(JSON.stringify(game.getSnapshot()));
const legacyTimer = {
    enabled: true, preset: "custom",
    characterDurationMs: 900000, mainDurationMs: 600000, responseDurationMs: 120000
};

for (const version of [1, 2]) {
    test("saved v" + version + " timers survive restoration and another snapshot", t => {
        const {game} = playingRoom();
        t.after(() => game.clearTurnTimer());
        let saved = snapshotOf(game);
        saved.room.gameSetup.version = version;
        if (version === 1) saved.room.gameSetup.districts.unique = Object.keys(saved.room.gameSetup.districts.unique);
        saved.room.gameSetup.timer = {...legacyTimer};
        saved.room.timerSettings = {...legacyTimer};
        const now = Date.now();
        const activeTimer = {
            kind: "main", ownerSlot: 0, character: saved.room.currentCharacter,
            startedAt: now, endsAt: now + legacyTimer.mainDurationMs, durationMs: legacyTimer.mainDurationMs
        };
        saved.room.timer = {...activeTimer};

        for (let roundTrip = 0; roundTrip < 2; roundTrip++) {
            const restored = createRoom().game;
            t.after(() => restored.clearTurnTimer());
            restored.setSnapshot(saved);
            assert.equal(restored.room.gameSetup.version, setup.VERSION);
            assert.deepEqual(restored.room.gameSetup.timer, legacyTimer);
            assert.deepEqual(restored.room.timerSettings, legacyTimer);
            assert.deepEqual(restored.room.timer, activeTimer);
            saved = snapshotOf(restored);
        }
    });
}

test("restoration preserves disabled, zero-duration and paused timers", t => {
    const {game} = playingRoom();
    t.after(() => game.clearTurnTimer());
    for (const timer of [
        {...legacyTimer, enabled: false},
        {...legacyTimer, characterDurationMs: 0, responseDurationMs: 0}
    ]) {
        const saved = snapshotOf(game);
        saved.room.gameSetup.timer = {...timer};
        saved.room.timerSettings = {...timer};
        saved.room.timersPaused = true;
        const restored = createRoom().game;
        t.after(() => restored.clearTurnTimer());
        restored.setSnapshot(saved);
        assert.deepEqual(restored.room.gameSetup.timer, timer);
        assert.deepEqual(restored.room.timerSettings, timer);
        assert.equal(restored.room.timersPaused, true);
        assert.equal(restored.room.timer, null);
    }
});

test("new setup imports and game starts still reject timers above the current limits", () => {
    for (const key of Object.keys(setup.timerLimits)) {
        const pack = setup.getDefaultSetup(4);
        pack.timer = {...setup.normalizeTimerSettings(), preset: "custom", [key]: legacyTimer[key]};
        assert.throws(() => setup.normalizeSetup(pack), new RegExp(key));
        assert.throws(() => setup.parseSetup(JSON.stringify(pack)), new RegExp(key));
        assert.throws(() => setup.serializeSetup(pack), new RegExp(key));
        assert.ok(setup.getStartErrors(pack, 4).some(message => message.includes(key)));

        const {game, messages} = createRoom();
        game.userEvent("host", "start-game", [chars, {}, null, pack.timer, setup.getDefaultBasicCounts()]);
        assert.equal(game.room.phase, 0);
        assert.ok(messages.some(message => message.event === "setup-error" && message.data.includes(key)));
    }
});

for (const hasDetails of [true, false]) {
    test("finished scores without a Monument survive restoration " + (hasDetails ? "with" : "without") + " a saved breakdown", t => {
        const {game} = playingRoom({rules: {citySize: 2, bonuses: {firstCity: 0, otherCities: 0, allColors: 0}}});
        t.after(() => game.clearTurnTimer());
        for (const slot of Object.keys(game.state.players)) {
            game.state.players[slot].hand = [];
            game.room.playerHand[slot] = 0;
        }
        game.room.playerDistricts[0] = [district("well_of_wishes"), district("factory")];
        game.room.playerDistricts[1] = [district("palace"), district("library")];
        game.room.ender = 0;
        game.room.tookResource = true;
        game.userEvent("host", "end-turn", []);
        assert.equal(game.room.gameEndReason, "completed");
        let saved = snapshotOf(game);
        // Before the rule change the Well also counted itself among special districts.
        saved.room.playerScore[0] = 12;
        saved.room.playerScoreDetails[0] = {
            citySize: 2, nominal: 10,
            bonuses: [{id: "well_of_wishes", label: "Колодец желаний", points: 2}], total: 12
        };
        saved.room.winnerPlayer = 0;
        saved.room.winnerPlayers = [0];
        const recordedScores = {...saved.room.playerScore};
        const recordedDetails = structuredClone(saved.room.playerScoreDetails);
        if (!hasDetails) delete saved.room.playerScoreDetails;

        for (let roundTrip = 0; roundTrip < 2; roundTrip++) {
            const restored = createRoom().game;
            t.after(() => restored.clearTurnTimer());
            restored.setSnapshot(saved);
            assert.deepEqual(restored.room.playerScore, recordedScores);
            assert.equal(restored.room.winnerPlayer, 0);
            assert.deepEqual(restored.room.winnerPlayers, [0]);
            if (hasDetails) assert.deepEqual(restored.room.playerScoreDetails, recordedDetails);
            else assert.ok(restored.room.playerScoreDetails[0]);
            saved = snapshotOf(restored);
        }
    });
}

test("an active game still recalculates stale score details when restored", t => {
    const {game} = playingRoom();
    const restored = createRoom().game;
    t.after(() => game.clearTurnTimer());
    t.after(() => restored.clearTurnTimer());
    game.room.playerDistricts[0] = [district("well_of_wishes"), district("factory")];
    game.room.playerScore[0] = 12;
    game.room.playerScoreDetails[0] = {citySize: 2, nominal: 10, bonuses: [], total: 12};
    restored.setSnapshot(snapshotOf(game));
    assert.equal(restored.room.playerScore[0], 11);
    assert.equal(restored.room.playerScoreDetails[0].total, 11);
});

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

test("restoring a Philharmonic renames district references only and preserves mixed income", () => {
    const {game} = playingRoom();
    const saved = snapshotOf(game);
    const legacy = "money_changers";
    const card = {...district("philharmonic"), type: legacy};
    const {room, state} = saved;
    room.gameSetup.districts.unique = {[legacy]: 2};
    room.playerNames.host = legacy;
    room.playerDistricts[0] = [card, district("citadel")];
    room.incomeAction = true;
    room.rankEightAction = {role: "8_2", actor: legacy, district: legacy, offeredDistrict: legacy};
    room.roleHistory["8_2"] = {
        round: room.roundNumber, actor: legacy, rankEight: {...room.rankEightAction},
        actions: [{type: "additional-build", district: legacy}], builds: [{district: legacy, paid: 6}],
        districts: [{district: "mirror_hall", result: legacy}]
    };
    state.players[0].hand = [{...card, buildDiscount: 1}];
    room.playerHand[0] = 1;
    state.players[0].choose = [card];
    state.players[0].shamanReturned = legacy;
    state.districtDeck = [card];
    state.districtDiscard = [{...district("museum"), exposition: [card]}];

    const restored = createRoom().game;
    restored.setSnapshot(JSON.parse(JSON.stringify(saved)));
    const after = snapshotOf(restored);
    const history = after.room.roleHistory["8_2"];
    assert.deepEqual(after.room.gameSetup.districts.unique, {philharmonic: 2});
    assert.equal(after.room.playerNames.host, legacy);
    assert.equal(history.actor, legacy);
    assert.equal(after.state.players[0].hand[0].buildDiscount, 1);
    for (const id of [
        after.room.playerDistricts[0][0].type, after.state.players[0].hand[0].type,
        after.state.players[0].choose[0].type, after.state.players[0].shamanReturned,
        after.state.districtDeck[0].type, after.state.districtDiscard[0].exposition[0].type,
        after.room.rankEightAction.district, history.rankEight.offeredDistrict,
        history.actions[0].district, history.builds[0].district, history.districts[0].result
    ]) assert.equal(id, "philharmonic");
    restored.userEvent("host", "mixed-income", [1, after.room.turnId]);
    assert.equal(restored.room.playerGold[0], after.room.playerGold[0] + 1);
    assert.equal(restored.room.playerHand[0], 2);
});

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

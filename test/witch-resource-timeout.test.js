'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {playingRoom, createRoom} = require('../test-support/game.cjs');

for (const scenario of ['before resource', 'card choice', 'legacy snapshot after handoff']) {
    test('Witch cannot repeat resources after timeout: ' + scenario, t => {
        let scheduledTimeout;
        t.mock.method(global, 'setTimeout', (callback, delay) => {
            scheduledTimeout = {callback, delay};
            return scheduledTimeout;
        });
        t.mock.method(global, 'clearTimeout', handle => {
            if (handle) handle.callback = null;
        });
        let {game} = playingRoom();
        const original = game;
        t.after(() => original.clearTurnTimer());
        const {room, state} = game;
        room.characterInGame[0] = '1_2';
        room.currentCharacter = '1_2';
        state.currentIndCharacter = 1;
        state.characterRoles = {'1_2': 0, '4_1': 1, '5_1': 2};
        for (const [role, slot] of Object.entries(state.characterRoles)) {
            state.players[slot].character = [role];
            state.players[slot].action = slot === 0 ? 'witch-action' : null;
            room.playerCharacter[slot] = [0];
        }
        Object.assign(room.timerSettings, {enabled: true, responseDurationMs: 1000, mainDurationMs: 60000});
        const act = (slot, event, ...args) => game.userEvent(game.room.playerSlots[slot], event, args);
        act(0, 'take-resources', 'coins');
        const witchGold = room.playerGold[0], witchHand = state.players[0].hand.slice();
        act(0, 'bewitch-character', '4_1');
        act(0, 'end-turn');
        assert.equal(room.timer.responseType, 'witch');
        assert.equal(room.currentPlayer, 1);
        const victimHand = state.players[1].hand.slice();
        if (scenario === 'card choice') act(1, 'take-resources', 'card');
        const pending = scenario === 'card choice' ? state.players[1].choose.slice() : [];
        assert.equal(scheduledTimeout.delay, room.timerSettings.responseDurationMs);
        assert.equal(typeof scheduledTimeout.callback, 'function');
        scheduledTimeout.callback();
        assert.equal(room.currentPlayer, 0);
        assert.equal(room.witchedstate, 1);
        assert.deepEqual(state.players[1].hand, victimHand);
        for (const card of pending) assert.ok(state.districtDiscard.includes(card));
        if (scenario === 'legacy snapshot after handoff') {
            const snapshot = JSON.parse(JSON.stringify(game.getSnapshot()));
            snapshot.room.tookResource = false;
            original.clearTurnTimer();
            game = createRoom().game;
            t.after(() => game.clearTurnTimer());
            game.setSnapshot(snapshot);
        }
        act(0, 'take-resources', 'coins');
        assert.equal(game.room.playerGold[0], witchGold);
        act(0, 'take-resources', 'card');
        assert.equal(game.room.phase, 2);
        assert.deepEqual(game.state.players[0].hand, witchHand);
        assert.equal(game.room.tookResource, true);
    });
}

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const setup = require('../public/setup');
const {createRoom, timer} = require('../test-support/game.cjs');

test('mixed fourth variants round-trip and start at supported table sizes', () => {
    for (const players of [2, 3, 4, 7, 8]) {
        const gameSetup = setup.getDefaultSetup(players);
        const ranks = Array.from({length: players === 2 ? 8 : 9}, (_, i) => `${i + 1}_4`);
        if (players < 4) ranks[0] = '1_1';
        ranks[3] = '4_3';
        gameSetup.characters = ranks;
        const imported = setup.parseSetup(setup.serializeSetup(gameSetup));
        assert.deepEqual(imported.characters, ranks);
        const {game} = createRoom(players);
        game.userEvent('host', 'start-game', [ranks, imported.districts.unique, null, timer]);
        assert.equal(game.room.phase, 1);
        assert.deepEqual(game.room.characterInGame, ranks);
        assert.deepEqual(game.getSnapshot().room.gameSetup.characters, ranks);
        if (players < 4) {
            const withPuppeteer = ['1_4', ...ranks.slice(1)];
            assert.match(setup.getCharacterPlayerErrors(withPuppeteer, players).join(' '), /Кукловод/);
        }
        if ([3, 8].includes(players)) assert.ok(setup.getCharacterPlayerErrors(ranks.slice(0, 8), players).length);
        if (players === 2) assert.match(setup.getCharacterPlayerErrors([...ranks, '9_4'], players).join(' '), /Реставратор/);
    }
});

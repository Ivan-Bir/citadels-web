'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {playingRoom, createRoom, district} = require('../test-support/game.cjs');

const event = (game, slot, name, ...args) => game.userEvent(game.room.playerSlots[slot], name, args);

function enterTurn(role, city) {
    const {game} = playingRoom();
    const rank = Number(role[0]);
    game.room.currentCharacter = game.room.characterInGame[rank - 2];
    game.state.currentIndCharacter = rank - 1;
    game.room.characterInGame[rank - 1] = role;
    game.state.characterRoles[role] = 1;
    game.state.players[1].character = [role];
    game.room.playerDistricts[1] = city.map(district);
    game.room.tookResource = true;
    event(game, 0, 'end-turn');
    assert.equal(game.room.currentPlayer, 1);
    return game;
}

test('Vizier divides three noble sources between gold and two cards once', () => {
    const game = enterTurn('4_4', ['manor', 'sloboda']);
    const gold = game.room.playerGold[1], size = game.room.playerHand[1];
    event(game, 1, 'mixed-income', 4, game.room.turnId);
    event(game, 0, 'mixed-income', 2, game.room.turnId);
    event(game, 1, 'take-income', game.room.turnId);
    assert.equal(game.room.playerGold[1], gold);
    event(game, 1, 'mixed-income', 2, game.room.turnId);
    event(game, 1, 'mixed-income', 0, game.room.turnId);
    assert.equal(game.room.playerGold[1], gold + 1);
    assert.equal(game.room.playerHand[1], size + 2);
});

test('Philharmonic Hall lets each colour split the full income once, without adding sources', () => {
    for (const [role, source, cards, coins] of [
        ['4_1', 'sloboda', 3, 0], ['4_2', 'sloboda', 1, 2], ['4_3', 'sloboda', 0, 3],
        ['5_1', 'temple', 1, 1], ['5_3', 'papal_residence', 1, 2], ['5_4', 'temple', 1, 3],
        ['6_1', 'exchange', 2, 1], ['6_3', 'exchange', 3, 0], ['6_4', 'exchange', 2, 1],
        ['8_1', 'citadel', 0, 3], ['8_2', 'citadel', 2, 1], ['8_3', 'citadel', 1, 2], ['8_4', 'citadel', 3, 0]
    ]) {
        const game = enterTurn(role, ['money_changers', source, 'school_of_magic', 'money_changers']);
        const {room} = game;
        const gold = room.playerGold[1], hand = room.playerHand[1];
        for (const invalid of [-1, 0.5, '1', cards + coins + 1])
            event(game, 1, 'mixed-income', invalid, room.turnId);
        event(game, 1, 'mixed-income', cards, room.turnId - 1);
        if (role !== '6_4') event(game, 1, 'take-income', room.turnId);
        assert.equal(room.incomeAction, true, role);
        event(game, 1, 'mixed-income', cards, room.turnId);
        event(game, 1, 'take-income', room.turnId);
        event(game, 1, 'mixed-income', 0, room.turnId);
        assert.equal(room.incomeAction, false, role);
        assert.equal(room.playerGold[1], gold + coins, role);
        assert.equal(room.playerHand[1], hand + cards, role);
        assert.equal(game.state.players[1].moneylenderPoints || 0, 0);
    }
});

test('Abbot and Vizier have the same income choices with or without the Philharmonic Hall', () => {
    for (const [role, source] of [['5_2', 'papal_residence'], ['4_4', 'sloboda']]) {
        for (const city of [[source], [source, 'money_changers']]) {
            for (const cards of [0, 1, 2]) {
                const game = enterTurn(role, city);
                const {room} = game;
                const gold = room.playerGold[1], hand = room.playerHand[1];
                event(game, 1, 'mixed-income', cards, room.turnId);
                assert.equal(room.incomeAction, false, role);
                assert.equal(room.playerGold[1], gold + 2 - cards, role);
                assert.equal(room.playerHand[1], hand + cards, role);
            }
        }
    }
});

test('Moneylender may still take points instead of splitting trade income', () => {
    const game = enterTurn('6_4', ['money_changers', 'exchange']);
    const hand = game.room.playerHand[1];
    event(game, 1, 'take-income', game.room.turnId);
    event(game, 1, 'mixed-income', 1, game.room.turnId);
    assert.equal(game.state.players[1].moneylenderPoints, 2);
    assert.equal(game.room.playerGold[1], 4);
    assert.equal(game.room.playerHand[1], hand);
});

test('only the current city enables the split, including immediately after construction', () => {
    const game = enterTurn('4_1', ['manor']);
    game.room.playerDistricts[0] = [district('money_changers')];
    game.room.playerGold[1] = 6;
    game.state.players[1].hand = [district('money_changers')];
    game.room.playerHand[1] = 1;
    event(game, 1, 'mixed-income', 1, game.room.turnId);
    assert.equal(game.room.incomeAction, true);
    event(game, 1, 'build', 0);
    assert.equal(game.room.playerGold[1], 0);
    event(game, 1, 'mixed-income', 1, game.room.turnId);
    assert.equal(game.room.playerHand[1], 1);
    assert.equal(game.room.incomeAction, false);
});

test('Philharmonic Hall grants no colour income to the Alchemist or Architect', () => {
    for (const role of ['6_2', '7_1']) {
        const game = enterTurn(role, ['money_changers', 'market', 'school_of_magic']);
        const hand = game.room.playerHand[1];
        assert.equal(game.room.incomeAction, false);
        event(game, 1, 'mixed-income', 1, game.room.turnId);
        assert.equal(game.room.playerHand[1], hand);
    }
});

test('Vizier and Trader preserve one ordinary build while building their own colour repeatedly', () => {
    for (const [role, types] of [['4_4', ['manor', 'sloboda', 'castle']], ['6_3', ['market', 'tavern', 'docks']]]) {
        const game = enterTurn(role, []);
        game.room.playerGold[1] = 40;
        game.state.players[1].hand = [types[0], types[1], 'temple', types[2], 'church'].map(district);
        delete game.state.players[1].hand[0].kind;
        game.room.playerHand[1] = 5;
        for (const remaining of [1, 1, 0, 0]) {
            event(game, 1, 'build', 0);
            assert.equal(game.room.buildDistricts, remaining);
        }
        event(game, 1, 'build', 0);
        assert.deepEqual(game.room.playerDistricts[1].map(card => card.type), [types[0], types[1], 'temple', types[2]]);
        assert.deepEqual(game.state.players[1].hand.map(card => card.type), ['church']);
        assert.equal(game.room.playerGold[1], 40 - [...types, 'temple'].reduce((cost, type) => cost + district(type).cost, 0));
        assert.equal(game.room.playerHand[1], 1);
    }
});

test('Vizier applies unlimited builds to the resulting colour of Mirror and Framework constructions', () => {
    for (const route of ['mirror', 'framework', 'framework-mirror']) {
        for (const type of ['palace', 'market']) {
            const free = route !== 'mirror';
            const game = enterTurn('4_4', free ? ['framework'] : []);
            game.room.buildDistricts = 0;
            game.room.playerGold[1] = free ? 0 : 6;
            game.state.players[1].hand = [district(route === 'framework' ? type : 'mirror_hall')];
            game.room.playerHand[1] = 1;
            game.room.playerDistricts[2] = [district(type)];
            if (route === 'mirror') event(game, 1, 'build-mirror', 0, 2, 0);
            else if (route === 'framework') event(game, 1, 'framework-action', 0, 0);
            else event(game, 1, 'framework-action', 0, 0, game.room.stateRevision, 2, 0);
            const success = type === 'palace';
            assert.deepEqual(game.room.playerDistricts[1].map(card => card.type), success ? ['palace'] : free ? ['framework'] : []);
            assert.equal(game.room.playerHand[1], success ? 0 : 1);
            assert.equal(game.room.playerGold[1], free || success ? 0 : 6);
            assert.equal(game.room.buildDistricts, 0);
        }
    }
});

test('Vizier still respects construction bans, duplicates and the price of noble districts', () => {
    for (const restriction of ['gold', 'judicial', 'shaman', 'duplicate', 'absolute-limit']) {
        const game = enterTurn('4_4', restriction === 'duplicate' ? ['palace'] : []);
        game.room.playerGold[1] = restriction === 'gold' ? 0 : 10;
        game.room.buildDistricts = restriction === 'absolute-limit' ? -1 : 0;
        game.room.buildingBan = restriction === 'judicial';
        game.state.players[1].shamanForbiddenKind = restriction === 'shaman' ? 4 : null;
        game.state.players[1].hand = [district('palace')];
        game.room.playerHand[1] = 1;
        const before = JSON.stringify(game.getSnapshot());
        event(game, 1, 'build', 0);
        assert.equal(JSON.stringify(game.getSnapshot()), before, restriction);
    }
});

test('Patriarch doubles all church sources and can build a church copy with Mirror Hall', () => {
    const game = enterTurn('5_4', ['temple', 'papal_residence', 'school_of_magic']);
    const gold = game.room.playerGold[1];
    event(game, 1, 'take-income', game.room.turnId);
    event(game, 1, 'take-income', game.room.turnId);
    assert.equal(game.room.playerGold[1], gold + 8);
    game.state.players[1].hand = ['market', 'mirror_hall'].map(district);
    game.room.playerHand[1] = 2;
    game.room.playerDistricts[2] = ['market', 'church'].map(district);
    event(game, 1, 'build', 0);
    event(game, 1, 'build-mirror', 1, 2, 0);
    assert.equal(game.room.playerHand[1], 2);
    event(game, 1, 'build-mirror', 1, 2, 1);
    assert.equal(game.room.playerDistricts[1].at(-1).type, 'church');
    assert.equal(game.room.playerHand[1], 1);
});

test('Patriarch can build and copy special districts but cannot build a colourless district', () => {
    for (const copy of [false, true]) {
        const game = enterTurn('5_4', []);
        game.room.playerGold[1] = 12;
        game.state.players[1].hand = ['stone_bridge', copy ? 'mirror_hall' : 'laboratory'].map(district);
        game.room.playerHand[1] = 2;
        game.room.playerDistricts[2] = ['stone_bridge', 'laboratory'].map(district);
        event(game, 1, 'build', 0);
        if (copy) event(game, 1, 'build-mirror', 1, 2, 0);
        assert.equal(game.room.playerHand[1], 2);
        if (copy) event(game, 1, 'build-mirror', 1, 2, 1);
        else event(game, 1, 'build', 1);
        assert.deepEqual(game.room.playerDistricts[1].map(card => card.type), ['laboratory']);
    }
});

test('Moneylender receives two gold on call and keeps the four trade points earned after building', () => {
    const game = enterTurn('6_4', ['exchange', 'school_of_magic']);
    assert.equal(game.room.playerGold[1], 4);
    game.state.players[1].hand = [district('market')];
    game.room.playerHand[1] = 1;
    event(game, 1, 'build', 0);
    const gold = game.room.playerGold[1];
    event(game, 1, 'take-income', game.room.turnId);
    event(game, 1, 'take-income', game.room.turnId);
    assert.equal(game.room.playerGold[1], gold);
    assert.deepEqual(game.room.playerScoreDetails[1].bonuses.find(b => b.id === 'moneylender'),
        {id: 'moneylender', label: 'Процентщица', points: 4});
    game.room.playerDistricts[1] = [];
    event(game, 1, 'take-resources', 'coins');
    event(game, 1, 'end-turn');
    const {game: restored} = createRoom();
    restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
    assert.equal(restored.room.playerScore[1], 4);
    game.userEvent('host', 'abort-game', []);
    assert.equal(game.room.playerScore[1], 4);
});

test('with Vizier the last seat in the draft circle gets the next draft, even if Vizier never acted', () => {
    const {game} = playingRoom();
    game.room.king = 2;
    game.room.characterInGame[3] = '4_4';
    game.room.playerSlots[1] = null;
    game.room.playerDistricts[0] = [district('memorial')];
    game.room.tookResource = true;
    event(game, 0, 'end-turn');
    assert.equal(game.room.phase, 1);
    assert.equal(game.room.king, 0);
    assert.equal(game.room.currentPlayer, 0);
    assert.equal(game.room.playerScore[0], 8);
});

test('the starting Vizier draft and the final Memorial use the current holder', () => {
    const {game} = createRoom();
    const roles = ['1_1', '2_1', '3_1', '4_4', '5_1', '6_1', '7_1', '8_1'];
    game.userEvent('host', 'start-game', [roles, [], null, {enabled: false}]);
    assert.equal(game.room.currentPlayer, game.state.firstCrownSlot);
    game.room.phase = 2;
    game.room.currentPlayer = 0;
    game.room.currentCharacter = '8_1';
    game.state.currentIndCharacter = 8;
    game.room.king = 2;
    game.room.ender = 0;
    game.room.playerDistricts[2] = [district('memorial')];
    game.room.tookResource = true;
    event(game, 0, 'end-turn');
    assert.equal(game.room.phase, 0);
    assert.equal(game.room.king, 2);
    assert.ok(game.room.playerScoreDetails[2].bonuses.some(b => b.id === 'memorial' && b.points === 5));
});

test('Collector validates the printed value of the resulting district for each payment route', () => {
    for (const [name, card, city, args, expected] of [
        ['build', 'castle', [], [0], 'castle'],
        ['build-necropolis', 'necropolis', ['market'], [0, 0], 'necropolis'],
        ['framework-action', 'theater', ['framework'], [0, 0], 'theater'],
        ['framework-action', 'palace', ['framework'], [0, 0], 'palace'],
        ['framework-action', 'market', ['framework'], [0, 0], 'framework'],
        ['build-mirror', 'mirror_hall', [], [0, 2, 0], undefined]
    ]) {
        const game = enterTurn('7_4', city);
        game.state.players[1].hand = [{...district(card), buildDiscount: 1}];
        game.room.playerHand[1] = 1;
        game.room.playerGold[1] = name === 'build' ? 3 : 10;
        game.room.playerDistricts[2] = [district('temple')];
        event(game, 1, name, ...args);
        assert.equal(game.room.playerDistricts[1].at(-1)?.type, expected);
        assert.equal(game.room.playerHand[1], expected === card && name !== 'build-mirror' ? 0 : 1);
    }
});

test('delayed income cannot claim another turn and the legacy Abbot can still split income', () => {
    for (const [role, source, command, choices] of [
        ['4_4', 'manor', 'mixed-income', [1]], ['5_2', 'temple', 'mixed-income', [1]],
        ['5_4', 'temple', 'take-income', []], ['6_4', 'market', 'take-income', []], ['8_4', 'prison', 'take-income', []]
    ]) {
        const game = enterTurn(role, [source]);
        for (const stale of [[], [game.room.turnId - 1]]) {
            event(game, 1, command, ...choices, ...stale);
            assert.equal(game.room.incomeAction, true, role);
        }
        if (role === '5_2') event(game, 1, 'abbat-income', 1);
        else event(game, 1, command, ...choices, game.room.turnId);
        assert.equal(game.room.incomeAction, false, role);
    }
});

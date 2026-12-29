import assert from "node:assert/strict";
import test from "node:test";
import {setImmediate as settle} from "node:timers/promises";
import api from "../public/setup.js";
import utils from "../utils.js";
import support from "../test-support/game.cjs";
import {hostedRoom, wire} from "../test-support/bot-host.mjs";

const {timer, playingRoom, district, createRoom} = support;
const send = (game, event, ...args) => game.userEvent("host", event, args);

test("a restored duel discards only from the remaining five roles", async t => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"], now: 1800000000000});
    let seed = 14;
    t.mock.method(Math, "random", () => (seed = seed * 16807 % 2147483647) / 2147483647);
    const {game} = hostedRoom(1);
    send(game, "add-bot");
    const {characters, districts} = api.getDefaultSetup(2);
    send(game, "start-game", characters, districts.unique, null, timer, districts.basic);
    send(game, "take-character", 6);
    const saved = wire(game.getSnapshot());
    send(game, "abort-game");
    const {game: restored, messages} = hostedRoom();
    restored.setSnapshot(saved);
    restored.userJoin({userId: "host", userName: "Host"});
    await settle();
    t.mock.timers.tick(1500);
    const bot = restored.room.currentPlayer;
    assert.equal(restored.state.players[bot].action, "discard");
    assert.equal(restored.state.players[bot].choose.length, 5);
    const stale = wire(restored.getSnapshot());
    stale.state.players[bot].choose = saved.state.players[bot].choose.concat("1_1");
    const old = createRoom().game;
    old.setSnapshot(stale);
    assert.equal(old.state.players[bot].choose, old.state.characterDeck);
    assert.equal(old.state.characterDeck.length, 5);
    await settle();
    t.mock.timers.tick(1500);
    assert.equal(restored.room.currentPlayer, 0);
    assert.deepEqual(messages.filter(m => m.event === "bot-task").map(m => m.data.view.player.choose.length), [6, 5]);
    send(restored, "abort-game");
});

test("a shorter crown hand leaves scarce colors for all three full hands", t => {
    t.mock.method(Math, "random", () => 0.99999);
    for (const crown of [0, 1, 2, 3]) for (const exactUnique of [false, true]) {
        const deck = utils.createDeck(4, {}, {manor: 10, temple: 10, tavern: 10, fortress: 3});
        const hands = utils.dealStartingHands(deck, 4, {balanced: true, handSize: 5, exactUnique,
            firstCrownReduction: {cards: 2, gold: 0}}, crown);
        hands.forEach((hand, seat) => {
            assert.equal(new Set(hand.map(c => c.kind)).size, seat === crown ? 3 : 4);
        });
        assert.equal(new Set([...deck, ...hands.flat()]).size, 33);
    }
});

test("archived Catacombs bonus is restored only for matching historical results", () => {
    const {game} = playingRoom({rules: {citySize: 2}});
    game.room.ender = 0;
    game.room.playerDistricts[0] = ["catacombs", "market", "manor"].map(district);
    game.state.players[0].hand = [];
    game.room.playerHand[0] = 0;
    send(game, "abort-game");
    const saved = wire(game.getSnapshot());
    delete saved.room.playerScoreDetails;
    Object.assign(saved.room, {gameEndReason: "completed", winnerPlayers: [0], winnerPlayer: 0});
    saved.room.playerScore[0] = 13;
    function restore() {
        const restored = createRoom().game;
        restored.setSnapshot(wire(saved));
        const score = api.getPlayerScoreDetails(restored.room, 0);
        assert.equal(score.nominal, 7);
        return score;
    }
    assert.equal(restore().total, 13);
    assert.equal(restore().bonuses.find(b => b.id === "catacombs").points, 2);
    saved.state.scoreRulesVersion = 1;
    assert.equal(restore().total, 11);
    delete saved.state.scoreRulesVersion;
    saved.room.playerDistricts[0][0].catacombsGold = 0;
    assert.equal(restore().total, 11);
});

test("multiple Observatories cannot overflow the resource count or lose drawn cards", () => {
    const {game} = playingRoom({rules: {resourceCards: Number.MAX_SAFE_INTEGER}});
    game.room.playerDistricts[0] = ["observatory", "observatory", "library"].map(district);
    const {districtDeck, districtDiscard, players} = game.state;
    const expected = new Set([...players[0].hand, ...districtDeck, ...districtDiscard]);
    send(game, "take-resources", "card");
    assert(game.room.tookResource);
    assert.deepEqual(new Set(players[0].hand), expected);
    assert.equal(districtDeck.length + districtDiscard.length, 0);
});

test("reallocating scarce colors preserves the first copy in each full hand", () => {
    for (let crown = 0; crown < 4; crown++) {
        const plan = api.getBalancedStartingPlan({4: 3, 5: 4, 6: 5, 8: 6}, 4,
            {balanced: true, handSize: 5, firstCrownReduction: {cards: 2}}, crown);
        plan.forEach((counts, slot) => assert.equal(Object.values(counts).filter(Boolean).length, slot === crown ? 3 : 4));
    }
});

for (const scholar of [false, true]) test("a bot continues an untagged legacy " + (scholar ? "Scholar" : "resource") + " choice", async t => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"], now: 1800000000000});
    const {game} = playingRoom();
    const player = game.state.players[0];
    if (scholar) {
        game.room.currentCharacter = "7_3";
        player.action = "scholar-action";
        send(game, "scholar-action");
    } else {
        player.action = "warlord-action";
        send(game, "take-resources", "card");
    }
    const saved = wire(game.getSnapshot());
    delete saved.state.players[0].chooseSource;
    saved.room.playerSlots[0] = null;
    const {game: restored, messages} = hostedRoom();
    restored.setSnapshot(saved);
    restored.userJoin({userId: "host", userName: "Host"});
    send(restored, "add-bot", 0, restored.room.stateRevision);
    await settle();
    const task = messages.find(m => m.event === "bot-task");
    assert.equal(task?.data.view.player.choose.length, scholar ? 7 : 2);
    t.mock.timers.tick(1600);
    assert.equal(restored.room.phase, 2);
    assert.equal(restored.state.players[0].hand.length, player.hand.length + 1);
    send(restored, "abort-game");
});

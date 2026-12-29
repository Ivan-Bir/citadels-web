"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {playingRoom, createRoom, district, chars} = require("../test-support/game.cjs");

const act = (game, slot, event, ...args) => game.userEvent(game.room.playerSlots[slot], event, args);
function drafted(roles, variants = [], rules = {}) {
    const result = playingRoom({rules});
    const {game} = result;
    game.room.characterInGame = chars.slice();
    for (const id of [...roles.flat(), ...variants]) game.room.characterInGame[Number(id.split("_")[0]) - 1] = id;
    game.room.characterFace = [];
    game.state.characterRoles = {};
    roles.forEach((ids, slot) => {
        game.state.players[slot].character = ids.slice();
        game.state.players[slot].action = null;
        game.room.playerCharacter[slot] = ids.map(() => 0);
        for (const id of ids) game.state.characterRoles[id] = slot;
    });
    game.state.currentIndCharacter = 0;
    game.room.phase = 1;
    game.room.currentPlayer = 3;
    game.state.players[3].action = "choose";
    const last = game.state.players[3].character.pop();
    game.room.playerCharacter[3].pop();
    game.state.characterDeck = [last, "unselected"];
    act(game, 3, "take-character", 0);
    return result;
}
function reconnect(game, messages, user) {
    game.userJoin({userId: user, userName: user});
    const last = event => messages.findLast(packet => packet.event === event).data;
    return {room: structuredClone(last("state")), player: structuredClone(last("player-state"))};
}
function finish(game) {
    const slot = game.room.currentPlayer;
    if (!game.room.tookResource) act(game, slot, "take-resources", "coins");
    act(game, slot, "end-turn");
}

test("Puppeteer swaps immediately, then places independent face-down predictions visible to the table", () => {
    const {game, messages} = drafted([["1_4"], ["4_1"], ["8_2"], ["6_1"]]);
    for (const [by, selections] of [[1, [1, 2]], [0, [1]], [0, [0, 2]], [0, [1, 1]], [0, [1, 7]]]) {
        act(game, by, "puppeteer-swap", game.room.turnId, selections);
        assert.deepEqual(reconnect(game, messages, "player-1").player.character, ["4_1"]);
        assert.deepEqual(reconnect(game, messages, "spectator").room.puppeteerMarks || [], []);
    }
    act(game, 0, "puppeteer-swap", game.room.turnId, [1, 2]);
    const exchange = messages.filter(m => m.data?.roleEffects?.some(e => e.type === "puppeteer-swap"));
    assert.equal(exchange.length, 1);
    assert.equal(exchange[0].data.sound, "puppeteer-swap");
    assert.deepEqual(exchange[0].data.roleEffects, [{type: "puppeteer-swap", slot: 0, firstSlot: 1, secondSlot: 2}]);
    assert.deepEqual(reconnect(game, messages, "player-1").player.character, ["8_2"]);
    assert.deepEqual(reconnect(game, messages, "player-2").player.character, ["4_1"]);
    const observer = reconnect(game, messages, "spectator");
    assert.deepEqual(observer.player, {});
    assert.deepEqual(observer.room.puppeteerMarks, [{slot: 1}, {slot: 2}]);
    assert.deepEqual(observer.room.playerCharacter[1], [0]);
    assert.deepEqual(observer.room.playerCharacter[2], [0]);
    for (const [slot, turn, target, guess] of [[1, game.room.turnId, 2, "4_1"], [0, 0, 1, "4_1"],
        [0, game.room.turnId, 1, "1_4"], [0, game.room.turnId, 3, "6_1"], [0, game.room.turnId, 2, "8_9"]]) {
        act(game, slot, "puppeteer-guess", turn, target, guess);
    }
    assert.deepEqual(game.state.players[0].puppeteerGuesses, []);
    act(game, 0, "puppeteer-guess", game.room.turnId, 1, "8_2");
    act(game, 0, "puppeteer-guess", game.room.turnId, 1, "4_1");
    assert.deepEqual(reconnect(game, messages, "host").player.puppeteerGuesses, [{slot: 1, guess: "8_2", gold: 1}]);
    assert.deepEqual(reconnect(game, messages, "spectator").room.puppeteerMarks, [{slot: 1, predicted: true}, {slot: 2}]);
    assert.equal(reconnect(game, messages, "player-3").player.puppeteerGuesses, undefined);
    act(game, 0, "puppeteer-swap", game.room.turnId, [2, 1]);
    finish(game);
    assert.equal(game.room.currentPlayer, 2);
    assert.deepEqual(game.room.puppeteerMarks, [{slot: 1, predicted: true}, {slot: 2}]);
    act(game, 0, "puppeteer-guess", game.room.turnId, 2, "4_1");
    assert.deepEqual(game.room.puppeteerMarks[1], {slot: 2});
});

test("the Puppeteer can swap two vacant roles and predict them without revealing either in advance", () => {
    const {game, messages} = drafted([["1_4"], ["8_2"], ["4_1"], ["6_1"]]);
    if (game.room.teamsLocked) game.userEvent("host", "toggle-lock", []);
    game.userEvent("player-1", "spectators-join", []);
    game.userEvent("player-2", "spectators-join", []);
    assert.deepEqual(game.room.playerSlots.slice(1, 3), [null, null]);
    act(game, 0, "puppeteer-swap", game.room.turnId, [1, 2]);
    assert.deepEqual(game.state.players[1].character, ["4_1"]);
    assert.deepEqual(game.state.players[2].character, ["8_2"]);
    act(game, 0, "puppeteer-guess", game.room.turnId, 1, "4_1");
    const snapshot = reconnect(game, messages, "spectator");
    assert.deepEqual(snapshot.room.puppeteerMarks, [{slot: 1, predicted: true}, {slot: 2}]);
    assert.deepEqual(snapshot.room.playerCharacter[1], [0]);
    assert.deepEqual(snapshot.room.playerCharacter[2], [0]);
    assert.deepEqual(snapshot.player, {});
    act(game, 0, "take-resources", "coins");
    const gold = game.room.playerGold[0];
    finish(game);
    assert.equal(game.room.currentPlayer, 1);
    assert.equal(game.room.puppeteerMarks[0].correct, true);
    assert.equal(game.room.playerGold[0], gold + 1);
});

test("the called player's own token reveals their post-swap prediction and rewards hits once across a snapshot", () => {
    for (const [first, second, firstHits, finalGold] of [
        ["8_2", "4_1", 1, 3], ["6_1", "4_1", 1, 1], ["8_2", "8_2", 0, 2], ["6_1", "8_2", 0, 0]
    ]) {
        const {game, messages} = drafted([["1_4"], ["4_1"], ["8_2"], ["6_1"]]);
        act(game, 0, "puppeteer-swap", game.room.turnId, [1, 2]);
        act(game, 0, "puppeteer-guess", game.room.turnId, 2, second);
        act(game, 0, "puppeteer-guess", game.room.turnId, 1, first);
        act(game, 0, "take-resources", "coins");
        const gold = game.room.playerGold[0];
        finish(game);
        const observer = reconnect(game, messages, "spectator").room;
        assert.equal(observer.currentCharacter, "4_1");
        assert.deepEqual(observer.puppeteerMarks, [{slot: 1, predicted: true}, {slot: 2, predicted: true, guess: second, correct: !!firstHits}]);
        assert.equal(observer.playerGold[0], gold + firstHits);
        const restored = createRoom();
        restored.game.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
        for (const g of [game, restored.game]) {
            finish(g);
            assert.equal(g.room.currentCharacter, "6_1");
            finish(g);
            assert.equal(g.room.currentCharacter, "8_2");
            assert.equal(g.room.currentPlayer, 1);
            assert.deepEqual(g.room.puppeteerMarks[0], {slot: 1, predicted: true, guess: first, correct: first === "8_2"});
            assert.equal(g.room.playerGold[0], gold + finalGold);
        }
        const awards = messages.filter(m => m.event === "state").flatMap(m => m.data.payoutReceipts || []).filter(r => r.role === "1_4");
        assert.deepEqual(awards.map(r => r.gold), [second === "4_1" && 1, first === "8_2" && 2].filter(Boolean));
        const hits = messages.filter(m => m.event === "state").flatMap(m => m.data.roleEffects || []).filter(e => e.type === "puppeteer-hit");
        assert.deepEqual(hits.map(e => e.role), [second === "4_1" && "4_1", first === "8_2" && "8_2"].filter(Boolean));
    }
});

test("the second placed token pays two first when the roles reveal in reverse order", () => {
    const {game} = drafted([["1_4"], ["4_1"], ["8_2"], ["6_1"]]);
    act(game, 0, "puppeteer-swap", game.room.turnId, [2, 1]);
    act(game, 0, "puppeteer-guess", game.room.turnId, 1, "8_2");
    act(game, 0, "puppeteer-guess", game.room.turnId, 2, "4_1");
    act(game, 0, "take-resources", "coins");
    const gold = game.room.playerGold[0];
    finish(game);
    assert.equal(game.room.currentCharacter, "4_1");
    assert.equal(game.room.playerGold[0], gold + 2);
    finish(game);
    finish(game);
    assert.equal(game.room.currentCharacter, "8_2");
    assert.equal(game.room.playerGold[0], gold + 3);
});

test("an interrupted Puppeteer turn keeps the swap and only the predictions actually placed", async t => {
    for (const predict of [false, true]) {
        const {game} = drafted([["1_4"], ["4_1"], ["8_2"], ["6_1"]]);
        act(game, 0, "puppeteer-swap", game.room.turnId, [1, 2]);
        if (predict) act(game, 0, "puppeteer-guess", game.room.turnId, 2, "4_1");
        const saved = JSON.parse(JSON.stringify(game.getSnapshot()));
        saved.room.timer = {kind: "main", ownerSlot: 0, character: "1_4", endsAt: Date.now() - 100};
        const restored = createRoom().game;
        t.after(() => restored.clearTurnTimer());
        restored.setSnapshot(saved);
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(restored.room.currentPlayer, 2);
        assert.equal(restored.room.currentCharacter, "4_1");
        assert.deepEqual(restored.room.puppeteerMarks, [{slot: 1}, predict ? {slot: 2, predicted: true, guess: "4_1", correct: true} : {slot: 2}]);
    }
});

test("legacy predictions follow their original roles across snapshot restore without repeating a reward", () => {
    const {game} = drafted([["1_4"], ["4_1"], ["8_2"], ["6_1"]]);
    act(game, 0, "puppeteer-swap", game.room.turnId, [1, 2]);
    act(game, 0, "puppeteer-guess", game.room.turnId, 2, "4_1");
    act(game, 0, "puppeteer-guess", game.room.turnId, 1, "8_2");
    finish(game);
    const saved = JSON.parse(JSON.stringify(game.getSnapshot()));
    saved.room.puppeteerMarks = [{slot: 1, guess: "4_1", correct: true}, {slot: 2}];
    saved.state.players[0].puppeteerGuesses = [{slot: 1, guess: "4_1"}, {slot: 2, guess: "8_2"}];
    const restored = createRoom().game;
    restored.setSnapshot(saved);
    const gold = restored.room.playerGold[0];
    assert.deepEqual(restored.room.puppeteerMarks.find(mark => mark.slot === 2), {slot: 2, predicted: true, guess: "4_1", correct: true});
    assert.deepEqual(restored.room.puppeteerMarks.find(mark => mark.slot === 1), {slot: 1, predicted: true});
    finish(restored); finish(restored);
    assert.equal(restored.room.playerGold[0], gold + 2);
    assert.deepEqual(restored.room.puppeteerMarks.find(mark => mark.slot === 1), {slot: 1, predicted: true, guess: "8_2", correct: true});
});

test("end-turn, skip and timeout discard drafts and keep a confirmed single Bandit token", async t => {
    for (const [role, confirmed] of [["1_4", false], ["2_4", false], ["2_4", true]]) {
        for (const method of ["finish", "skip", "timeout"]) {
            const fixture = drafted([[role], ["4_1"], ["8_2"], ["6_1"]]);
            let game = fixture.game;
            const turn = game.room.turnId;
            if (role === "1_4") act(game, 0, "puppeteer-swap", turn, [[1, "4_1"]]);
            else {
                selectMark(game, "4_1");
                if (confirmed) applyMark(game, "4_1");
            }
            if (method === "finish") finish(game);
            if (method === "skip") {
                game.room.playerSlots[0] = null;
                game.userEvent("host", "skip-empty-turn", [0, game.room.stateRevision]);
            }
            if (method === "timeout") {
                const saved = JSON.parse(JSON.stringify(game.getSnapshot()));
                saved.room.timer = {kind: "main", ownerSlot: 0, character: role, endsAt: Date.now() - 100};
                game = createRoom().game;
                t.after(() => game.clearTurnTimer());
                game.setSnapshot(saved);
                await new Promise(resolve => setTimeout(resolve, 20));
            }
            assert.equal(game.room.currentCharacter, "4_1");
            assert.equal(game.room.currentPlayer, 1);
            assert.equal(game.state.players[0].banditDraft, undefined);
            assert.deepEqual(game.room.puppeteerMarks, []);
            assert.deepEqual(game.room.banditMarks, confirmed ? {tribute: "4_1"} : {});
        }
    }
});

function selectMark(game, id) {
    act(game, game.room.currentPlayer, "bandit-mark", game.room.turnId, "select", id);
}
function applyMark(game, id) {
    act(game, game.room.currentPlayer, "bandit-mark", game.room.turnId, "apply", id);
}
function setHand(game, slot, types) {
    game.state.players[slot].hand = types.map(district);
    game.room.playerHand[slot] = types.length;
}
function savedRoom(game) {
    const restored = createRoom().game;
    restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
    return restored;
}

test("tokens remember click order, require eligible distinct roles, and reject duplicate or stale clicks", () => {
    const {game, messages} = drafted([["2_4", "4_1"], ["6_1"], ["7_1"], ["8_2"]]);
    game.room.characterFace = ["5_1"];
    game.room.assassined = "6_1";
    for (const id of ["2_4", "5_1", "6_1", "9_3"]) selectMark(game, id);
    applyMark(game, "8_2");
    act(game, 1, "bandit-mark", game.room.turnId, "select", "8_2");
    act(game, 0, "bandit-mark", game.room.turnId - 1, "select", "8_2");
    assert.equal(game.state.players[0].banditDraft, undefined);
    messages.length = 0;
    selectMark(game, "4_1");
    selectMark(game, "4_1");
    assert.equal(game.state.players[0].banditDraft, undefined);
    selectMark(game, "8_2");
    applyMark(game, "4_1");
    selectMark(game, "5_1");
    assert.ok(messages.every(m => m.event === "player-state" && m.target === "host"));
    assert.equal(reconnect(game, messages, "host").player.banditDraft, "8_2");
    assert.equal(reconnect(game, messages, "player-1").player.banditDraft, undefined);
    assert.deepEqual(reconnect(game, messages, "spectator").room.banditMarks, {});
    assert.deepEqual(game.room.banditMarks, {});
    const restored = savedRoom(game);
    applyMark(restored, "8_2");
    selectMark(restored, "4_1");
    assert.deepEqual(restored.room.banditMarks, {tribute: "8_2"});
    selectMark(game, "4_1");
    selectMark(game, "7_1");
    const spectator = reconnect(game, messages, "spectator");
    const sounds = messages.filter(m => m.event === "state" && m.data.sound === "bandit-place");
    assert.equal(sounds.length, 1);
    assert.deepEqual(sounds[0].data.banditMarks, {tribute: "8_2", share: "4_1"});
    assert.ok(sounds.every(m => m.target.has("host") && m.target.has("spectator")));
    assert.deepEqual(spectator.room.banditMarks, {tribute: "8_2", share: "4_1"});
    assert.equal(spectator.room.banditShareSlot, null);
    assert.deepEqual(spectator.player, {});
});

test("first token collects only what is available, once on reveal and before start bonuses", () => {
    for (const gold of [0, 2]) for (const count of [0, 3]) {
        const {game, messages} = drafted([["2_4"], ["6_1"], ["7_1"], ["8_1"]]);
        selectMark(game, "6_1");
        applyMark(game, "6_1");
        act(game, 0, "take-resources", "coins");
        const before = game.room.playerGold[0];
        game.room.playerGold[1] = gold;
        setHand(game, 0, []);
        setHand(game, 1, ["temple", "market", "manor"].slice(0, count));
        act(game, 0, "end-turn");
        const receipts = messages.flatMap(m => m.data?.payoutReceipts || []);
        assert.deepEqual(receipts, gold || count ? [{slot: 0, character: "2_4", role: "2_4",
            gold: Math.min(gold, 1), cards: Math.min(count, 1)}] : []);
        assert.equal(game.room.playerGold[0], before + Math.min(gold, 1));
        assert.equal(game.room.playerGold[1], Math.max(0, gold - 1) + 1);
        assert.equal(game.room.playerHand[0], Math.min(count, 1));
        assert.equal(game.room.playerHand[1], Math.max(0, count - 1));
        const restored = savedRoom(game);
        assert.deepEqual(restored.room.playerGold, game.room.playerGold);
        assert.deepEqual(restored.state.players[0].hand, game.state.players[0].hand);
        finish(restored);
        assert.equal(restored.room.playerGold[0], game.room.playerGold[0]);
    }
});

test("the share token taxes each actual resource receipt, including Library, gold mine, Laboratory and a later Cardinal sale", () => {
    const {game} = drafted([["2_4"], ["4_1"], ["5_3"], ["8_1"]]);
    selectMark(game, "7_1"); // Hidden, unassigned role.
    selectMark(game, "4_1");
    setHand(game, 0, []);
    setHand(game, 1, ["palace"]);
    game.state.districtDeck = ["temple", "prison", "manor", "market", "barracks"].map(district);
    game.room.playerDistricts[1] = ["library", "gold_mine", "laboratory", "forgery"].map(district);
    finish(game);
    const initial = game.room.playerGold[0];
    const coinsGame = savedRoom(game);
    const victimGold = coinsGame.room.playerGold[1];
    act(coinsGame, 1, "take-resources", "coins");
    assert.deepEqual([coinsGame.room.playerGold[0], coinsGame.room.playerGold[1]], [initial + 1, victimGold + 2]);
    act(game, 1, "take-resources", "card");
    assert.equal(game.room.playerHand[0], 1);
    assert.equal(game.room.playerHand[1], 2);
    assert.equal(game.state.players[1].hand[0].type, "palace");
    assert.deepEqual([game.state.players[0].hand[0].type, game.state.players[1].hand[1].type].sort(), ["prison", "temple"]);
    act(game, 1, "laboratory-action", 0, 2);
    assert.equal(game.room.playerGold[0], initial + 1);
    act(game, 1, "forgery-action", 3);
    assert.equal(game.room.playerHand[0], 2);
    assert.equal(game.room.playerHand[1], 3);
    finish(game);
    const restored = savedRoom(game);
    assert.equal(restored.room.banditShareSlot, 1);
    setHand(restored, 2, ["castle", "harbor", "monastery"]);
    restored.room.playerGold[2] = 2;
    restored.room.playerGold[1] = 6;
    act(restored, 2, "cardinal-sell", 1, 0, [1, 2]);
    assert.equal(restored.room.playerGold[1], 4);
    assert.equal(restored.room.playerHand[0], 3);
    assert.equal(restored.room.playerHand[1], 4);
    assert.deepEqual([restored.state.players[0].hand.at(-1).type, restored.state.players[1].hand.at(-1).type].sort(),
        ["harbor", "monastery"]);
    finish(restored);
    act(restored, 3, "destroy", 1, 0);
    assert.equal(restored.room.playerDistricts[1].length, 4);
    finish(restored);
    assert.equal(restored.room.banditShareSlot, null);
    assert.deepEqual(restored.room.banditMarks, {});
});

test("a marked Cardinal finances construction directly with the buyer's gold and owes no share from the sale", () => {
    const {game} = drafted([["2_4"], ["5_3"], ["6_1"], ["8_1"]]);
    selectMark(game, "3_1");
    selectMark(game, "5_3");
    finish(game);
    assert.equal(game.room.banditShareSlot, 1);
    setHand(game, 1, ["castle", "harbor", "monastery"]);
    setHand(game, 2, ["temple"]);
    game.room.playerGold[1] = 2;
    game.room.playerGold[2] = 6;
    const banditGold = game.room.playerGold[0];
    const banditHand = game.state.players[0].hand.slice();
    act(game, 1, "cardinal-sell", 2, 0, [1, 2]);
    assert.equal(game.room.playerDistricts[1].at(-1).type, "castle");
    assert.equal(game.room.playerGold[1], 0);
    assert.equal(game.room.playerGold[2], 4);
    assert.equal(game.room.playerGold[0], banditGold);
    assert.deepEqual(game.state.players[0].hand, banditHand);
    assert.deepEqual(game.state.players[2].hand.map(card => card.type), ["temple", "harbor", "monastery"]);
});

test("a marked Architect shares the two startup cards, but an ordinary one-card choice is not split", () => {
    const {game} = drafted([["2_4"], ["7_1"], ["8_1"], ["6_1"]]);
    selectMark(game, "3_1");
    selectMark(game, "7_1");
    setHand(game, 0, []);
    setHand(game, 1, []);
    finish(game);
    assert.equal(game.room.banditShareSlot, null);
    finish(game);
    assert.equal(game.room.banditShareSlot, 1);
    assert.equal(game.room.playerHand[0], 1);
    assert.equal(game.room.playerHand[1], 1);
    act(game, 1, "take-resources", "card");
    act(game, 1, "take-card", 0);
    assert.equal(game.room.playerHand[0], 1);
    assert.equal(game.room.playerHand[1], 2);
});

test("a marked Alchemist shares the actual end-of-turn reimbursement separately", () => {
    const {game, messages} = drafted([["2_4"], ["6_2"], ["7_1"], ["8_1"]]);
    selectMark(game, "3_1");
    selectMark(game, "6_2");
    finish(game);
    game.room.playerGold[1] = 6;
    setHand(game, 1, ["palace"]);
    act(game, 1, "take-resources", "coins");
    act(game, 1, "build", 0);
    const before = game.room.playerGold[0];
    messages.length = 0;
    act(game, 1, "end-turn");
    assert.equal(game.room.playerGold[0], before + 2);
    assert.equal(game.room.playerGold[1], 5);
    const packet = messages.find(m => m.event === "state" && m.data.payoutReceipts);
    assert.ok(packet.target.has("spectator"));
    assert.deepEqual(packet.data.payoutReceipts, [
        {slot: 0, character: "2_4", role: "2_4", gold: 2, cards: 0},
        {slot: 1, character: "6_2", role: "6_2", gold: 3, cards: 0}
    ]);
    assert.equal(game.getSnapshot().room.payoutReceipts, undefined);
});

test("Magistrate refund is shared even while the Magistrate controls the response", () => {
    const {game, messages} = drafted([["2_4"], ["4_1"], ["1_3"], ["8_1"]]);
    act(game, 2, "magistrate-character", "4_1", "6_1", "7_1");
    finish(game);
    selectMark(game, "3_1");
    selectMark(game, "4_1");
    finish(game);
    game.room.playerGold[1] = 4;
    setHand(game, 1, ["castle"]);
    act(game, 1, "build", 0);
    assert.equal(game.room.currentPlayer, 2);
    const before = game.room.playerGold[0];
    act(game, 2, "magistrate-open", "yes");
    assert.equal(game.room.playerGold[0], before + 2);
    assert.equal(game.room.playerGold[1], 2);
    const packet = messages.find(m => m.data?.cityAction?.type === "confiscate");
    assert.deepEqual(packet.data.payoutReceipts, [
        {slot: 0, character: "2_4", role: "2_4", gold: 2, cards: 0},
        {slot: 1, character: "4_1", role: "1_3", gold: 2, cards: 0}
    ]);
    assert.equal(game.room.playerDistricts[2][0].type, "castle");
});

test("after reveal all four rank-eight roles respect the second token while other targets remain legal", () => {
    for (const role of ["8_1","8_2","8_3","8_4"]) {
        const {game} = drafted([["2_4"], ["4_1"], [role], ["6_1"]]);
        selectMark(game, "3_1");
        selectMark(game, "4_1");
        assert.equal(game.room.banditShareSlot, null);
        finish(game); finish(game); finish(game);
        const restored = savedRoom(game);
        restored.room.playerDistricts[1] = [district("temple")];
        restored.room.playerDistricts[2] = [district("manor")];
        restored.room.playerDistricts[3] = [district("temple")];
        restored.room.playerGold[2] = 10;
        const run = target => {
            if (role === "8_1") act(restored, 2, "destroy", target, 0);
            if (role === "8_2") act(restored, 2, "exchange-districts", 0, target, 0);
            if (role === "8_3") act(restored, 2, "seize-district", target, 0);
            if (role === "8_4") act(restored, 2, "strategist-return", target, 0, restored.room.stateRevision);
        };
        run(1);
        assert.deepEqual(restored.room.playerDistricts[1], [district("temple")]);
        run(3);
        assert.equal(restored.state.players[2].action, null);
    }
});

test("the Witch may activate her Tower only after taking control of the bewitched role", () => {
    for (const resourceFirst of [true, false]) {
        const {game} = drafted([["1_2"], ["4_1"], ["5_1"], ["8_1"]]);
        const tower = district("divination_tower");
        game.room.playerDistricts[0] = [tower];
        const tryTower = () => act(game, 0, "divination-tower-action", 0);
        tryTower();
        assert.equal(game.state.players[0].action, "witch-action");
        if (resourceFirst) {
            act(game, 0, "take-resources", "card");
            act(game, 0, "take-card", 0);
            assert.equal(game.room.tookResource, true);
        }
        act(game, 0, "bewitch-character", "4_1");
        tryTower();
        assert.equal(game.room.phase, 2);
        assert.equal(tower.actionsUsed, undefined);
        finish(game);
        assert.equal(game.room.currentPlayer, 1);
        tryTower();
        assert.equal(game.room.phase, 2);
        act(game, 1, "take-resources", "coins");
        assert.equal(game.room.currentPlayer, 0);
        tryTower();
        assert.equal(game.state.players[0].action, "district-peek");
        assert.equal(tower.actionsUsed.divination_tower, game.room.turnId);
    }
});

test("Bishop shields its city on reveal or the Witch's city only upon taking control", () => {
    for (const mode of ["normal", "witch", "killed", "blackmailed"]) {
        const {game, messages} = drafted([[mode === "witch" ? "1_2" : "1_1"], ["4_1"], ["5_1"], ["8_1"]]);
        const shields = () => messages.filter(m => m.event === "state" && m.data.cityAction?.type === "bishop")
            .map(m => m.data.cityAction.slot);
        if (mode === "witch") act(game, 0, "bewitch-character", "5_1");
        if (mode === "killed") act(game, 0, "kill-character", "5_1");
        if (mode === "blackmailed") game.room.blackmailed = ["5_1"];
        finish(game);
        assert.deepEqual(shields(), []);
        finish(game);
        if (mode === "witch") {
            assert.deepEqual(shields(), []);
            const omens = () => messages.filter(m => m.event === "state").flatMap(m => m.data.roleEffects || []);
            assert.deepEqual(omens(), [{type: "witch-awakens", slot: 0, character: "1_2", targetSlot: 2}]);
            act(game, 2, "take-resources", "card");
            assert.deepEqual(shields(), []);
            act(game, 2, "take-card", 0);
            assert.equal(game.room.currentPlayer, 0);
            assert.deepEqual(omens()[1], {type: "possession", slot: 0, character: "1_2", targetSlot: 2, role: "5_1"});
        }
        assert.deepEqual(shields(), mode === "killed" ? [] : mode === "witch" ? [0] : [2]);
        assert.equal(game.getSnapshot().room.cityAction, undefined);
    }
});

test("blackmail shows both sides of the bribe or full collection, with roses only on a genuine reveal", () => {
    for (const [genuine, pay, open, gold] of [[true, false, true, 7], [true, false, true, 0], [false, false, true, 7],
        [true, false, false, 7], [false, true, false, 7], [true, true, false, 1]]) {
        const {game, messages} = drafted([["2_2"], ["4_1"], ["5_1"], ["8_1"]]);
        act(game, 0, "threat-character", genuine ? "4_1" : "5_1", genuine ? "5_1" : "4_1");
        finish(game);
        act(game, 1, "take-resources", "coins");
        game.room.playerGold[1] = gold;
        act(game, 1, "blackmailed-response", pay ? "yes" : "no");
        const responses = () => messages.findLast(m => m.event === "state" && m.target.has("spectator"))
            .data.roleHistory["2_2"].actions.filter(action => !["resource", "threat"].includes(action.type));
        const refusal = {type: "refuse-bribe", roles: ["4_1"]};
        if (!pay) {
            assert.deepEqual(responses(), [refusal]);
            act(game, 0, "blackmailed-open", open ? "yes" : "no");
        }
        const packets = messages.filter(m => m.event === "state");
        assert.deepEqual(packets.flatMap(m => m.data.roleEffects || []),
            !pay && open && genuine ? [{type: "roses", slot: 0, character: "2_2"}] : []);
        const amount = pay ? Math.floor(gold / 2) : genuine && open ? gold : 0;
        assert.deepEqual(responses(), [pay ? {type: "bribe", roles: ["4_1"], gold: amount}
            : genuine && open ? {type: "blackmail", roles: ["4_1"], gold: amount} : refusal]);
        const receipts = amount ? [
            {slot: 0, character: "2_2", role: "2_2", gold: amount, cards: 0},
            {slot: 1, character: "4_1", role: "2_2", gold: -amount, cards: 0}
        ] : [];
        assert.deepEqual(packets.flatMap(m => m.data.payoutReceipts || []).filter(r => r.role === "2_2"), receipts);
        if (!pay && amount) assert.deepEqual(packets.find(m => m.data.roleEffects).data.payoutReceipts, receipts);
        assert.equal(game.room.playerGold[1], gold - amount);
    }
});

test("revealing the second letter after reconnect updates only that role's refusal", () => {
    const {game} = drafted([["2_2"], ["4_1"], ["5_1"], ["8_1"]]);
    act(game, 0, "threat-character", "5_1", "4_1");
    finish(game);
    act(game, 1, "take-resources", "coins");
    act(game, 1, "blackmailed-response", "no");
    act(game, 0, "blackmailed-open", "no");
    finish(game);
    act(game, 2, "take-resources", "coins");
    const gold = game.room.playerGold[2];
    act(game, 2, "blackmailed-response", "no");
    const first = {type: "refuse-bribe", roles: ["4_1"]};
    const restored = createRoom().game;
    restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
    const actions = restored.room.roleHistory["2_2"].actions;
    assert.deepEqual(actions.slice(-2), [first, {type: "refuse-bribe", roles: ["5_1"]}]);
    act(restored, 0, "blackmailed-open", "yes");
    assert.deepEqual(actions.slice(-2), [first, {type: "blackmail", roles: ["5_1"], gold}]);
});

test("revealing blackmail as the Witch shows the full loss separately from the Merchant's bonus", () => {
    const {game, messages} = drafted([["1_2"], ["2_2"], ["6_1"], ["8_1"]]);
    act(game, 0, "bewitch-character", "2_2");
    finish(game);
    act(game, 1, "take-resources", "coins");
    act(game, 0, "threat-character", "6_1", "8_1");
    finish(game);
    act(game, 2, "take-resources", "coins");
    const gold = game.room.playerGold[2];
    act(game, 2, "blackmailed-response", "no");
    assert.deepEqual(game.room.roleHistory["1_2"].actions.at(-1), {type: "refuse-bribe", roles: ["6_1"]});
    act(game, 0, "blackmailed-open", "yes");
    assert.deepEqual(game.room.roleHistory["1_2"].actions.at(-1), {type: "blackmail", roles: ["6_1"], gold});
    assert.deepEqual(game.room.roleHistory["2_2"].actions.map(action => action.type), ["resource"]);
    const reveal = messages.find(m => m.data?.roleEffects?.some(e => e.type === "roses")).data;
    assert.deepEqual(reveal.payoutReceipts, [
        {slot: 0, character: "1_2", role: "2_2", gold, cards: 0},
        {slot: 2, character: "6_1", role: "2_2", gold: -gold, cards: 0}
    ]);
    assert.equal(reveal.abilityGain.gold, 1);
    assert.equal(game.room.playerGold[2], 1);
    assert.equal(game.getSnapshot().room.payoutReceipts, undefined);
});

test("the Thief's transfer appears on its controller and victim only when gold is stolen", () => {
    for (const witched of [false, true]) for (const gold of [0, 3]) {
        const {game, messages} = drafted([[witched ? "1_2" : "1_1"], ["2_1"], ["3_1"], ["8_1"]]);
        if (witched) act(game, 0, "bewitch-character", "2_1");
        finish(game);
        if (witched) act(game, 1, "take-resources", "coins");
        const slot = witched ? 0 : 1;
        game.room.playerGold[2] = gold;
        act(game, slot, "rob-character", "3_1");
        assert.equal(game.room.robbed, "3_1");
        assert.ok(!messages.some(m => m.data?.payoutReceipts?.some(receipt => receipt.role === "2_1")));
        finish(game);
        const receipts = messages.flatMap(m => m.data?.payoutReceipts || []).filter(receipt => receipt.role === "2_1");
        assert.deepEqual(receipts, gold ? [
            {slot, character: witched ? "1_2" : "2_1", role: "2_1", gold, cards: 0},
            {slot: 2, character: "3_1", role: "2_1", gold: -gold, cards: 0}
        ] : []);
    }
});

test("stealing from or paying a threat to another own character adds no loss receipt", () => {
    const stolen = drafted([["1_1"], ["2_1", "3_1"], ["4_1"], ["8_1"]]);
    finish(stolen.game);
    act(stolen.game, 1, "rob-character", "3_1");
    act(stolen.game, 1, "take-resources", "coins");
    stolen.game.room.playerGold[1] = 3;
    finish(stolen.game);
    assert.equal(stolen.game.room.currentCharacter, "3_1");
    assert.equal(stolen.game.room.playerGold[1], 3);
    assert.deepEqual(stolen.messages.flatMap(m => m.data?.payoutReceipts || []).filter(r => r.role === "2_1"), []);

    for (const pay of [true, false]) {
        const {game, messages} = drafted([["2_2", "4_1"], ["5_1"], ["6_1"], ["8_1"]]);
        act(game, 0, "threat-character", "4_1", "5_1");
        finish(game);
        act(game, 0, "take-resources", "coins");
        game.room.playerGold[0] = 7;
        act(game, 0, "blackmailed-response", pay ? "yes" : "no");
        if (!pay) act(game, 0, "blackmailed-open", "yes");
        assert.equal(game.room.playerGold[0], 7);
        const receipts = messages.flatMap(m => m.data?.payoutReceipts || []).filter(r => r.role === "2_2");
        assert.ok(!receipts.some(r => r.gold < 0));
        if (!pay) assert.deepEqual(receipts, []);
    }
});

test("the Witch who plays Bandit owns the receipts; the Witch who takes a marked role inherits its ongoing effect", () => {
    for (const banditWitched of [true, false]) {
        const {game, messages} = drafted([["1_2"], ["2_4"], ["3_1"], ["8_1"]]);
        const protectedSlots = () => messages.flatMap(m => m.data?.roleEffects || [])
            .filter(e => e.type === "bandit-protection").map(e => e.slot);
        act(game, 0, "bewitch-character", banditWitched ? "2_4" : "3_1");
        finish(game);
        if (banditWitched) act(game, 1, "take-resources", "coins");
        selectMark(game, "4_1"); selectMark(game, "3_1");
        assert.deepEqual(protectedSlots(), []);
        finish(game);
        const recipient = banditWitched ? 0 : 1;
        assert.equal(game.room.banditShareSlot, 2);
        const before = game.room.playerGold[recipient];
        act(game, 2, "take-resources", "coins");
        assert.equal(game.room.playerGold[recipient], before + 1);
        assert.equal(game.room.banditShareSlot, banditWitched ? 2 : 0);
        assert.deepEqual(protectedSlots(), banditWitched ? [2] : [2, 0]);
    }
});

for (const share of [false, true]) {
    test(`Magician swaps full hands with Bandit sharing ${share ? "enabled" : "disabled"}; building creates no extra transfer`, () => {
        for (const otherSlot of [0, 2]) {
            const {game, messages} = drafted([["2_4"], ["3_1"], ["4_1"], ["8_1"]], [], {banditShareOnMagicianExchange: share});
            selectMark(game, "7_1");
            selectMark(game, "3_1");
            finish(game);
            setHand(game, 0, []);
            setHand(game, 1, ["prison"]);
            setHand(game, otherSlot, ["market", "temple", "tavern"]);
            game.room.playerGold[1] = 5;
            const outgoing = game.state.players[1].hand.slice();
            const incoming = game.state.players[otherSlot].hand.slice();
            act(game, 1, "exchange-hand", otherSlot, []);
            const swaps = messages.filter(m => m.event === "state").flatMap(m => m.data.roleEffects || []).filter(e => e.type === "magician-swap");
            assert.deepEqual(swaps, [{type: "magician-swap", slot: 1, character: "3_1", targetSlot: otherSlot, sent: 1, received: share ? 2 : 3}]);
            const paidCards = incoming.filter(card => !game.state.players[1].hand.includes(card));
            assert.equal(paidCards.length, share ? 1 : 0);
            assert.deepEqual(game.state.players[otherSlot].hand, otherSlot === 0 ? [...outgoing, ...paidCards] : outgoing);
            assert.deepEqual(game.state.players[0].hand, otherSlot === 0 ? [...outgoing, ...paidCards] : paidCards);
            assert.deepEqual(game.state.players[1].hand, incoming.filter(card => !paidCards.includes(card)));
            const banditHand = game.state.players[0].hand.slice();
            const [building, ...remaining] = game.state.players[1].hand;
            assert.ok(["market", "temple", "tavern"].includes(building.type));
            messages.length = 0;
            act(game, 1, "build", 0);
            assert.equal(game.room.playerDistricts[1].at(-1), building);
            assert.deepEqual(game.state.players[1].hand, remaining);
            assert.deepEqual(game.state.players[0].hand, banditHand);
            assert.equal(game.room.playerHand[0], banditHand.length);
            assert.equal(game.room.playerHand[1], remaining.length);
            assert.equal(messages.some(m => m.data?.payoutReceipts), false);
        }
    });

    test(`Magician replaces cards from the deck with Bandit sharing ${share ? "enabled" : "disabled"} and refreshes Map Room scores`, () => {
        const {game, messages} = drafted([["2_4"], ["3_1"], ["4_1"], ["8_1"]], [], {banditShareOnMagicianExchange: share});
        selectMark(game, "7_1");
        selectMark(game, "3_1");
        setHand(game, 0, []);
        setHand(game, 1, ["temple", "church", "palace"]);
        game.room.playerDistricts[0] = [district("map_room")];
        game.room.playerDistricts[1] = [district("map_room")];
        finish(game);
        game.state.districtDeck = ["market", "watchtower"].map(district);
        const incoming = game.state.districtDeck.slice();
        act(game, 1, "exchange-hand", 1, [0, 1]);
        assert.equal(game.room.playerHand[0], share ? 1 : 0);
        assert.equal(game.room.playerHand[1], share ? 2 : 3);
        assert.equal(game.state.players[1].hand[0].type, "palace");
        assert.deepEqual(new Set([...game.state.players[0].hand, ...game.state.players[1].hand.slice(1)]), new Set(incoming));
        const receipts = messages.filter(m => m.event === "state").flatMap(m => m.data.payoutReceipts || []);
        assert.deepEqual(receipts.filter(r => r.role === "2_4").map(r => r.cards), share ? [1] : []);
        assert.deepEqual(receipts.filter(r => r.role === "3_1"), [{slot: 1, character: "3_1", role: "3_1", exchanged: 2}]);
        for (const slot of [0, 1]) {
            const score = game.room.playerScoreDetails[slot].bonuses.find(b => b.id === "map_room");
            assert.equal(score?.points || 0, game.room.playerHand[slot]);
        }
    });
}

test("a Bandit may skip both tokens; a restored former ransom pair does not impose a new tax or city restriction", () => {
    const {game} = drafted([["2_4"], ["4_1"], ["7_1"], ["8_1"]]);
    const snapshot = JSON.parse(JSON.stringify(game.getSnapshot()));
    snapshot.room.banditMarks = ["3_1", "4_1"];
    delete snapshot.room.banditShareSlot;
    snapshot.state.banditRecipient = 0;
    snapshot.state.players[0].action = null;
    const restored = createRoom().game;
    restored.setSnapshot(snapshot);
    assert.equal(restored.state.players[0].action, "bandit-action");
    finish(restored);
    const before = restored.room.playerGold[0];
    act(restored, 1, "take-resources", "coins");
    assert.equal(restored.room.playerGold[0], before);
    assert.deepEqual(restored.room.banditMarks, {});
    assert.equal(restored.room.banditShareSlot, null);
});

test("separate end-of-turn districts round independently, including each pair drawn from a Park", () => {
    const {game} = drafted([["2_4"], ["4_1"], ["5_1"], ["8_1"]]);
    selectMark(game, "7_1"); selectMark(game, "4_1");
    game.room.playerDistricts[1] = ["artisans_court", "artisans_court", "park", "park"].map(district);
    finish(game);
    act(game, 1, "take-resources", "coins");
    const [banditGold, victimGold] = [game.room.playerGold[0], game.room.playerGold[1]];
    setHand(game, 0, []); setHand(game, 1, []);
    game.state.districtDeck = ["temple", "market", "castle", "prison"].map(district);
    act(game, 1, "end-turn");
    assert.equal(game.room.playerGold[1], victimGold + 2);
    assert.equal(game.room.playerGold[0], banditGold);
    for (const slot of [0, 1]) {
        const hand = game.state.players[slot].hand;
        assert.equal(hand.length, 2);
        assert.ok(["temple", "market"].includes(hand[0].type));
        assert.ok(["castle", "prison"].includes(hand[1].type));
    }
});

test("an old Bandit can place new tokens after finishing a restored card choice", () => {
    const {game} = drafted([["2_4"], ["4_1"], ["7_1"], ["8_1"]]);
    act(game, 0, "take-resources", "card");
    const snapshot = JSON.parse(JSON.stringify(game.getSnapshot()));
    snapshot.state.players[0].action = null;
    snapshot.room.banditMarks = ["4_1", "7_1"];
    const restored = createRoom().game;
    restored.setSnapshot(snapshot);
    act(restored, 0, "take-card", 0);
    selectMark(restored, "7_1");
    applyMark(restored, "7_1");
    assert.deepEqual(restored.room.banditMarks, {tribute: "7_1"});
});

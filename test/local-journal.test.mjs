import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, readdirSync, readFileSync, statSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setImmediate as settle} from "node:timers/promises";
import support from "../test-support/game.cjs";
import api from "../public/setup.js";
import {createJournal} from "../bot/tools/local-journal.cjs";
import {hostedRoom} from "../test-support/bot-host.mjs";

const send = (game, event, ...args) => game.userEvent("host", event, args);
const files = dir => readdirSync(dir).filter(f => f.endsWith(".jsonl")).map(f => join(dir, f));
const read = path => readFileSync(path, "utf8").trim().split("\n").map(JSON.parse);
function local(t, bots = 5) {
    t.mock.timers.enable({apis: ["setTimeout"]});
    const dir = mkdtempSync(join(tmpdir(), "citadels-journal-"));
    t.after(() => rmSync(dir, {recursive: true, force: true}));
    const {game, messages} = hostedRoom(0);
    assert.equal(game.localJournal, undefined);
    game.localJournal = createJournal(game, dir);
    game.userJoin({userId: "host", userName: "Do not save this name"});
    send(game, "players-join", 0);
    for (let i = 0; i < bots; i++) send(game, "add-bot");
    return {game, messages, dir};
}
function start(game, timed = false) {
    const setup = api.getDefaultSetup(6);
    const timer = timed ? {...setup.timer, enabled: true} : support.timer;
    send(game, "start-game", setup.characters, setup.districts.unique, null, timer, setup.districts.basic);
    assert.equal(game.room.phase, 1);
}

test("local bot journals preserve decisions from the opening deal, not rejected inputs or session data", async t => {
    const {game, messages, dir} = local(t);
    game.room.chatLastMessages = [{text: "private chat"}];
    game.room.authUsers = {host: "private profile"};
    t.mock.method(Math, "random", () => 0.9999);
    start(game);
    const {room, state} = game;
    const [path] = files(dir);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(room.currentPlayer, 0);
    const offer = [...state.players[0].choose];
    const hand = state.players[0].hand.map(c => c.type);
    send(game, "take-resources", "coins");
    send(game, "end-turn");
    assert.equal(read(path).length, 1);
    send(game, "take-character", 1);
    const [opening, decision] = read(path);
    assert.equal(opening.type, "start");
    assert.deepEqual(opening.player.hand.map(c => c.type), hand);
    assert.deepEqual(decision.before.choose, offer);
    assert.equal(decision.selected, offer[1]);
    assert.equal(decision.player.choose, undefined);
    assert.deepEqual(decision.player.character, [offer[1]]);
    assert.equal(decision.bot, false);
    await settle();
    t.mock.timers.tick(1500);
    const bot = read(path).at(-1);
    assert.equal(bot.bot, true);
    assert.equal(bot.event, "take-character");
    assert.equal(bot.args, undefined);
    assert.equal(bot.selected, undefined);
    assert.equal(bot.before, undefined);
    send(game, "abort-game");
    const rows = read(path);
    assert.equal(rows.at(-2).event, "abort-game");
    assert.equal(rows.at(-1).type, "finish");
    assert.equal(rows.at(-1).room.gameEndReason, "aborted");
    assert.ok(offer.includes(rows.at(-1).botCommands[0].selected));
    assert.doesNotMatch(readFileSync(path, "utf8"), /private chat|private profile|Do not save|cit-bot-|host|districtDeck"|playerSlots|authUsers/);
    assert.ok(!messages.some(m => JSON.stringify(m.data)?.includes("localJournal")));
    start(game);
    assert.equal(files(dir).length, 2);
    assert.deepEqual(rows, read(path));
    send(game, "abort-game");
});

test("a timeout after restoring a snapshot continues the same journal", async t => {
    const {game, dir} = local(t);
    t.mock.method(Math, "random", () => 0.9999);
    start(game, true);
    await settle();
    const saved = JSON.parse(JSON.stringify(game.getSnapshot()));
    game.clearTurnTimer();
    const {game: restored} = support.createRoom(0);
    restored.localJournal = createJournal(restored, dir);
    restored.setSnapshot(saved);
    const [path] = files(dir);
    assert.equal(read(path).at(-1).type, "resume");
    t.mock.timers.tick(saved.room.timer.durationMs + 1);
    const timeout = read(path).find(r => r.event === "timeout");
    assert.equal(timeout.automatic, "choose");
    assert.equal(timeout.slot, 0);
    assert.equal(timeout.player.character[0], timeout.before.choose.at(-1));
    assert.equal(files(dir).length, 1);
    send(restored, "abort-game");
});

test("a private Bandit mark and its retraction both count without changing the public revision", t => {
    const {game, dir} = local(t);
    start(game);
    const {room, state} = game;
    Object.assign(room, {phase: 2, currentPlayer: 0, currentCharacter: "2_4", characterFace: [], banditMarks: {}});
    room.characterInGame[1] = "2_4";
    state.players[0].action = "bandit-action";
    const revision = room.stateRevision;
    send(game, "bandit-mark", room.turnId, "select", "3_1");
    send(game, "bandit-mark", room.turnId, "select", "3_1");
    assert.equal(room.stateRevision, revision);
    assert.deepEqual(read(files(dir)[0]).slice(1).map(r => r.player.banditDraft), ["3_1", undefined]);
    send(game, "abort-game");
});

test("an observer alone with bots does not create a personal file", t => {
    const {game, dir} = local(t);
    send(game, "spectators-join");
    start(game);
    assert.deepEqual(files(dir), []);
    send(game, "abort-game");
});

test("bot warrants stay sealed until the last action and the human gets a readable report", t => {
    const {game, dir} = local(t);
    const {room, state} = game;
    start(game);
    const [file] = files(dir);
    const botSlot = room.playerSlots.indexOf(room.botIds[0]);
    room.characterInGame[0] = "1_3";
    Object.assign(room, {phase: 2, currentPlayer: botSlot, currentCharacter: "1_3", characterFace: []});
    room.playerCharacter[botSlot] = ["1_3"];
    Object.assign(state.players[botSlot], {character: ["1_3"], action: "magistrate-action", choose: null});
    const args = ["6_1", "4_1", "3_1"];
    game.localJournal.record(botSlot, "magistrate-character", args,
        () => game.slotEventHandlers["magistrate-character"](botSlot, ...args));
    const move = read(file).at(-1);
    assert.equal(move.event, "magistrate-character");
    assert.deepEqual(move.room.magistrated, ["3_1", "4_1", "6_1"]);
    assert.equal(move.args, undefined);
    assert.equal(move.room.trueMagistrated, undefined);
    send(game, "abort-game");
    assert.deepEqual(read(file).at(-1).botCommands.at(-1).args, ["6_1", "4_1", "3_1"]);
    assert.match(readFileSync(file.replace(".jsonl", ".md"), "utf8"), /настоящий ордер → \*\*Торговка\*\*/);
});

test("a completed solo game saves every round and ends after the winning decision", async t => {
    const {game, dir} = local(t);
    let seed = 519;
    t.mock.method(Math, "random", () => (seed = seed * 16807 % 2147483647) / 2147483647);
    start(game);
    const {room, state} = game;
    const [file] = files(dir);
    for (let step = 0; room.phase && step < 1200; step++) {
        await settle();
        if (room.currentPlayer !== 0) t.mock.timers.tick(1500);
        else if (room.phase === 1) send(game, "take-character", 0);
        else if (room.phase === 3) send(game, "take-card", 0);
        else if (state.players[0].action === "assassin-action") send(game, "kill-character", "3_1");
        else if (!room.tookResource) send(game, "take-resources", "coins");
        else send(game, "end-turn");
    }
    assert.equal(room.gameEndReason, "completed");
    const rows = read(file);
    assert.equal(rows.at(-1).type, "finish");
    assert.equal(rows.at(-2).type, "decision");
    assert.deepEqual(rows.at(-1).room.winnerPlayers, room.winnerPlayers);
    assert.deepEqual(rows.at(-1).room.playerScore, room.playerScore);
    assert.equal(new Set(rows.filter(r => r.before && r.event === "take-character").map(r => r.round)).size, room.roundNumber);
    assert.ok(rows.some(r => r.event === "build" && r.bot));
    assert.ok(rows.every((r, i) => r.type !== "decision" || r.step === i));
    assert.equal(state.localJournal, undefined);
});

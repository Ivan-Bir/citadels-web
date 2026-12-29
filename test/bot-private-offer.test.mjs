import test from "node:test";
import assert from "node:assert/strict";
import {setImmediate as settle} from "node:timers/promises";
import api from "../public/setup.js";
import rules from "../public/rules.js";
import {createPlanner} from "../bot/planner.mjs";
import support from "../test-support/game.cjs";
import {wire} from "../test-support/bot-host.mjs";

const roles = [
    ["3_2", "wizard-player-action", "wizard-choose-player", [0]],
    ["2_3", "spy-action", "spy-choose-player", [0, 8]],
    ["3_4", "shaman-target", "shaman-target", [0, 1]]
];

for (const [role, action, event, args] of roles) for (const possessed of [false, true]) {
    test("private inspection and recovery " + role + (possessed ? " under the Witch" : ""), async t => {
        t.mock.timers.enable({apis: ["setTimeout", "Date"], now: 1800000000000});
        const {game, messages} = support.createRoom(0);
        const {state, room} = game;
        const send = (user, name, ...args) => game.userEvent(user, name, args);
        const host = (...args) => send(room.hostId, ...args);
        for (const userId of ["host", "a", "b", "next"]) game.userJoin({userId, userName: userId});
        send("a", "players-join", 0);
        send("b", "players-join", 1);
        host("add-bot");
        host("add-bot");
        const setup = api.getDefaultSetup(4);
        setup.characters[0] = "1_2";
        setup.characters[Number(role[0]) - 1] = role;
        host("start-game", setup.characters, setup.districts.unique, null, support.timer, setup.districts.basic);
        await settle();
        const slot = 2;
        Object.assign(room, {phase: 2, currentPlayer: slot, currentCharacter: role, characterFace: [], turnId: 1,
            buildDistricts: 1, tookResource: true, witched: possessed ? role : null, witchedstate: possessed ? 1 : 0});
        const character = [possessed ? "1_2" : role];
        state.characterRoles = {[role]: possessed ? 1 : slot, "1_2": possessed ? slot : 1};
        Object.assign(state.players[slot], {action, character, hand: [support.district("church")], choose: null});
        room.playerCharacter[slot] = character;
        room.playerCharacter[1] = [possessed ? role : "1_2"];
        room.playerHand[slot] = 1;
        const cards = ["castle", "palace", "temple", "manor"];
        const hand = cards.map((type, i) => ({...support.district(type), inspectionOnly: "private-" + i}));
        hand[1].buildDiscount = 2;
        state.players[0].hand = hand;
        room.playerHand[0] = hand.length;
        game.restoreBots();
        await settle();
        const last = () => wire(messages.findLast(m => m.event === "bot-task").data);
        game.slotEventHandlers[event](slot, ...args);
        await settle();
        assert.equal(room.phase, 3);
        const first = last();
        assert.equal(first.view.player.choose, undefined);
        assert(!JSON.stringify(first).includes("private-"));
        const saved = wire(game.getSnapshot());
        const plan = createPlanner(api, rules);
        const result = plan(first);
        const other = support.createRoom(0);
        const alternate = ["market", "cathedral", "monastery", "tavern"].map(support.district);
        saved.state.players[slot].choose = alternate;
        if (role !== "2_3") saved.state.players[0].hand = alternate;
        other.game.setSnapshot(saved);
        other.game.userJoin({userId: "host", userName: "host"});
        await settle();
        const restored = wire(other.messages.findLast(m => m.event === "bot-task").data);
        assert(!JSON.stringify(restored).includes("private-"));
        assert.deepEqual(restored.view.player, first.view.player);
        const replay = plan(restored);
        assert.deepEqual(replay.args, result.args);
        other.game.userEvent("host", "abort-game", []);
        host("give-host", "next");
        await settle();
        const next = last();
        send("host", "bot-answer", first.id, result.event, result.args);
        assert.notEqual(first.id, next.id);
        assert.deepEqual(first.view.player, next.view.player);
        for (let step = 0; step < 3 && room.phase === 3; step++) {
            const job = last();
            assert.equal(job.view.player.choose, undefined);
            assert(!JSON.stringify(job).includes("private-"));
            const response = plan(job);
            assert(Buffer.byteLength(JSON.stringify(response)) < 9500);
            assert.equal(response.event, role === "2_3" ? "spy-cards-end" : "rate-offer");
            if (role !== "2_3") {
                host("bot-answer", job.id, "rate-offer", [[1]]);
                host("bot-answer", job.id, "wizard-choose-card", [0]);
            }
            host("bot-answer", job.id, response.event, response.args);
            t.mock.timers.tick(1600);
            await settle();
            assert.notEqual(last().id, job.id);
        }
        assert.equal(room.phase, 2);
        assert.equal(room.playerHand[0], role === "3_2" ? 3 : 4);
        const after = last();
        assert.equal(after.view.player.shamanReturned, undefined);
        assert.equal(after.view.knownHands[0], undefined);
        const privateCards = state.players[0].hand.filter(card => card.inspectionOnly);
        for (const card of privateCards) assert(!JSON.stringify(after).includes(card.inspectionOnly));
        // The following draft is also a recovery frame on another host
        room.king = slot;
        state.currentIndCharacter = room.characterInGame.length;
        answer("end-turn", []);
        await advance();
        assert.equal(room.phase, 1);
        assert.equal(room.currentPlayer, slot);
        assert.equal(last().view.knownHands[0], undefined);
        answer("take-character", [0]);
        await advance();
        for (let i = 0; i < 4 && room.phase === 1; i++) {
            game.slotEventHandlers["take-character"](room.currentPlayer, 0);
        }
        await settle();
        assert.equal(room.currentPlayer, slot);
        assert(last().key);
        host("give-host", "host");
        await settle();
        host("bot-recover", last().id);
        const packet = messages.findLast(m => m.event === "bot-history");
        assert.equal(packet.target, "host");
        const {frames} = wire(packet.data);
        assert.equal(frames.length, 1);
        assert.equal(frames[0].view.knownHands[0], undefined);
        assert.equal(frames[0].view.player.shamanReturned, undefined);
        for (const card of privateCards) assert(!JSON.stringify(frames).includes(card.inspectionOnly));

        function answer(name, args) { host("bot-answer", last().id, name, args); }
        async function advance() { t.mock.timers.tick(5500); await settle(); }
        host("abort-game");
    });
}

for (const replacement of ["human", "new bot", "same bot"]) {
    test("draft recovery checks the owner of an inspected slot: " + replacement, async t => {
        t.mock.timers.enable({apis: ["setTimeout", "Date"], now: 1800000000000});
        let seed = 99;
        t.mock.method(Math, "random", () => (seed = seed * 16807 % 2147483647) / 2147483647);
        const {game, messages} = support.createRoom(0);
        const {state, room} = game;
        const send = (id, event, ...args) => game.userEvent(id, event, args);
        const host = (...args) => send(room.hostId, ...args);
        for (const userId of ["host", "next", "owner", "a", "b"]) game.userJoin({userId, userName: userId});
        host("add-bot");
        ["owner", "a", "b"].forEach((user, i) => send(user, "players-join", i + 1));
        const config = api.getDefaultSetup(4);
        config.characters[2] = "3_2";
        host("start-game", config.characters, config.districts.unique, null, support.timer, config.districts.basic);
        await settle();
        const latest = () => wire(messages.findLast(m => m.event === "bot-task").data);
        async function act(event, ...args) {
            const before = room.stateRevision;
            const user = room.playerSlots[room.currentPlayer];
            if (room.botIds.includes(user)) {
                host("bot-answer", latest().id, event, args);
                t.mock.timers.tick(6000);
            } else send(user, event, ...args);
            await settle();
            assert.notEqual(room.stateRevision, before, event);
        }
        assert.equal(room.king, 0);
        for (const role of ["3_2", "5_1", "6_1", "7_1"])
            await act("take-character", state.characterDeck.indexOf(role));
        await act("take-resources", "coins");
        await act("wizard-choose-player", 1);
        // A temporary bot takes the seat while the Wizard is inspecting it
        host("toggle-lock");
        send("owner", "spectators-join");
        host("add-bot", 1, room.stateRevision);
        await settle();
        const job = latest();
        const plan = createPlanner(api, rules);
        host("bot-recover", job.id);
        const response = plan(job, wire(messages.at(-1).data.frames));
        assert.equal(response.event, "rate-offer");
        await act(response.event, ...response.args);
        await act("end-turn");
        for (let slot = 1; slot < 4; slot++) {
            await act("take-resources", "coins");
            await act("end-turn");
        }
        const cards = state.players[1].hand.map(c => c.type);
        assert.equal(cards.length, 3);
        assert.deepEqual(latest().view.knownHands[1], cards);
        await act("take-character", 0);
        if (replacement !== "same bot") {
            host("remove-player", room.playerSlots[1]);
            if (replacement === "human") send("owner", "players-join", 1);
            else host("add-bot", 1, room.stateRevision);
        }
        host("give-host", "next");
        await settle();
        for (let i = 1; i < 4; i++) await act("take-character", 0);
        const task = latest(), cold = createPlanner(api, rules);
        assert.equal(cold(task).recover, true);
        host("bot-recover", task.id);
        const packet = messages.at(-1);
        assert.equal(packet.target, "next");
        assert.equal(packet.event, "bot-history");
        const frames = wire(packet.data.frames);
        assert.equal(frames.length, 1);
        assert.deepEqual(frames[0].view.knownHands[1], replacement === "same bot" ? cards : undefined);
        assert.equal(cold(task, frames).event, "kill-character");
        host("abort-game");
    });
}

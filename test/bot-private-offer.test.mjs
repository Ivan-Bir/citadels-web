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

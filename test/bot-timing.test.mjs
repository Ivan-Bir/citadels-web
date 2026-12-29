import test from "node:test";
import assert from "node:assert/strict";
import {actionDelay} from "../bot/timing.mjs";
import {createBotClient} from "../bot/client.mjs";

function delay(event, u = 0.5, fields = {}, privateFields = {}) {
    const room = {phase: 2, currentCharacter: "6_2", roundNumber: 4, turnId: 20, playerCharacter: [["6_2"], ["1_3"]],
        buildDistricts: 1, ...fields};
    return actionDelay({slot: 0, room, player: {hand: [{}], ...privateFields}, move: {event}}, {random: () => u, now: 10000});
}

test("timing follows the chosen command, including a Witch and the first Puppeteer action", () => {
    for (const event of ["kill-character", "bewitch-character", "puppeteer-swap", "magistrate-character"])
        assert.deepEqual([0, 0.5, 1].map(u => delay(event, u)), [3000, 4000, 5000]);
    assert.deepEqual([0, 0.5, 1].map(u => delay("threat-character", u)), [2000, 3000, 4000]);
    assert.deepEqual([0, 0.5, 1].map(u => delay("blackmailed-response", u)), [2000, 2500, 3000]);
    for (const event of ["take-character", "take-resources", "take-card", "end-turn", "puppeteer-guess"])
        assert.equal(delay(event), 1500);
});

test("only a token owner responding to a real warrant or threat has a longer mean delay", () => {
    for (const [event, key] of [["magistrate-open", "trueMagistrated"], ["blackmailed-open", "trueBlackmailed"]]) {
        let delta = 0;
        for (let i = 0; i < 100; i++) {
            const u = (i + 0.5) / 100;
            const real = delay(event, u, {}, {[key]: "6_2"});
            const bluff = delay(event, u, {}, {[key]: "5_1"});
            assert.ok(real >= 3000 && real <= 5000 && bluff >= 3000 && bluff <= 5000);
            delta += real - bluff;
        }
        assert.ok(Math.abs(delta / 100 - 250) < 1);
    }
    assert.equal(delay("blackmailed-response", 0.5, {trueBlackmailed: "6_2"}), 2500);
});

test("only the first normal construction under a warrant needs a longer decision", () => {
    const marked = {magistrated: ["6_2"]};
    for (const event of ["build", "build-mirror", "cardinal-sell", "build-den-of-thieves"]) {
        assert.equal(delay(event), 1000);
        assert.deepEqual([0, 0.5, 1].map(u => delay(event, u, marked)), [1000, 2000, 3000]);
    }
    assert.equal(delay("end-turn", 0.7, marked), 2400);
    assert.equal(delay("end-turn", 0.7, {...marked, buildingBan: true}), 1500);
    assert.equal(delay("framework-action", 0.5, marked), 1000);
    assert.equal(delay("build-necropolis", 0.5, marked), 1000);
    const history = {round: 4, districts: [], actions: [], builds: [{framework: true}]};
    marked.roleHistory = {"6_2": history};
    assert.equal(delay("build", 0.5, marked), 2000);
    history.builds.push({});
    assert.equal(delay("build", 0.5, marked), 1000);
    history.round--;
    assert.equal(delay("build", 0.5, marked), 2000);
    assert.equal(delay("build", 0.5, {...marked, playerCharacter: [["1_3", "6_2"], [0]]}), 1000);
});

test("decision computation counts towards the delay without subtracting it from the clock twice", () => {
    const decision = {slot: 0, room: {}, move: {event: "take-character"}};
    const after = ms => actionDelay(decision, {startedAt: 10000, now: 10000 + ms});
    assert.equal(after(525), 975);
    assert.equal(after(3100), 0);
    decision.room.timer = {ownerSlot: 0, kind: "character", endsAt: 11200};
    assert.equal(after(525), 425);
});

test("the clock caps thinking time only for its owner and a live deadline", () => {
    const timer = {ownerSlot: 0, kind: "response", endsAt: 11000};
    assert.equal(delay("blackmailed-open", 0.5, {timer}), 750);
    assert.equal(delay("blackmailed-open", 0.5, {timer: {...timer, ownerSlot: 1}}), 4000);
    assert.equal(delay("blackmailed-open", 0.5, {timer: {...timer, endsAt: null}}), 4000);
    assert.equal(delay("take-resources", 0.5, {timer: {...timer, kind: "main"}}), 500);
    assert.equal(delay("take-resources", 0.5, {timer: {...timer, endsAt: 10020}}), 0);
});

test("a delayed command is computed once, cancelled on revision change and checked against a private Bandit pick", () => {
    let visits = 0;
    const sent = [];
    const client = createBotClient({userId: "bot", send: (...args) => sent.push(args)}, {
        decide({room, player}) {
            visits++;
            return {revision: room.stateRevision, event: "bandit-mark", args: [player.banditDraft || "3_1"]};
        }
    });
    const state = {phase: 2, playerSlots: ["bot"], currentPlayer: 0, stateRevision: 1};
    client.receive("game-setup", {characters: ["2_4"]});
    client.receive("state", state);
    client.receive("player-state", {hand: []});
    const first = client.prepare();
    assert.equal(first, client.prepare());
    client.receive("state", {...state, stateRevision: 2});
    assert.equal(client.act(first), false);
    const second = client.prepare();
    client.receive("player-state", {hand: [], banditDraft: "4_1"});
    assert.equal(client.act(second), false);
    const final = client.prepare();
    assert.equal(client.act(final), true);
    assert.equal(client.act(final), false);
    assert.equal(visits, 3);
    assert.deepEqual(sent, [["bandit-mark", "4_1"]]);
});

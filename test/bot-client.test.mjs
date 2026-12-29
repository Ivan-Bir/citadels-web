import test from "node:test";
import assert from "node:assert/strict";
import {createBotClient} from "../bot/client.mjs";

function session(userId, decide) {
    const sent = [];
    const client = createBotClient({userId, send: (...args) => sent.push(args)}, {decide});
    client.receive("game-setup", {characters: ["1_1"]});
    return {client, sent};
}

const room = {phase: 1, playerSlots: ["host", "bot"], currentPlayer: 1, stateRevision: 1};

test("independent sessions send only event and arguments through their own connection", () => {
    const host = session("host", () => assert.fail("not the host's turn"));
    const bot = session("bot", ({player, slot}) => {
        assert.equal(slot, 1);
        assert.deepEqual(player.hand, ["bot card"]);
        return {revision: 1, event: "take-character", args: [2], ranking: ["private"], reason: "private"};
    });
    host.client.receive("player-state", {hand: ["host card"]});
    host.client.receive("state", room);
    bot.client.receive("state", room);
    assert.equal(bot.client.act(), false);
    const privateMessage = {hand: ["bot card"]};
    bot.client.receive("player-state", privateMessage);
    privateMessage.hand.length = 0;
    assert.equal(host.client.act(), false);
    assert.equal(bot.client.act(), true);
    assert.equal(bot.client.act(), false);
    assert.deepEqual(host.sent, []);
    assert.deepEqual(bot.sent, [["take-character", 2]]);
});

test("stale decisions and spectators cannot send actions, leaving clears the old hand", () => {
    const {client, sent} = session("bot", () => ({revision: 1, event: "end-turn", args: []}));
    client.receive("player-state", {hand: []});
    client.receive("state", {...room, stateRevision: 2});
    client.receive("state", room);
    assert.equal(client.act(), false);
    client.receive("state", {...room, stateRevision: 3, playerSlots: ["host", null]});
    assert.equal(client.act(), false);
    client.receive("state", {...room, stateRevision: 4});
    assert.equal(client.act(), false);
    assert.deepEqual(sent, []);
});

test("blackmail memory preserves the original public balances and distinguishes refusal from payment", () => {
    for (const refused of [true, false]) {
        let memory;
        const {client} = session("bot", view => { memory = view.blackmail; return null; });
        client.receive("player-state", {hand: []});
        let revision = 0;
        const update = extra => client.receive("state", {phase: 2, stateRevision: ++revision, roundNumber: 3,
            playerSlots: ["attacker", "bot", "other"], playerDistricts: [[], [], []], playerHand: [1, 0, 2],
            currentCharacter: "2_2", currentPlayer: 0, playerGold: [0, 3, 7], blackmailed: ["6_2", "9_2"], ...extra});
        update({players: {0: {trueBlackmailed: "6_2"}}});
        if (refused) update({currentCharacter: "6_2", targetSlot: 2});
        update({currentCharacter: "6_2", currentPlayer: 2, blackmailed: ["9_2"]});
        update({currentCharacter: "9_2", currentPlayer: 1, blackmailed: ["9_2"], playerGold: [3, 3, 1]});
        client.act();
        assert.deepEqual(memory.board.blackmailed, ["6_2", "9_2"]);
        assert.deepEqual(memory.board.playerGold, [0, 3, 7]);
        assert.equal(memory.unopened, refused ? "6_2" : undefined);
        assert.equal(memory.board.players, undefined);
        update({currentPlayer: 1, roundNumber: 4, blackmailed: []});
        client.act();
        assert.equal(memory, undefined);
    }
});

test("private Bandit update can advance without a new public revision", () => {
    const {client, sent} = session("bot", ({player}) => ({
        revision: 1, event: "bandit-mark", args: [8, "select", player.banditDraft ? "4_1" : "3_1"]
    }));
    client.receive("state", {...room, phase: 2});
    client.receive("player-state", {hand: []});
    assert.equal(client.act(), true);
    client.receive("player-state", {hand: [], banditDraft: "3_1"});
    assert.equal(client.act(), true);
    assert.equal(client.act(), false);
    assert.deepEqual(sent, [["bandit-mark", 8, "select", "3_1"], ["bandit-mark", 8, "select", "4_1"]]);
});

test("only the chooser remembers rejected copies across rounds; resending and recycling do not duplicate them", () => {
    for (const event of ["take-card", "scholar-response"]) {
        const results = {};
        const clients = ["host", "bot"].map(id => session(id, view => {
            results[id] = view.knownDiscard;
            if (view.room.phase === 3) return {event, args: [1], revision: view.room.stateRevision};
        }).client);
        const choice = {hand: [], chooseSource: "districtDeck",
            choose: ["market", "castle", "market"].map(type => ({type}))};
        const initial = {...room, phase: 3, turnId: 5, districtDiscardCount: 0, roundNumber: 1};
        for (const [slot, client] of clients.entries()) {
            client.receive("state", initial);
            client.receive("player-state", slot ? choice : {hand: []});
        }
        clients[1].act();
        const next = {...initial, stateRevision: 2, phase: 2, districtDiscardCount: 2,
            [event === "take-card" ? "resourceGain" : "abilityGain"]: {turnId: 5, slot: 1, cards: 1}};
        if (event === "take-card") clients[1].receive("player-state", {hand: [choice.choose[1]]});
        for (const client of clients) client.receive("state", next);
        if (event === "scholar-response") clients[1].receive("player-state", {hand: [choice.choose[1]]});
        for (const [slot, client] of clients.entries()) {
            client.receive("state", next);
            client.receive("state", {...initial, stateRevision: 3, phase: 1, roundNumber: 2,
                currentPlayer: slot, districtDiscardCount: 3, districtDiscard: [{type: "market"}, {type: "market"}]});
            client.act();
        }
        assert.deepEqual(results, {host: [], bot: ["market", "market"]});
        clients[1].receive("state", {...room, stateRevision: 4, districtDiscardCount: 0});
        clients[1].act();
        assert.deepEqual(results.bot, []);
    }
});

test("own payments are confirmed by receipts, not by an unrelated increase in the discard", () => {
    for (const [event, args, receipt, expected] of [
        ["exchange-hand", [1, [0, 2]], {role: "3_1", exchanged: 2}, ["market", "market"]],
        ["exchange-hand", [0, []], {role: "3_1", exchanged: 1}, []],
        ["laboratory-action", [1, 0], {district: "laboratory", cards: -1}, ["church"]],
        ["flea-market-action", [0, 0], {district: "flea_market", exchanged: 1}, ["market"]],
        ["build-den-of-thieves", [[0, 1, 2], 3], {district: "den_of_thieves", cards: -2}, ["market", "church"]],
        ["museum-action", [0, 0], {district: "museum", points: 1}, []],
        ["laboratory-action", [1, 0], {slot: 0, district: "laboratory", cards: -1}, []]
    ]) {
        let observed;
        const {client} = session("bot", view => {
            observed = view.knownDiscard;
            if (view.room.stateRevision === 1) return {event, args, revision: 1};
        });
        client.receive("state", {...room, phase: 2, districtDiscardCount: 0});
        client.receive("player-state", {hand: ["market", "church", "market", "den_of_thieves"].map(type => ({type}))});
        client.act();
        client.receive("state", {...room, phase: 2, stateRevision: 2, districtDiscardCount: 2,
            payoutReceipts: [{slot: 1, ...receipt}]});
        client.act();
        assert.deepEqual(observed, expected);
        client.receive("state", {...room, phase: 2, stateRevision: 4, districtDiscardCount: 3});
        client.act();
        assert.deepEqual(observed, []);
    }
});

test("an expired offer enters discard in full, a Tower peek or Shaman selection never does", () => {
    for (const chooseSource of ["districtDeck", "districtPeek", "shaman"]) {
        let observed;
        const {client} = session("bot", view => { observed = view.knownDiscard; });
        client.receive("state", {...room, phase: 3, turnId: 2, districtDiscardCount: 1});
        client.receive("player-state", {hand: [], chooseSource, choose: [{type: "castle"}, {type: "market"}]});
        client.flush();
        client.receive("player-state", {hand: []});
        client.receive("state", {...room, phase: 2, turnId: 3, stateRevision: 2, districtDiscardCount: 3});
        client.act();
        assert.deepEqual(observed, chooseSource === "districtDeck" ? ["castle", "market"] : []);
    }
});

test("a public destruction or sacrifice is known to every seat, a Museum exhibit is not a discard", () => {
    let view;
    const {client} = session("bot", value => { view = value; });
    const update = (stateRevision, playerDistricts, districtDiscardCount, extra = {}) => {
        client.receive("state", {...room, phase: 2, stateRevision, playerDistricts, districtDiscardCount, ...extra});
        client.act();
    };
    const card = type => ({type, instanceId: type});
    const move = (instanceId, slot) => ({instanceId, from: {slot, index: 0}});
    const museum = card("museum"), arsenal = card("arsenal"), framework = card("framework");
    client.receive("player-state", {hand: []});
    update(1, [[museum], [arsenal, framework]], 0);
    museum.exposition = [card("temple")];
    update(2, [[museum], [arsenal, framework]], 0, {payoutReceipts: [{slot: 0, district: "museum", points: 1}]});
    assert.deepEqual(view.knownDiscard, []);
    update(3, [[], [framework]], 3, {cityAction: {type: "arsenal", moves: [move("museum", 0), move("arsenal", 1)]}});
    assert.deepEqual(view.knownDiscard, ["museum", "temple", "arsenal"]);
    update(4, [[], [card("palace")]], 4, {cityAction: {type: "construction", moves: [move("framework", 1),
        {instanceId: "palace", to: {slot: 1, index: 0}}]}, mirrorBuild: {instanceId: "palace"}});
    assert.equal(view.knownDiscard.at(-1), "framework");
    update(5, [[], []], 5, {cityAction: {type: "destroy", moves: [move("palace", 1)]}});
    assert.equal(view.knownDiscard.at(-1), "palace");
    assert.deepEqual(view.inventoryAdjustments, {mirror_hall: -1, palace: 1});
    update(6, [[], []], 0);
    assert.deepEqual(view.knownDiscard, []);
    assert.deepEqual(view.inventoryAdjustments, {mirror_hall: -1, palace: 1});
});

test("only the player controlling the Wizard remembers cards left in the inspected hand", () => {
    const slots = ["witch", "target", "other"];
    const seen = {};
    const clients = slots.map((id, slot) => session(id, view => {
        seen[slot] = view.knownHands;
        return {event: view.room.phase === 3 ? "wizard-choose-card" : "end-turn",
            revision: view.room.stateRevision, args: [1]};
    }).client);
    const common = {playerSlots: slots, playerDistricts: [[], [], []], currentPlayer: 0, currentCharacter: "3_2"};
    for (const [slot, client] of clients.entries()) {
        client.receive("state", {...common, stateRevision: 1, phase: 3, playerHand: [0, 3, 0], targetSlot: 1});
        client.receive("player-state", slot === 0 ? {hand: [], action: "wizard-card-action",
            choose: [{type: "market"}, {type: "temple"}, {type: "market"}]} : {hand: []});
    }
    clients[0].act();
    for (const [slot, client] of clients.entries()) {
        client.receive("player-state", {hand: slot === 0 ? [{type: "temple", wizard: true}] : []});
        client.receive("state", {...common, currentPlayer: slot, stateRevision: 2, phase: 2, playerHand: [1, 2, 0],
            roleEffects: [{type: "wizard-take", slot: 0, character: "1_2", targetSlot: 1}]});
        client.act();
    }
    assert.deepEqual(seen, {0: {1: ["market", "market"]}, 1: {}, 2: {}});
    clients[0].receive("state", {...common, stateRevision: 3, phase: 2, playerHand: [1, 1, 0]});
    clients[0].act();
    assert.deepEqual(seen[0], {});
});

test("both swap participants remember the cards they gave away, not the other player's new draws", () => {
    const seen = {};
    const playerSlots = ["mage", "target", "other"];
    const clients = playerSlots.map((id, slot) => session(id, view => {
        seen[slot] = view.knownHands;
        return {event: "end-turn", revision: view.room.stateRevision, args: []};
    }).client);
    const hands = [[{type: "market"}], [{type: "palace"}, {type: "papal_residence"}], [{type: "church"}]];
    function deliver(stateRevision, counts, change = {}) {
        const data = {phase: 2, stateRevision, playerSlots, playerHand: counts, playerDistricts: [[], [], []], ...change};
        for (const [slot, client] of clients.entries()) {
            client.receive("state", {...data, currentPlayer: slot});
            client.flush();
            client.act();
        }
    }
    clients.forEach((client, slot) => client.receive("player-state", {hand: hands[slot]}));
    deliver(1, [1, 2, 1]);
    clients[0].receive("player-state", {hand: hands[1]});
    clients[1].receive("player-state", {hand: hands[0]});
    const effect = {roleEffects: [{type: "magician-swap", slot: 0, targetSlot: 1, sent: 1, received: 2}]};
    deliver(2, [2, 1, 1], effect);
    assert.deepEqual(seen, {0: {1: ["market"]}, 1: {0: ["palace", "papal_residence"]}, 2: {}});
    deliver(2, [2, 1, 1], effect);
    deliver(3, [3, 1, 1]);
    assert.deepEqual(seen[1], {0: ["palace", "papal_residence"]});
    const playerDistricts = [[{type: "palace", instanceId: "district-10"}], [], []];
    deliver(4, [2, 1, 1], {playerDistricts});
    assert.deepEqual(seen[1], {0: ["papal_residence"]});
    deliver(5, [2, 1, 1], {playerDistricts, payoutReceipts: [{slot: 0, exchanged: 1}]});
    assert.deepEqual(seen[1], {});
});

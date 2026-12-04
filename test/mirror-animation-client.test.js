"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const setup = require("../public/setup");
const source = fs.readFileSync(require.resolve("../public/app.jsx"), "utf8");

// Execute the actual Game socket handlers and lifecycle without replacing their logic.
function client(reducedMotion = false) {
    const handlers = {}, timers = new Map();
    let clock = 1000, nextTimer = 0;
    class Component {
        setState(change, committed) {
            Object.assign(this.state, typeof change === "function" ? change(this.state) : change);
            committed?.();
        }
    }
    const socket = {on(name, handler) {handlers[name] = handler;}, emit() {}};
    const context = vm.createContext({
        React: {Component}, CitadelsSetup: setup, localStorage: {}, Image: class {},
        Date: class extends Date {static now() {return clock;}},
        setTimeout(callback, duration) {
            const id = ++nextTimer;
            timers.set(id, {duration, callback() { if (timers.delete(id)) callback(); }});
            return id;
        },
        clearTimeout(id) {timers.delete(id);},
        window: {socket, matchMedia: () => ({matches: reducedMotion})},
        document: {body: {style: {}}, title: ""},
        CommonRoom: {
            roomInit(game) {game.socket = socket; game.userId = "host"; return {roomId: "mirror"};},
            processCommonRoom() {}
        }
    });
    const start = source.indexOf("class Game extends React.Component");
    const end = source.indexOf("    render()", start);
    vm.runInContext(source.slice(start, end) + "}\nglobalThis.Game = Game;", context);
    const game = new context.Game();
    game.componentDidMount();
    const state = {
        phase: 2, currentPlayer: 0, playerSlots: ["host", "player"], hostId: "host",
        playerDistricts: {0: [{type: "museum", instanceId: "district-1", exposition: []}], 1: [{type: "museum", instanceId: "district-2"}]}
    };
    const send = change => handlers.state({...state, ...change});
    return {game, timers, handlers, send, state, advance: () => {clock += 700;}};
}

test("Mirror transformation starts only for the transient built instance and survives ordinary state without restarting", () => {
    const {game, send, timers, advance} = client();
    assert.equal(game.mirrorArt.src, setup.districts.mirror_hall.image);
    send(); // An existing copied city on reconnect is not an animation source.
    assert.equal(Object.keys(game.state.mirrorAnimations).length, 0);
    send({mirrorBuild: {slot: 0, instanceId: "district-1"}});
    const animation = game.state.mirrorAnimations["district-1"];
    assert.equal(animation.startedAt, 1000);
    assert.equal(game.state.mirrorBuild, undefined);
    assert.equal(game.state.mirrorAnimations["district-2"], undefined);
    assert.equal(timers.size, 1);
    assert.equal([...timers.values()][0].duration, 2700);
    advance(); send(); send({mirrorBuild: {slot: 0, instanceId: "district-1"}});
    assert.equal(game.state.mirrorAnimations["district-1"], animation);
    assert.equal(timers.size, 1);
    game.finishMirrorAnimation("district-1");
    assert.equal(timers.size, 0);
    send({mirrorBuild: {slot: 0, instanceId: "district-1"}});
    assert.equal(Object.keys(game.state.mirrorAnimations).length, 0);
});

test("Mirror animation follows its instance after city index shifts and cleans up on removal, game end and disconnect", () => {
    for (const ending of ["remove", "end", "disconnect", "unmount", "timeout"]) {
        const {game, send, timers, handlers, state} = client();
        send({mirrorBuild: {slot: 0, instanceId: "district-1"}});
        const animation = game.state.mirrorAnimations["district-1"];
        send({playerDistricts: {...state.playerDistricts, 0: [{type: "temple"}, ...state.playerDistricts[0]]}});
        assert.equal(game.state.mirrorAnimations["district-1"], animation);
        if (ending === "remove") send({playerDistricts: {0: [], 1: state.playerDistricts[1]}});
        if (ending === "end") send({phase: 0});
        if (ending === "disconnect") handlers.disconnect({reason: "test"});
        if (ending === "unmount") game.componentWillUnmount();
        if (ending === "timeout") [...timers.values()][0].callback();
        assert.equal(timers.size, 0, ending);
        if (ending !== "unmount") assert.equal(Object.keys(game.state.mirrorAnimations).length, 0, ending);
    }
});

test("a new game allows reused district IDs while player-state and invalid events never start transformations", () => {
    const {game, send, handlers, timers} = client();
    send({mirrorBuild: {slot: 0, instanceId: "district-1"}});
    handlers["game-setup"](null);
    assert.equal(timers.size, 0);
    handlers["player-state"]({hand: [], mirrorBuild: {slot: 0, instanceId: "district-1"}});
    assert.equal(Object.keys(game.state.mirrorAnimations).length, 0);
    send({mirrorBuild: {slot: 0, instanceId: "district-1"}});
    assert.equal(timers.size, 1);
    send({mirrorBuild: {slot: 1, instanceId: "not-in-city"}});
    send({mirrorBuild: {slot: 0}});
    assert.equal(timers.size, 1);
    game.componentWillUnmount();
});

test("reduced motion shows the target immediately and schedules no animation", () => {
    const {game, send, timers} = client(true);
    send({mirrorBuild: {slot: 0, instanceId: "district-1"}});
    assert.equal(Object.keys(game.state.mirrorAnimations).length, 0);
    assert.equal(timers.size, 0);
});

test("simultaneous end-turn districts light together with one total per resource and survive the round change", () => {
    const {game, send, timers} = client();
    const districts = ["poor_house", "artisans_court", "park", "park"];
    const receipts = districts.map((district, index) => ({slot: 0, character: "8_1", district, sourceId: "district-" + index,
        gold: district === "park" ? 0 : 1, cards: district === "park" ? 2 : 0}));
    const packet = {phase: 1, stateRevision: 9, payoutReceipts: receipts};
    send(packet); send(packet); send({phase: 1, stateRevision: 10});
    const visible = JSON.parse(JSON.stringify(game.state.receiptEffects));
    assert.deepEqual(visible.map(row => [row.character, row.gold, row.cards, row.sources]), [
        ["8_1", 2, 0, ["district-0", "district-1"]], ["8_1", 0, 4, ["district-2", "district-3"]]
    ]);
    for (const timer of [...timers.values()]) timer.callback();
    assert.equal(game.state.receiptEffects.length, 0);
});

test("income feedback survives ordinary updates, expires once, and does not replay on a duplicate or reconnect", () => {
    const {game, send, timers, handlers} = client();
    const event = {slot: 0, turnId: 6, color: 4, character: "4_4", gold: 1, cards: 1, points: 0, sources: ["district-1"]};
    send({turnId: 6, districtIncome: event});
    assert.equal(game.state.incomeEffect, event);
    const timer = [...timers.values()][0];
    send({turnId: 6});
    send({turnId: 6, districtIncome: event});
    assert.equal([...timers.values()][0], timer);
    assert.equal(game.state.districtIncome, undefined);
    timer.callback();
    send({turnId: 6, districtIncome: event});
    assert.equal(game.state.incomeEffect, null);
    handlers["game-setup"](null);
    send({turnId: 6});
    assert.equal(game.state.incomeEffect, null);
    send({turnId: 6, districtIncome: event});
    assert.equal(game.state.incomeEffect, event);
    send({turnId: 7});
    assert.equal(game.state.incomeEffect, null);
    assert.equal(timers.size, 0);
    const nextEvent = {...event, turnId: 7};
    send({turnId: 7, districtIncome: nextEvent});
    assert.equal(game.state.incomeEffect, nextEvent);
    handlers.disconnect({reason: "test"});
    assert.equal(game.state.incomeEffect, null);
    assert.equal(timers.size, 0);
});

test("ordinary resources, character bonuses and district income keep distinct animations on the same turn", () => {
    const {game, send, timers} = client();
    const resource = {slot: 0, turnId: 6, character: "4_4", gold: 2, cards: 0};
    const income = {...resource, gold: 1, cards: 1, color: 4, sources: ["district-1"]};
    const ability = {...resource, slot: 1, character: "1_2", role: "6_1", gold: 1};
    send({turnId: 6, resourceGain: resource, abilityGain: ability});
    send({turnId: 6, districtIncome: income});
    assert.equal(game.state.resourceEffect, resource);
    assert.equal(game.state.incomeEffect, income);
    assert.equal(game.state.abilityEffect, ability);
    assert.equal(game.state.abilityGain, undefined);
    assert.equal(game.state.resourceGain, undefined);
    assert.equal(timers.size, 3);
    [...timers.values()][0].callback();
    send({turnId: 6, resourceGain: resource});
    assert.equal(game.state.resourceEffect, null);
    assert.equal(game.state.incomeEffect, income);
    send({turnId: 7});
    assert.equal(timers.size, 0);
    assert.equal(game.state.incomeEffect, null);
    assert.equal(game.state.abilityEffect, null);
});

test("all old portraits stay until the last payout finishes at a round or game boundary", () => {
    for (const phase of [1, 0]) {
        const {game, send, timers, handlers} = client();
        const portraits = {0: ["1_2"], 1: ["8_1"], 2: [0]};
        send({inited: true, roundNumber: 2, turnId: 12, stateRevision: 20, playerCharacter: portraits,
            witched: "8_1", witchedstate: 1,
            resourceGain: {slot: 1, character: "8_1", gold: 2, cards: 0, turnId: 12}});
        const next = {inited: true, roundNumber: phase ? 3 : 2, phase, turnId: 12, stateRevision: 21,
            gameEndReason: phase ? null : "completed", playerCharacter: {0: [], 1: [], 2: []}, witched: null, witchedstate: 0,
            payoutReceipts: [{slot: 0, character: "1_2", district: "park", cards: 2, gold: 0, sourceId: "last-park"}]};
        send(next);
        const held = game.state.finishingRound;
        assert.equal(held.playerCharacter, portraits);
        assert.equal(held.witched, "8_1");
        assert.equal(game.state.resourceEffect.gold, 2);
        send(next);
        handlers["player-state"]({hand: [], character: phase ? ["2_1"] : []});
        assert.equal(game.state.finishingRound, held);
        const [earlier, later] = timers.values();
        earlier.callback();
        assert.equal(game.state.finishingRound, held);
        later.callback();
        assert.equal(game.state.finishingRound, null);
        assert.equal(game.state.phase, phase);
        send(next);
        assert.equal(game.state.finishingRound, null);
    }
});

test("Spy's signed amount finishes while the next role receives a separate ability payout", () => {
    const {game, send, timers} = client();
    const spy = {slot: 0, character: "2_3", role: "2_3", gold: 1, cards: 2};
    send({phase: 3, turnId: 7, stateRevision: 81, payoutReceipts: [spy]});
    const original = game.state.receiptEffects[0], timer = [...timers.values()][0];
    send({phase: 2, turnId: 7, stateRevision: 82});
    const next = {slot: 1, character: "6_1", role: "6_1", turnId: 8, gold: 1, cards: 0};
    send({phase: 2, turnId: 8, stateRevision: 83, abilityGain: next});
    assert.equal(game.state.receiptEffects[0], original);
    assert.equal(game.state.abilityEffect, next);
    timer.callback();
    assert.equal(game.state.receiptEffects.length, 0);
    assert.equal(game.state.abilityEffect, next);
});

test("confiscation plays its latch once and preserves the separate city completion sound", () => {
    const {game, send} = client(), sounds = [];
    game.playSound = sound => sounds.push(sound);
    const event = {stateRevision: 16, cityAction: {type: "confiscate", moves: []}, sound: "city-complete"};
    send(event); send(event);
    assert.deepEqual(sounds, ["confiscate", "city-complete"]);
});

test("duplicate rank-eight updates play the cue once and reconnect does not replay the action", () => {
    const {game, send, handlers} = client();
    const played = [];
    game.playSound = sound => played.push(sound);
    const update = {stateRevision: 5, sound: "all8", cityAction: {type: "destroy", moves: []}};
    send(update);
    send(update);
    handlers["game-setup"](null);
    send({stateRevision: 6});
    assert.equal(game.state.cityAction, undefined);
    assert.deepEqual(played, ["warlord-destroy"]);
});

test("token deposits each get a full animation and an ordinary state or a new round keeps pending receipts", () => {
    const {game, send, timers, handlers} = client();
    const deposit = {slot: null, character: "9_3", role: "9_3", gold: 1, cards: 0};
    const bandit = {slot: 1, character: "2_4", role: "2_4", gold: 1, cards: 1};
    send({stateRevision: 20, payoutReceipts: [deposit]});
    send({stateRevision: 20, payoutReceipts: [deposit]});
    send({stateRevision: 21, payoutReceipts: [deposit, bandit]});
    send({stateRevision: 22, phase: 1, turnId: 2});
    assert.deepEqual(Array.from(game.state.receiptEffects, e => e.id), ["receipt-20-0", "receipt-21-1"]);
    const [first] = timers.values();
    first.callback();
    assert.deepEqual(Array.from(game.state.receiptEffects, e => e.id), ["receipt-21-0", "receipt-21-1"]);
    handlers["game-setup"](null);
    assert.equal(game.state.receiptEffects.length, 0);
    assert.equal(game.receiptQueues.size, 0);
});

test("the Bandit's card from a hand exchange appears with the exchange even while her gold receipt is visible", () => {
    const {game, send, timers} = client();
    const gold = {slot: 1, character: "2_4", role: "2_4", gold: 1, cards: 0};
    const card = {...gold, gold: 0, cards: 1};
    send({turnId: 5, stateRevision: 20, payoutReceipts: [gold]});
    const goldTimer = [...timers.values()][0];
    send({turnId: 5, stateRevision: 21, payoutReceipts: [card]});
    assert.deepEqual(Array.from(game.state.receiptEffects, e => e.id), ["receipt-20-0", "receipt-21-0"]);
    const cardEffect = game.state.receiptEffects[1];
    const cardTimer = [...timers.values()][1];
    send({turnId: 5, stateRevision: 21, payoutReceipts: [card]});
    send({turnId: 5, stateRevision: 22});
    assert.equal(timers.size, 2);
    assert.equal(game.state.receiptEffects[1], cardEffect);
    goldTimer.callback();
    assert.deepEqual(Array.from(game.state.receiptEffects, e => e.id), ["receipt-21-0"]);
    cardTimer.callback();
    assert.equal(game.state.receiptEffects.length, 0);
});

test("the Emperor's payment waits for delivery and keeps its place before later portrait receipts", () => {
    const {game, timers} = client();
    const receipt = {slot: 0, role: "4_2", character: "4_2", gold: 1, cards: 0};
    const deliver = game.queueReceipt({...receipt, id: "payment"}, 1, true);
    game.queueReceipt({...receipt, id: "next"}, 2);
    assert.equal(game.visibleReceipts().length, 0);
    assert.equal(timers.size, 0);
    deliver();
    assert.equal(game.visibleReceipts()[0].id, "payment");
    const [firstTimer] = timers.values();
    firstTimer.callback();
    assert.equal(game.visibleReceipts()[0].id, "next");
    const stale = game.queueReceipt({...receipt, id: "cancelled"}, 3, true);
    game.clearPayouts();
    stale();
    assert.equal(game.visibleReceipts().length, 0);
});

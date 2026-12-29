import test from "node:test";
import assert from "node:assert/strict";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";
import {serverFactory} from "../bot/server-strategy.mjs";
import {createBotClient} from "../bot/client.mjs";

const cards = types => types.map(support.district);
const market = "flea_market", tower = "observatory";
const city = ["seminary", "keep", "catacombs", "castle", "citadel", "watchtower"];
const leader = ["manor", "old_chest", "barracks", "citadel", market, "temple", "arsenal"];

// The real engine receives each command. Only the observer's cards and
// remembered types are passed to the strategy, even on the last turn
function finalTurn({hand = [market, tower], mine = city, other = leader, gold = 6, deck, role = "7_1",
    known = [], theirs = known, resource = false, players = 2, marked = false, tax = false, limit = role === "7_1" ? 3 : 1}) {
    const {game} = support.createRoom(players, (_, event, data) => {
        if (event === "message" || event === "setup-error") assert.fail(data);
    });
    const {room, state} = game;
    const setup = api.getDefaultSetup(players);
    setup.characters = ["1_3", "2_3", "3_1", "4_4", "5_1", "6_2", "7_1", "8_2"];
    if (tax) setup.characters.push("9_3");
    game.userEventHandlers["start-game"]("host", setup.characters, setup.districts.unique, null, support.timer,
        setup.districts.basic, {rules: setup.rules, starting: setup.starting});
    Object.assign(room, {phase: 2, currentPlayer: 0, currentCharacter: role, turnId: 14, roundNumber: 4, king: 1,
        ender: 1, tookResource: resource, incomeAction: false, buildDistricts: limit, characterFace: [],
        magistrated: marked ? [role, "5_1"] : [], districtDeckCount: deck.length, districtDiscardCount: 0});
    state.currentIndCharacter = Number(role[0]);
    state.characterRoles = {[role]: 0, "1_3": 1};
    state.districtDeck = cards(deck);
    state.districtDiscard = [];
    state.trueMagistrated = marked ? role : null;
    const types = [...mine, ...other, ...hand, ...theirs, ...deck];
    setup.districts = {basic: {}, unique: {}};
    for (const t of types) {
        const counts = api.districts[t].type === 9 ? setup.districts.unique : setup.districts.basic;
        counts[t] = (counts[t] || 0) + 1;
    }
    for (let slot = 0; slot < players; slot++) {
        const player = state.players[slot];
        const character = slot ? [setup.characters[slot - 1]] : [role];
        Object.assign(player, {character, choose: null, hand: cards(slot === 0 ? hand : slot === 1 ? theirs : []),
            action: !slot && role === "3_1" ? "magician-action" : null});
        room.playerCharacter[slot] = [...character];
        room.playerDistricts[slot] = cards(slot === 0 ? mine : slot === 1 ? other : []);
        for (const c of room.playerDistricts[slot]) if (c.type === "catacombs") c.catacombsGold = 0;
        room.playerGold[slot] = slot ? 0 : gold;
        room.playerHand[slot] = player.hand.length;
    }
    state.turnStartCitySize = api.getCityDistrictCount(room.playerDistricts[0]);
    game.refreshScoreDetails();
    const bot = serverFactory(api);
    const view = {slot: 0, setup, player: state.players[0], room, knownHands: {1: known}, knownDiscard: []};
    function act(event) {
        const move = bot.decide(view);
        assert.equal(move?.event, event, JSON.stringify([move?.event, move?.args, move?.reason]));
        const revision = room.stateRevision;
        const {player} = view;
        if (event === "take-card") view.knownDiscard.push(...player.choose.filter((_, i) => i !== move.args[0]).map(c => c.type));
        if (event === "flea-market-action") view.knownDiscard.push(player.hand[move.args[0]].type);
        if (event === "exchange-hand" && move.args[0] === 1) view.knownHands[1] = player.hand.map(c => c.type);
        game.slotEventHandlers[event](0, ...move.args);
        assert.ok(room.stateRevision > revision);
        return move;
    }
    return {act, view, room};
}

const pack = ["cathedral", "town_hall", "castle", "harbor", "docks", "harbor", "necropolis",
    "basilica", "museum", "church", "monastery", "palace", "prison", "fortress"];

test("Architect preserves the funded pair and replaces a failed draw even without a warrant", () => {
    for (const marked of [false, true]) for (const hand of [[market, tower], [tower, market]]) {
        const {act, room, view} = finalTurn({hand, deck: pack, marked});
        assert.equal(act("build").args[0], hand.indexOf(market));
        assert.deepEqual(act("take-resources").args, ["card"]);
        act("take-card");
        assert.deepEqual(act("flea-market-action").args, [1, 6]);
        assert.deepEqual(view.player.hand.map(c => c.type), [tower, "castle"]);
        assert.deepEqual(act("build").args, [0]);
        assert.equal(room.playerScore[0], 28);
        act("end-turn");
        assert.deepEqual(room.winnerPlayers, [0]);
    }
});

test("the Architect wins on nominal value by funding three cheaper builds after the Factory discount", () => {
    const {act, room} = finalTurn({
        hand: ["town_hall", "monastery", "harbor", "framework", "manor"],
        mine: ["palace", market, "factory", "catacombs", "dragon_gate"],
        other: ["castle", "catacombs", "barracks", "manor", "papal_residence", "seminary", "old_chest", "harbor"],
        gold: 6, deck: ["sloboda", "watchtower", "church"]
    });
    room.playerDistricts[0][1].actionsUsed = {flea_market: room.turnId};
    assert.deepEqual(act("take-resources").args, ["coins"]);
    for (let i = 0; i < 3; i++) act("build");
    assert.deepEqual(room.playerDistricts[0].slice(-3).map(c => c.type).sort(), ["framework", "manor", "monastery"]);
    assert.equal(room.playerGold[0], 0);
    assert.equal(room.playerScore[0], 34);
    assert.equal(room.playerScore[1], 34);
    act("end-turn");
    assert.deepEqual(room.winnerPlayers, [0]);
});

test("an affordable missing color beats an expensive card on the five-seat final turn", () => {
    const {act, room} = finalTurn({deck: ["palace", "harbor", "castle", "docks", "cathedral"], players: 5});
    act("build");
    assert.equal(room.playerDistricts[0].at(-1).type, market);
    assert.deepEqual(act("take-resources").args, ["card"]);
    assert.deepEqual(act("take-card").args, [1]);
    act("build");
    assert.equal(room.playerDistricts[0].at(-1).type, "harbor");
    assert.equal(room.playerScore[0], 31);
});

test("a fully known larger hand of duplicates loses to a Magician redraw", () => {
    const {act, room} = finalTurn({role: "3_1", resource: true, hand: ["castle", "palace"], gold: 4,
        known: ["keep", "citadel", "castle", "watchtower"], deck: ["harbor", "manor", "church", "fortress"]});
    assert.deepEqual(act("exchange-hand").args, [0, [0, 1]]);
    act("build");
    assert.equal(room.playerDistricts[0].at(-1).type, "harbor");
    assert.equal(room.playerScore[0], 27);
});

test("a known winning card in a smaller hand deserves an exchange", () => {
    const {act} = finalTurn({role: "3_1", resource: true, hand: ["castle", "palace"], gold: 4,
        known: ["harbor"], deck: ["manor", "church", "fortress"]});
    assert.deepEqual(act("exchange-hand").args, [1]);
    assert.deepEqual(act("build").args, [0]);
});

test("the Observatory comes first when the extra choice can complete the rainbow for two", () => {
    // The Market district is green, unlike the Flea Market in hand
    const {act, room} = finalTurn({deck: ["cathedral", "castle", "market", "palace"]});
    assert.deepEqual(act("build").args, [1]);
    const draw = act("take-resources");
    assert.deepEqual(draw.args, ["card"]);
    assert.equal(draw.drawPlan.score, 30.25);
    assert.deepEqual(act("take-card").args, [2]);
    assert.deepEqual(act("build").args, [1]);
    assert.equal(room.playerScore[0], 31);
});

test("the same cards require gold when a failed draw would lose the game", () => {
    const {act, room} = finalTurn({deck: ["cathedral", "castle", "market", "palace"],
        gold: 4, other: leader.with(5, "palace")});
    assert.equal(room.playerScore[1], 27);
    assert.deepEqual(act("take-resources").args, ["coins"]);
    act("build");
    act("build");
    assert.equal(room.playerScore[0], 28);
});

test("the Market can cycle the Observatory when a better fallback is already in hand", () => {
    const {act, room} = finalTurn({resource: true, hand: [tower, "harbor"], mine: [...city, market], limit: 2,
        deck: ["necropolis", "church", "castle"], gold: 4});
    assert.deepEqual(act("flea-market-action").args, [0, 6]);
    act("build");
    act("build-necropolis");
    assert.equal(room.playerScore[0], 35);
});

test("the Magician keeps a winning fallback while cycling only the spare card", () => {
    const {act, room} = finalTurn({role: "3_1", hand: ["harbor", "castle"], resource: true,
        known: ["keep", "watchtower", "church", "castle"], deck: ["church", "dragon_gate", "manor"], gold: 6});
    assert.deepEqual(act("exchange-hand").args, [0, [1]]);
    assert.deepEqual(act("build").args, [0]);
    assert.equal(room.playerScore[0], 27);
});

test("the Magician can use an ordinary gold resource to fund a known winning hand", () => {
    const {act, room} = finalTurn({role: "3_1", hand: ["castle"], known: ["dragon_gate"],
        deck: ["manor", "prison", "church", "watchtower"], gold: 4});
    assert.deepEqual(act("exchange-hand").args, [1]);
    assert.deepEqual(act("take-resources").args, ["coins"]);
    act("build");
    assert.equal(room.playerScore[0], 29);
});

test("partial hand information is not access to the opponent's remaining cards", () => {
    const checks = [];
    for (const [a, b] of [["harbor", "castle"], ["castle", "harbor"]]) {
        const {act} = finalTurn({role: "3_1", hand: ["castle", "citadel"], resource: true, gold: 4,
            known: ["watchtower", "citadel"], theirs: ["watchtower", "citadel", a],
            deck: [b, "church", "keep"]});
        const move = act("exchange-hand");
        assert.deepEqual(move.args, [0, [0, 1]]);
        assert.ok(Math.abs(move.drawPlan.win - 0.5) < 1e-10);
        checks.push(move.drawPlan);
    }
    assert.deepEqual(checks[0], checks[1]);
});

test("two coins fund a winning Market replacement that a card resource cannot pay for", () => {
    const {act, room} = finalTurn({other: leader.with(5, "palace"), mine: [...city, market], hand: ["castle"],
        gold: 2, deck: ["harbor", "temple"]});
    const choice = act("take-resources");
    assert.deepEqual(choice.args, ["coins"]);
    assert.equal(choice.drawPlan.win, 0.5);
    act("flea-market-action");
    act("build");
    assert.equal(room.playerScore[0], 31);
});

test("pay to zero before taking coins when the tax would break the second build", () => {
    const {act, room} = finalTurn({players: 5, other: leader.with(5, "palace"), gold: 4,
        deck: ["castle", "watchtower"], tax: true});
    assert.deepEqual(act("build").args, [1]);
    assert.equal(room.playerGold[0], 0);
    assert.deepEqual(act("take-resources").args, ["coins"]);
    act("build");
    assert.equal(room.playerScore[0], 28);
});

test("the Magician can use the second replacement as payment for the Den", () => {
    const {act, room} = finalTurn({role: "3_1", hand: ["castle", "citadel"], resource: true, gold: 5,
        known: ["castle", "keep", "citadel"], deck: ["den_of_thieves", "castle"]});
    assert.deepEqual(act("exchange-hand").args, [0, [0, 1]]);
    assert.deepEqual(act("build-den-of-thieves").args, [[1], 0]);
    assert.equal(room.playerScore[0], 26);
});

test("a warrant cannot make four known duplicates better than a protected draw", () => {
    const {act, room} = finalTurn({role: "3_1", resource: true, hand: ["castle", "palace"], gold: 4,
        marked: true, other: leader.with(0, "harbor"), known: ["keep", "citadel", "castle", "watchtower"],
        deck: ["harbor", "manor", "church", "fortress"]});
    assert.deepEqual(act("exchange-hand").args, [0, [0, 1]]);
    act("build");
    assert.equal(room.playerScore[0], 27);
    assert.equal(room.currentPlayer, 0);
});

test("a Museum drawn on the Market uses the old fallback as an exhibit", () => {
    const {act, room} = finalTurn({deck: ["cathedral", "town_hall", "museum", "harbor", "church", "docks"]});
    act("build");
    act("take-resources");
    act("take-card");
    act("flea-market-action");
    act("build");
    assert.equal(room.playerDistricts[0].at(-1).type, "museum");
    act("museum-action");
    assert.equal(room.playerScore[0], 29);
});

test("a fully buildable larger hand can still be too weak to win for the Magician", () => {
    const {act, room} = finalTurn({role: "3_1", hand: ["castle", "citadel"], resource: true,
        known: ["temple", "church", "prison", "old_chest"], deck: ["harbor", "palace", "church", "manor"], gold: 4});
    assert.deepEqual(act("exchange-hand").args, [0, [0, 1]]);
    act("build");
    assert.equal(room.playerScore[0], 27);
});

test("the Magician values a spare card as payment instead of trading a winning Den", () => {
    const {act, room} = finalTurn({role: "3_1", hand: ["den_of_thieves", "castle"], resource: true, gold: 5,
        known: ["temple", "church", "prison", "old_chest"], deck: ["temple", "cathedral", "church", "castle"]});
    assert.deepEqual(act("build-den-of-thieves").args, [[1], 0]);
    assert.equal(room.playerScore[0], 26);
});

test("the Magician uses the hand actually inspected by the Spy through the seat client", () => {
    const theirs = ["castle", "keep", "watchtower", "seminary"];
    const {view: {room, player, setup}} = finalTurn({role: "3_1", hand: ["castle", "palace"], resource: true,
        gold: 4, theirs, deck: ["church", "castle", "harbor", "watchtower"]});
    const sent = [];
    assert.deepEqual(serverFactory(api).decide({room, player, setup, slot: 0}).args, [1]);
    const client = createBotClient({userId: "host", send: (...args) => sent.push(args)}, serverFactory(api));
    client.receive("game-setup", setup);
    const spy = {...room, currentCharacter: "2_3", turnId: room.turnId - 1,
        playerCharacter: {0: ["2_3", 0], 1: ["1_3", 0]}};
    const own = {...player, character: ["2_3", "3_1"]};
    client.receive("state", {...spy, phase: 3, targetSlot: 1, stateRevision: 50, playerHand: {0: 2, 1: 0}});
    client.receive("player-state", {...own, action: "spy-cards", choose: cards(theirs)});
    assert.ok(client.act());
    client.receive("state", {...spy, targetSlot: null, stateRevision: 51});
    client.receive("player-state", {...own, action: null, choose: null});
    client.flush();
    client.receive("state", {...room, stateRevision: 52, playerCharacter: {0: own.character, 1: spy.playerCharacter[1]}});
    client.receive("player-state", own);
    assert.ok(client.act());
    assert.deepEqual(sent, [["spy-cards-end"], ["exchange-hand", 0, [0, 1]]]);
});

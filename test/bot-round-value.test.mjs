import test from "node:test";
import assert from "node:assert/strict";
import support from "../test-support/game.cjs";
import api from "../public/setup.js";
import {adaptiveFactories} from "../bot/strategies.mjs";
import {duelOffer} from "../bot/duel.mjs";
import {rivalHands, roundForecast, witchRead} from "../bot/duel-round.mjs";
import {blackmailResponse} from "../bot/blackmail.mjs";
import {context} from "../bot/position.mjs";
import {plan} from "../bot/plans.mjs";
import {defaultWeights} from "../bot/index.mjs";

const witch = ["1_2", "2_2", "3_2", "4_1", "5_1", "6_2", "7_4", "8_1"];
const magistrate = ["1_3", "2_3", "3_4", "4_4", "5_1", "6_2", "7_1", "8_2"];
const assassin = ["1_1", "2_3", "3_2", "4_4", "5_4", "6_2", "7_2", "8_1"];
const cards = types => types.map(support.district);

function position(roster = witch) {
    const setup = api.getDefaultSetup(2);
    setup.characters = [...roster];
    Object.assign(setup.starting, {minUnique: 1, exactUnique: true});
    setup.districts.basic = {manor: 4, castle: 4, palace: 3, docks: 2, harbor: 4, town_hall: 2, temple: 1,
        church: 3, monastery: 3, cathedral: 2, watchtower: 3, prison: 3, barracks: 3, fortress: 2,
        seminary: 2, sloboda: 2, papal_residence: 1, citadel: 2};
    setup.districts.unique = {haunted_quarter: 1, keep: 2, framework: roster === magistrate ? 3 : 1,
        arsenal: 2, observatory: 1, poor_house: 1, basilica: 1, museum: 1, well_of_wishes: 1, factory: 1,
        capitol: 1, necropolis: 1, forgery: 1, laboratory: 1, school_of_magic: 1, den_of_thieves: 1,
        dragon_gate: 1, park: 1, great_wall: 1, judicial_chamber: 1, flea_market: 3, old_chest: 2, masons_guild: 1};
    const {game} = support.createRoom(2);
    game.userEvent("host", "start-game", [setup.characters, setup.districts.unique, null, support.timer,
        setup.districts.basic, {rules: setup.rules, starting: setup.starting}]);
    const {room, state} = game;
    const player = state.players[0];
    const view = {room, player, setup, slot: 0};
    Object.assign(room, {king: 1, currentPlayer: 0, phase: 1, playerCharacter: {0: [], 1: [0]}});
    Object.assign(player, {character: [], action: "choose", choose: roster.slice(1, 7),
        hand: cards(["docks", "cathedral", "flea_market", "manor"])});
    const bot = adaptiveFactories[2](api);
    function choice(offer, held = []) {
        Object.assign(player, {choose: offer, character: held, action: [3, 5].includes(offer.length) ? "discard" : "choose"});
        room.playerCharacter[0] = held.map(() => 0);
        game.refreshScoreDetails();
        const {ranking, args} = bot.decide(view);
        assert.ok(ranking.every(item => Number.isFinite(item.score) && Number.isFinite(item.tree)));
        return offer[args[0]];
    }
    function ctx() {
        game.refreshScoreDetails();
        return context(api, {...view, duel: duelOffer(view), weights: defaultWeights});
    }
    return {game, ctx, view, player, room, setup, state, choice};
}

test("when both rival roles can finish before the Bishop, take the earlier Shaman", () => {
    const {view, room, player, choice} = position(magistrate);
    room.roundNumber = 5;
    room.playerGold = {0: 0, 1: 7};
    room.playerHand = {0: 4, 1: 9};
    room.playerDistricts[0] = cards(["docks", "seminary", "haunted_quarter", "forgery", "church", "palace"]);
    room.playerDistricts[1] = cards(["keep", "monastery", "citadel", "old_chest", "basilica"]);
    player.hand = cards(["town_hall", "church", "judicial_chamber", "temple"]);
    view.knownHands = {1: ["necropolis", "framework", "arsenal"]};
    assert.equal(choice(magistrate.slice(2)), "3_4");
});

test("a first deal reserves exactly one special even when the known card is already special", () => {
    const {ctx, view} = position();
    for (const id of ["docks", "museum"]) {
        view.knownHands = {1: [id]};
        const c = ctx();
        const before = structuredClone(c.unseen);
        const hands = rivalHands(c);
        assert.equal(hands.length, 4);
        for (const hand of hands) {
            assert.equal(hand.length, 4);
            assert.equal(hand[0].type, id);
            assert.equal(hand.filter(card => card.kind === 9).length, 1);
        }
        assert.deepEqual(c.unseen, before);
        assert.deepEqual(rivalHands(c), hands);
    }
});

test("the estimate depends on visible information only, independent of the inventory key order", () => {
    for (const roles of [assassin, witch, magistrate]) {
        const {state, ctx} = position(roles);
        const value = c => roundForecast(c).evaluate(...roles.slice(0, 6));
        const before = value(ctx());
        assert.ok(Number.isFinite(before));
        state.players[1].hand = cards(["museum", "castle", "church", "prison"]);
        state.players[1].character = [roles[7]];
        state.districtDeck.reverse();
        const next = ctx();
        next.unseen.counts = Object.fromEntries(Object.entries(next.unseen.counts).reverse());
        assert.equal(value(next), before);
        next.rivals[0].known = state.players[1].hand.map(c => c.type);
        assert.equal(rivalHands(next).length, 1);
        assert.notEqual(value(next), before);
    }
});

test("incomplete observations, a ban, a Theater or an unsupported ruleset preserve the tactical search", () => {
    const {ctx, setup, room, player} = position();
    assert.ok(roundForecast(ctx()));
    assert.equal(roundForecast({...ctx(), duel: {}}), undefined);
    assert.equal(roundForecast({...ctx(), unseen: {counts: {}, total: 0}}), undefined);
    room.buildingBan = true;
    assert.equal(roundForecast(ctx()), undefined);
    room.buildingBan = false;
    setup.districts.unique.theater = 1;
    assert.equal(roundForecast(ctx()), undefined);
    delete setup.districts.unique.theater;
    setup.districts.basic.manor--;
    setup.districts.basic.castle++;
    assert.ok(roundForecast(ctx()));
    player.choose = witch.slice(0, 7);
    assert.equal(roundForecast(ctx()), undefined);
    player.choose = witch.slice(1, 7);
    setup.rules.bonuses.firstCity = 9;
    assert.equal(roundForecast(ctx()), undefined);
    setup.rules.bonuses.firstCity = 4;
    setup.districts.unique = {museum: 1};
    assert.equal(roundForecast(ctx()), undefined);
});

test("the Witch distinguishes a deliberate ban and a final unchosen role without seeing the rival's pick", () => {
    const {ctx} = position();
    const c = ctx();
    const odds = early => witchRead(c, "2_2", "4_1", early);
    const before = odds(true);
    assert.ok(before > 0 && before < 1);
    assert.notEqual(before, odds(false));
    assert.ok(Math.abs(before + witchRead(c, "4_1", "2_2", true) - 1) < 1e-9);
    c.duel.ownCalls = {"2_2": 2};
    assert.notEqual(odds(true), before);
    const value = () => roundForecast(c).evaluate("1_2", "2_2", "4_1", "3_2", "6_2", "7_4");
    const neutral = value();
    c.duel.spells = {"2_2": 2};
    assert.notEqual(value(), neutral);
});

test("against a likely Witch, take the crown even if the Blackmailer can target a full purse", () => {
    const {room, player, choice} = position();
    room.roundNumber = 2;
    room.playerDistricts = {0: cards(["monastery"]), 1: cards(["school_of_magic"])};
    room.playerHand = {0: 3, 1: 3};
    room.playerGold = {0: 2, 1: 4};
    player.hand = cards(["docks", "church", "haunted_quarter"]);
    assert.equal(choice(["2_2", "3_2", "4_1", "6_2", "7_4", "8_1"]), "4_1");
});

test("if the Bishop has already been taken, ban the Warlord despite the apparent protection", () => {
    const {room, player, choice, view} = position();
    room.roundNumber = 4;
    room.playerDistricts = {0: cards(["monastery", "church", "seminary", "flea_market"]),
        1: cards(["school_of_magic", "citadel", "seminary"])};
    room.playerHand = {0: 2, 1: 3};
    room.playerGold = {0: 0, 1: 6};
    view.knownHands = {1: ["harbor"]};
    player.hand = cards(["docks", "forgery"]);
    const offer = ["2_2", "3_2", "4_1", "5_1", "7_4", "8_1"];
    choice(offer);
    assert.equal(choice(offer.filter(id => id !== "5_1"), ["5_1"]), "8_1");
});

test("guard the Dragon Gate when a missing Diplomat can trade a Monastery for it", () => {
    const {room, player, choice} = position(magistrate);
    room.roundNumber = 4;
    room.playerDistricts = {0: cards(["dragon_gate", "old_chest", "manor", "palace"]),
        1: cards(["castle", "monastery", "cathedral", "palace"])};
    room.playerHand = {0: 2, 1: 3};
    room.playerGold = {0: 0, 1: 7};
    player.hand = cards(["arsenal", "school_of_magic"]);
    assert.equal(choice(["1_3", "2_3", "3_4", "4_4", "5_1", "7_1"]), "5_1");
});

test("blackmail on both characters prices the remaining hand without exposing it in the decision", () => {
    const {room, player, ctx, state} = position();
    Object.assign(room, {phase: 2, currentCharacter: "4_1", roundNumber: 2, playerGold: {0: 6, 1: 0},
        playerCharacter: {0: ["4_1", 0], 1: ["2_2", 0]}, blackmailed: ["4_1", "7_4"]});
    Object.assign(player, {action: "blackmailed-response", character: ["4_1", "7_4"],
        hand: cards(["manor", "museum", "harbor", "town_hall"])});
    const response = () => blackmailResponse(ctx());
    const both = response();
    assert.ok(Number.isFinite(both.afterPayment.value));
    assert.ok(!("remaining" in both.afterPayment) && !("city" in both.afterPayment));
    state.trueBlackmailed = "4_1";
    assert.deepEqual(response(), both);
    state.trueBlackmailed = "7_4";
    assert.deepEqual(response(), both);
    player.character[1] = "6_2";
    assert.notEqual(response().afterPayment.value, both.afterPayment.value);
});

test("the Alchemist funds two final builds instead of replacing the Temple with a Necropolis", () => {
    const {game, room, player, view} = position();
    Object.assign(room, {phase: 2, roundNumber: 9, turnId: 35, ender: 1, currentCharacter: "6_2",
        buildDistricts: 1, tookResource: false, incomeAction: false, playerGold: {0: 1, 1: 1},
        playerCharacter: {0: ["6_2", 0], 1: ["1_2", "4_1"]}, playerHand: {0: 5, 1: 2},
        playerDistricts: {0: cards(["temple", "observatory", "cathedral", "harbor", "town_hall"]),
            1: cards(["sloboda", "well_of_wishes", "flea_market", "monastery", "keep", "masons_guild", "palace"])}});
    Object.assign(player, {action: null, character: ["6_2", "8_1"], choose: null,
        hand: cards(["keep", "barracks", "necropolis", "prison", "manor"])});
    const bot = adaptiveFactories[2](api);
    game.refreshScoreDetails();
    const current = () => context(api, {...view, weights: defaultWeights});
    assert.deepEqual(bot.decide(view).args, ["coins"]);
    const line = () => plan(current(), 3);
    assert.equal(line().followUp.score, 30);
    room.tookResource = true;
    room.playerGold[0] = 3;
    const move = bot.decide(view);
    assert.equal(move.event, "build");
    assert.ok(["manor", "barracks"].includes(player.hand[move.args[0]].type));
    for (const key of ["assassined", "witched", "robbed"]) {
        room[key] = "8_1";
        assert.equal(line().followUp, undefined);
        room[key] = null;
    }
    player.character.pop();
    assert.equal(line().followUp, undefined);
});

test("the Diplomat tries the Market before an exchange when the Shaman disabled the entire hand", () => {
    const {room, player, game, view} = position(magistrate);
    Object.assign(room, {phase: 2, roundNumber: 4, turnId: 16, currentCharacter: "8_2", buildDistricts: 1,
        tookResource: true, incomeAction: true, king: 0, playerGold: {0: 2, 1: 2}, playerHand: {0: 2, 1: 2},
        playerCharacter: {0: ["1_3", "8_2"], 1: ["2_3", "3_4"]}, playerDistricts: {
            0: cards(["fortress", "prison", "flea_market", "docks", "dragon_gate"]),
            1: cards(["harbor", "temple", "town_hall", "keep", "flea_market", "haunted_quarter"])}});
    Object.assign(player, {action: "diplomat-action", character: ["1_3", "8_2"], shamanForbiddenKind: 9,
        choose: null, hand: cards(["forgery", "observatory"])});
    game.refreshScoreDetails();
    const decide = () => adaptiveFactories[2](api).decide(view);
    const move = decide();
    assert.equal(move.event, "flea-market-action");
    assert.equal(move.args[1], 2);
    assert.ok(move.chance > 0.25 && move.chance < 1);
    room.playerDistricts[0][2].actionsUsed = {flea_market: room.turnId};
    assert.notEqual(decide().event, "flea-market-action");
    delete room.playerDistricts[0][2].actionsUsed;
    delete player.shamanForbiddenKind;
    assert.notEqual(decide().event, "flea-market-action");
});

test("the Alchemist still searches for a card when a later Collector has not drawn yet", () => {
    const {game, view, player, room, setup} = position();
    Object.assign(setup.districts.unique, {catacombs: 2, money_changers: 1});
    Object.assign(room, {phase: 2, roundNumber: 9, turnId: 35, ender: 1, currentCharacter: "6_2",
        buildDistricts: 1, tookResource: false, incomeAction: false, playerGold: {0: 4, 1: 1},
        playerCharacter: {0: [0, "6_2"], 1: ["1_2", "4_1"]}, playerHand: {0: 2, 1: 0},
        districtDeckCount: 41, districtDiscardCount: 21, witched: "2_2", witchedstate: 2,
        playerDistricts: {0: cards(["factory", "flea_market", "park", "harbor", "laboratory", "palace"]),
            1: cards(["castle", "seminary", "town_hall", "great_wall", "well_of_wishes", "monastery", "cathedral"])}});
    Object.assign(player, {action: null, character: ["7_4", "6_2"], choose: null, hand: cards(["catacombs", "flea_market"])});
    view.knownDiscard = ["catacombs", "capitol", "framework", "manor", "citadel", "keep", "prison", "watchtower",
        "dragon_gate", "arsenal", "temple", "judicial_chamber", "prison", "keep", "observatory"];
    game.refreshScoreDetails();
    assert.deepEqual(room.playerScore, {0: 28, 1: 37});
    const decide = () => adaptiveFactories[2](api).decide(view);
    const early = decide();
    assert.deepEqual(early.args, ["card"]);
    assert.equal(early.drawPlan, undefined);
    room.witched = "7_4";
    assert.ok(decide().drawPlan);
});

test("the Magician saves the missing noble color for a later Merchant instead of cycling it", () => {
    const {game, view, player, room, setup} = position();
    setup.characters = ["1_1", "2_3", "3_1", "4_1", "5_4", "6_1", "7_1", "8_3"];
    Object.assign(room, {phase: 2, roundNumber: 5, turnId: 16, ender: 1, currentCharacter: "3_1",
        characterInGame: setup.characters, buildDistricts: 1, tookResource: false, incomeAction: false,
        playerGold: {0: 0, 1: 1}, playerCharacter: {0: [0, "3_1"], 1: ["1_1", 0]}, playerHand: {0: 1, 1: 0},
        playerDistricts: {0: cards(["library", "prison", "cathedral", "harbor", "stable"]),
            1: cards(["poor_house", "market", "manor", "artisans_court", "castle", "tavern", "barracks"])}});
    Object.assign(player, {action: "magician-action", character: ["6_1", "3_1"], choose: null, hand: cards(["castle"])});
    game.refreshScoreDetails();
    const move = adaptiveFactories[2](api).decide(view);
    assert.equal(move.event, "take-resources");
    assert.deepEqual(move.args, ["card"]);
});

test("before anyone finishes, the Magician keeps the Palace for a later Marshal and all five colors", () => {
    const {game, view, player, room, setup} = position();
    setup.characters = ["1_1", "2_3", "3_1", "4_1", "5_4", "6_1", "7_1", "8_3"];
    Object.assign(setup.districts.basic, {tavern: 5, market: 4, trading_post: 3});
    Object.assign(setup.districts.unique, {gold_mine: 1, money_changers: 1});
    Object.assign(room, {phase: 2, roundNumber: 5, turnId: 16, ender: null, currentCharacter: "3_1",
        characterInGame: setup.characters, buildDistricts: 1, tookResource: false, incomeAction: false,
        playerGold: {0: 2, 1: 1}, playerCharacter: {0: [0, "3_1"], 1: [0, 0]}, playerHand: {0: 2, 1: 1},
        playerDistricts: {0: cards(["monastery", "money_changers", "harbor", "tavern", "barracks", "temple"]),
            1: cards(["castle", "monastery", "fortress", "gold_mine", "palace"])}});
    Object.assign(player, {action: "magician-action", character: ["8_3", "3_1"], choose: null,
        hand: cards(["palace", "cathedral"])});
    view.knownHands = {1: ["laboratory"]};
    game.refreshScoreDetails();
    const decide = () => adaptiveFactories[2](api).decide(view);
    const move = decide();
    assert.equal(move.event, "take-resources");
    assert.deepEqual(move.args, ["card"]);
    room.assassined = "8_3";
    assert.equal(decide().event, "exchange-hand");
});

test("the Magician funds a winning Cathedral before taking the rival's five-card hand", () => {
    const {game, view, player, room, setup} = position();
    setup.characters = ["1_1", "2_3", "3_1", "4_1", "5_4", "6_1", "7_1", "8_3"];
    Object.assign(setup.districts.basic, {tavern: 5, market: 4, trading_post: 3});
    Object.assign(setup.districts.unique, {catacombs: 1, money_changers: 1});
    Object.assign(room, {phase: 2, roundNumber: 5, turnId: 16, ender: null, currentCharacter: "3_1",
        characterInGame: setup.characters, assassined: "8_3", buildDistricts: 1, tookResource: false, incomeAction: false,
        playerGold: {0: 3, 1: 0}, playerCharacter: {0: [0, "3_1"], 1: ["1_1", 0]}, playerHand: {0: 4, 1: 5},
        playerDistricts: {0: cards(["temple", "tavern", "catacombs", "keep", "market", "old_chest", "school_of_magic"]),
            1: cards(["town_hall", "palace", "castle", "prison", "church", "fortress"])}});
    room.playerDistricts[0][2].catacombsGold = 0;
    Object.assign(player, {action: "magician-action", character: ["8_3", "3_1"], choose: null,
        hand: cards(["money_changers", "park", "great_wall", "cathedral"])});
    view.knownHands = {1: ["docks", "monastery", "temple", "trading_post"]};
    const decide = () => {
        game.refreshScoreDetails();
        const {event, args} = adaptiveFactories[2](api).decide(view);
        return [event, ...args];
    };
    assert.deepEqual(decide(), ["take-resources", "coins"]);
    room.tookResource = true;
    room.playerGold[0] += 2;
    assert.deepEqual(decide(), ["build", 3]);
    room.playerDistricts[0].push(player.hand.pop());
    room.playerHand[0]--;
    room.playerGold[0] = 0;
    room.buildDistricts = 0;
    room.ender = 0;
    assert.deepEqual(decide(), ["exchange-hand", 1]);
});

test("an empty-handed Magician can deny a finishing Palace even when it is a duplicate", () => {
    const {game, view, player, room, setup} = position();
    setup.characters = ["1_1", "2_3", "3_1", "4_1", "5_4", "6_1", "7_1", "8_3"];
    Object.assign(room, {phase: 2, roundNumber: 5, turnId: 16, ender: null, currentCharacter: "3_1",
        characterInGame: setup.characters, assassined: "8_3", buildDistricts: 1, tookResource: false, incomeAction: false,
        playerGold: {0: 3, 1: 2}, playerCharacter: {0: ["1_1", "3_1"], 1: [0, "2_3"]}, playerHand: {0: 0, 1: 1},
        playerDistricts: {0: cards(["gold_mine", "town_hall", "tavern", "palace", "temple", "cathedral"]),
            1: cards(["prison", "stable", "church", "great_wall", "town_hall", "castle"])}});
    Object.assign(player, {action: "magician-action", character: ["1_1", "3_1"], choose: null, hand: []});
    view.knownHands = {1: ["palace"]};
    game.refreshScoreDetails();
    const move = adaptiveFactories[2](api).decide(view);
    assert.equal(move.event, "exchange-hand");
    assert.deepEqual(move.args, [1]);
});

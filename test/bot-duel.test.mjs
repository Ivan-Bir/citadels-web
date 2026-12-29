import test from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {createBot, defaultWeights} from "../bot/index.mjs";
import {createBotClient} from "../bot/client.mjs";
import {adaptive, adaptiveFactories, phaseWeights} from "../bot/strategies.mjs";
import {botPreset} from "../bot/tools/bot-preset.mjs";
import {playMatch} from "../bot/tools/bot-match.mjs";
import {duelOffer, pairPressure} from "../bot/duel.mjs";
import {context} from "../bot/position.mjs";
import {targets} from "../bot/roles.mjs";
import {diplomatOptions} from "../bot/diplomat.mjs";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";

function duelSetup() {
    const setup = botPreset(["--setup", fileURLToPath(new URL("../bot/setup-second-line.json", import.meta.url))]);
    setup.characters.splice(8);
    setup.characters[3] = "4_1";
    return setup;
}

// Replay the original opponent's draft when testing the two recorded turns
// Keep the recorded opening for tests of later decisions. The bot still
// sees its own offer and the engine confirms the actual pick to its seat
function recordedCrown(picks) {
    const bot = adaptiveFactories[2](api);
    return {decide(view) {
        const move = bot.decide(view);
        const pick = view.room.phase === 1 && picks[view.room.roundNumber]?.[view.player.choose.length];
        if (!pick) return move;
        const index = view.player.choose.indexOf(pick);
        assert.ok(index >= 0);
        return {...move, args: [index]};
    }};
}

function duel(round, secondBot = createBot(api, {...adaptive[2].weights, duelWitchValue: 0})) {
    const setup = duelSetup();
    const clients = new Map();
    const {game} = support.createRoom(2, (target, event, payload) => {
        if (event === "message" || event === "setup-error") assert.fail(payload);
        for (const id of typeof target === "string" ? [target] : target)
            clients.get(id)?.receive(event, payload);
    });
    game.userEvent("host", "start-game", [setup.characters, setup.districts.unique, null, support.timer,
        setup.districts.basic, {rules: setup.rules, starting: setup.starting}]);
    const {room, state} = game;
    const first = round === 1;
    const hidden = first ? "6_2" : "3_2";
    const hands = first ? [["barracks", "market", "great_wall", "church"], ["palace", "framework", "monastery", "manor"]]
        : [["market"], ["palace", "manor"]];
    Object.assign(room, {king: 1, currentPlayer: 1, roundNumber: round, turnId: first ? 0 : 4});
    state.discarded = [hidden];
    state.characterDeck = setup.characters.filter(id => id !== hidden);
    let decision, observation;
    for (const slot of [0, 1]) {
        const hand = hands[slot].map(support.district);
        Object.assign(state.players[slot], {action: slot ? "choose" : null, choose: slot ? state.characterDeck : null, hand});
        room.playerHand[slot] = hand.length;
        if (!first) {
            room.playerGold[slot] = slot ? 3 : 0;
            room.playerDistricts[slot] = (slot ? ["church", "great_wall"] : ["monastery", "barracks"]).map(support.district);
        }
        const userId = room.playerSlots[slot];
        const bot = slot === 1 ? recordedCrown({1: {7: "2_2"}, 2: {7: "6_2"}}) : secondBot;
        clients.set(userId, createBotClient({userId, send: (event, ...args) => game.userEvent(userId, event, args)}, {
            decide(view) {
                observation = structuredClone(view);
                decision = bot.decide(view);
                return decision;
            }
        }));
    }
    game.refreshScoreDetails();
    for (const userId of clients.keys()) game.userJoin({userId, userName: userId});
    function act(event) {
        const revision = room.stateRevision;
        for (const client of clients.values()) client.flush();
        assert.ok(clients.get(room.playerSlots[room.currentPlayer]).act());
        assert.equal(decision.event, event);
        assert.ok(room.stateRevision > revision);
        return decision;
    }
    function draft() {
        return ["take", "take", "discard", "take", "discard", "take"].map(action => act(action + "-character"));
    }
    return {room, state, draft, act, view: () => observation};
}

test("duel Blackmailer deduces the Abbot, excluding the original discard, own ban and both own roles", () => {
    const {state, draft, act} = duel(1);
    assert.deepEqual(draft().slice(1).map(m => m.ranking[0].role), ["5_2", "1_2", "3_2", "4_1", "8_2"]);
    assert.deepEqual(state.players[1].character, ["2_2", "3_2"]);
    const move = act("threat-character");
    assert.deepEqual(move.args, ["5_2", "8_2"]);
    assert.equal(state.trueBlackmailed, "5_2");
    assert.deepEqual(move.weights.map(t => t.role), ["5_2", "8_2", "7_2"]);
    assert.equal(move.weights[0].chance, 1);
    assert.equal(move.weights[1].chance + move.weights[2].chance, 1);
});

test("the default duel boost adds ten percent only to Witch picks, leaving bans and other roles unchanged", () => {
    const {act, view} = duel(1);
    for (const event of ["take-character", "take-character", "discard-character"]) {
        act(event);
        const scores = overrides => Object.fromEntries(createBot(api, overrides).decide(view())
            .ranking.map(item => [item.role, item.score]));
        const expected = scores({duelWitchValue: 1});
        if (event === "take-character") expected["1_2"] *= 1.1;
        assert.deepEqual(scores(), expected);
    }
});

test("the last chooser excludes her ban and leftover without learning which early card was discarded", () => {
    const {draft, act, room, view} = duel(1, adaptiveFactories[2](api));
    const choices = draft().map(move => move.ranking[0].role);
    assert.equal(choices[1], "1_2");
    const leftover = view().player.choose.find(role => role !== choices[5]);
    act("take-resources");
    if (room.phase === 3) act("take-card");
    const {weights} = act("bewitch-character");
    const chance = id => weights.find(t => t.role === id)?.chance;
    assert.equal(chance(choices[2]), undefined);
    assert.equal(chance(leftover), undefined);
    assert.ok(chance("6_2") > 0 && chance("2_2") > 0);
    assert.ok(Math.abs(chance("6_2") + chance("2_2") - 1) < 1e-10);
    assert.ok(Math.abs(chance(choices[3]) + chance(choices[4]) - 1) < 1e-10);
    for (const t of weights) {
        const other = weights.find(o => o.role === t.alternative);
        assert.equal(other.alternative, t.role);
        assert.ok(Math.abs(t.chance + other.chance - 1) < 1e-10);
    }
});

test("the no-repeat deduction requires the previous random discard, not a ban or a guess", () => {
    const setup = duelSetup();
    const all = setup.characters;
    const room = {roundNumber: 3, playerGold: [2, 2], playerHand: [4, 4], playerScore: [7, 6],
        characterInGame: all, skippedRoles: {"4_1": 2, "7_2": 2, "5_2": 2}};
    const view = {slot: 0, setup, room, player: {choose: all.filter(id => !["4_1", "7_2"].includes(id))}};
    const offer = (missing, round = 2) => duelOffer(view, {slot: 0, round,
        duel: {first: all.filter(id => !missing.includes(id)), ban: "7_2"}});
    assert.equal(offer(["4_1"]).certain, "4_1");
    assert.equal(offer(["4_1", "6_2"]).certain, "4_1");
    assert.equal(offer(["4_1", "7_2"]).certain, undefined);
    assert.equal(offer(["5_2"]).certain, undefined);
    assert.equal(offer(["4_1"], 1).certain, undefined);
    setup.rules.preventRepeatedRandomDiscard = false;
    assert.equal(offer(["4_1"]).certain, undefined);
});

function wizardOffer() {
    const setup = duelSetup();
    const room = {phase: 1, roundNumber: 1, currentPlayer: 1, king: 0, playerSlots: ["crown", "bot"],
        playerCharacter: [[0], []], playerGold: [2, 2], playerScore: [0, 0], playerHand: [4, 4],
        characterInGame: setup.characters, characterFace: [], districtDeckCount: 73, districtDiscardCount: 0,
        playerDistricts: [[], []], citySize: 7, ender: null, tax: 0};
    const player = {action: "choose", hand: ["castle", "manor", "church", "observatory"].map(support.district),
        character: [], choose: setup.characters.filter(id => !["1_2", "7_2"].includes(id))};
    return {setup, room, player, slot: 1};
}

test("a forced discard takes precedence over royal protection when assessing a Wizard bluff", () => {
    const view = wizardOffer(), {room, player, setup} = view;
    const pressure = () => {
        const duel = duelOffer(view);
        const ctx = context(api, {...view, duel, weights: defaultWeights});
        return [duel.certain, pairPressure(ctx, "3_2"), pairPressure(ctx, "2_2")];
    };
    setup.rules.predictableDiscard = true;
    assert.deepEqual(pressure(), ["7_2", 7.5, 0]);
    player.choose = setup.characters.filter(id => !["1_2", "4_1"].includes(id));
    setup.rules.preventRoyalDiscard = true;
    setup.rules.predictableDiscard = false;
    assert.deepEqual(pressure(), ["4_1", 7.5, 0]);
    room.roundNumber = 4;
    setup.rules.predictableDiscard = true;
    assert.equal(pressure()[0], "1_2");
    assert.equal(pressure()[1], -4);
});

test("the Witch can steal a duplicate even with an empty hand, but cannot spend the victim's resource", () => {
    const view = wizardOffer(), {room} = view;
    const pressure = () => pairPressure(context(api, {...view, duel: duelOffer(view), weights: defaultWeights}), "3_2");
    room.playerHand[0] = 0;
    room.playerDistricts[0] = [support.district("castle")];
    const duplicate = pressure();
    assert.ok(duplicate < 0);
    room.playerDistricts[0] = [support.district("harbor")];
    assert.equal(pressure(), duplicate);
    room.playerGold[0] = 1;
    assert.ok(pressure() > duplicate);
});

test("the same Wizard decoy becomes less useful after the opponent calls its partner", () => {
    const view = wizardOffer(), {room, player} = view;
    const draft = {round: 1, slot: 1, duel: {opponent: "crown", first: player.choose, opener: "2_2", ban: "3_2"}};
    room.roundNumber = 2;
    const seen = role => {
        room.roleHistory = {"1_2": {round: 1, actorSlot: 0, actions: [{type: "bewitch", roles: [role]}]}};
        const duel = duelOffer(view, draft);
        const ctx = context(api, {...view, duel, weights: defaultWeights});
        return [duel.wizardCalls, pairPressure(ctx, "3_2")];
    };
    assert.deepEqual(seen("5_2")[0], {});
    assert.deepEqual(seen("3_2")[0], {wizard: 1});
    const partner = seen("2_2");
    assert.deepEqual(partner[0], {other: 1});
    assert.ok(partner[1] > seen("3_2")[1]);
    room.playerSlots[0] = "replacement";
    assert.equal(seen("2_2")[0], undefined);
});

test("a repeated Witch threatens the exposed Blackmailer and a visible attack by the Diplomat", () => {
    const match = duel(1);
    match.act("take-character");
    const {room, player, setup} = match.view();
    const bot = adaptiveFactories[2](api);
    Object.assign(room, {roundNumber: 2, currentPlayer: 0, king: 1, playerGold: [0, 6], playerHand: [4, 3],
        playerCharacter: [[], [0]], playerScore: [4, 6], districtDeckCount: 71, districtDiscardCount: 1,
        playerDistricts: [["artisans_court"], ["papal_residence"]].map(city => city.map(support.district)),
        roleHistory: {"2_2": {round: 1, actorSlot: 0, stolen: true}}});
    player.hand = ["church", "judicial_chamber", "prison", "trading_post"].map(support.district);
    player.choose = setup.characters.filter(id => !["1_2", "3_2"].includes(id));
    const pick = n => bot.decide({slot: 0, room, player, setup, witchHistory: {picks: n, chances: n}}).ranking;
    const first = pick(1);
    assert.equal(first[0].role, "4_1");
    const risk = first.find(item => item.role === "2_2").priorWitch;
    assert.ok(risk.repeat && risk.visibleThreat);
    assert.ok(risk.risk >= risk.taken / 2);

    Object.assign(room, {roundNumber: 4, king: 0, playerGold: [0, 4], playerHand: [6, 3],
        playerCharacter: [[], []], playerScore: [10, 26], districtDeckCount: 61, districtDiscardCount: 2,
        roleHistory: {"3_2": {round: 3, actorSlot: 0, stolen: true}}});
    room.playerDistricts[0].push(support.district("library"));
    room.playerDistricts[1].push(...["palace", "seminary", "capitol", "monastery"].map(support.district));
    player.hand.push(...["haunted_quarter", "keep"].map(support.district));
    player.choose = setup.characters.filter(id => id !== "3_2");
    const fourth = pick(3);
    assert.equal(fourth[0].role, "1_2");
    assert.equal(fourth.find(item => item.role === "8_2").witchPass.visibleThreat, true);
});

test("the crown avoids exposing a funded Alchemist and can hide a Navigator behind the same missing pair", () => {
    const match = duel(1);
    match.act("take-character");
    const {room, player, setup} = match.view();
    Object.assign(room, {roundNumber: 3, currentPlayer: 0, king: 0, playerGold: [8, 1], playerHand: [4, 0],
        playerCharacter: [[], []], playerScore: [4, 13], districtDeckCount: 71, districtDiscardCount: 1,
        playerDistricts: [["artisans_court"], ["castle", "church", "market", "factory"]].map(city => city.map(support.district)),
        roleHistory: {"4_1": {round: 2, actorSlot: 0, stolen: true}}});
    player.hand = ["seminary", "palace", "harbor", "great_wall"].map(support.district);
    const view = {room, player, setup, slot: 0, witchHistory: {picks: 2, chances: 2}};
    const bot = adaptiveFactories[2](api);
    player.choose = setup.characters.filter(id => id !== "7_2");
    const original = bot.decide(view).ranking;
    assert.equal(original[0].role, "1_2");
    const exposed = original.find(t => t.role === "6_2").witchPass;
    assert.equal(exposed.pair.other, "7_2");
    assert.ok(exposed.risk > 0.75 && exposed.risk < exposed.taken);
    assert.ok(original[0].denial > 0);

    player.choose = setup.characters.filter(id => id !== "6_2");
    const reversed = bot.decide(view).ranking;
    const hidden = reversed.find(t => t.role === "7_2").witchPass;
    assert.equal(hidden.pair.other, "6_2");
    assert.equal(hidden.taken, exposed.taken);
    assert.ok(hidden.risk < 0.1);
    assert.ok(Math.abs(hidden.pair.chance + exposed.pair.chance - 1) < 1e-10);

    // The opponent took or banned the Witch and the Blackmailer
    room.playerCharacter = [[0], [0]];
    player.character = ["7_2"];
    player.choose = ["3_2", "4_1", "5_2", "8_2"];
    const second = bot.decide(view).ranking[0];
    assert.equal(second.role, "8_2");
    assert.equal(second.priorWitch.pair.other, "6_2");
    assert.equal(second.exchange.receive, "factory");
});

test("the Witch values a denied refund even with no cards for her own captured build", () => {
    const match = duel(1);
    match.act("take-character");
    const {room, player, setup} = match.view();
    Object.assign(room, {phase: 2, roundNumber: 3, currentPlayer: 1, currentCharacter: "1_2", king: 0,
        playerGold: [8, 3], playerHand: [4, 0], playerCharacter: [[0, 0], ["1_2", 0]],
        playerScore: [4, 13], districtDeckCount: 71, districtDiscardCount: 1, tookResource: true,
        playerDistricts: [["artisans_court"], ["castle", "church", "market", "factory"]].map(city => city.map(support.district))});
    Object.assign(player, {hand: [], action: "witch-action", character: ["1_2", "3_2"], choose: null});
    const offers = {first: ["1_2", "2_2", "3_2", "4_1", "5_2", "8_2"], second: ["3_2", "8_2"],
        ban: "2_2", gold: 1, cards: 0, points: 13, deck: 71, discard: 1};
    const aim = known => targets(context(api, {room, setup, player, slot: 1, unusedRole: "8_2", duel: offers,
        knownHands: {0: known}, weights: {...defaultWeights, ...adaptive[2].weights}}), {}, false);
    const [shot] = aim([]);
    assert.equal(shot.role, "6_2");
    assert.deepEqual(shot.turn.builds, []);
    assert.ok(shot.deniedGold > 4 && shot.deniedGold <= 6);
    assert.ok(Math.abs(shot.denial / shot.chance - (7.2 + shot.deniedGold)) < 1e-10);
    const refund = known => aim(known).find(t => t.role === "6_2").deniedGold;
    room.playerHand[0] = 1;
    assert.equal(refund(["palace"]), 5);
    room.playerDistricts[0].push(support.district("factory"));
    assert.equal(refund(["great_wall"]), 5);
    room.playerGold[0] = 2;
    assert.equal(refund(["palace"]), 0);
    room.buildingBan = true;
    assert.equal(refund(["market"]), 0);
});

test("only the opening pick and actual bans hand the Witch directly to the other duelist", () => {
    const match = duel(1);
    match.act("take-character");
    const view = match.view();
    for (const count of [7, 6, 5, 4, 3, 2]) {
        const {room, player, setup} = view;
        const crown = [7, 4, 3].includes(count);
        room.king = crown ? view.slot : 1 - view.slot;
        player.action = [5, 3].includes(count) ? "discard" : "choose";
        player.character = count >= 6 ? [] : count >= 4 ? ["8_2"] : ["8_2", "5_2"];
        if (count === 2) player.character = ["8_2"];
        player.choose = setup.characters.slice(0, count);
        const ranking = adaptiveFactories[2](api).decide(view).ranking;
        const witch = ranking.find(r => r.role === "1_2");
        assert.equal(witch.denial > 0, [7, 5, 3].includes(count));
        if (count === 2) assert.equal(ranking.find(r => r.role !== "1_2").witchPass, undefined);
    }
});

test("the Witch uses the previous discard to target the real King and the engine grants possession", () => {
    const factory = api => createBot(api, {...adaptive[2].weights, duelWitchValue: 2});
    let shot, captured = false;
    playMatch({players: 2, config: duelSetup(), seed: 1062727485, dealSeed: 346112547, crown: 1,
        factories: [factory, () => recordedCrown({1: {7: "6_2"}, 2: {7: "4_1", 4: "8_2", 3: "5_2"}})],
        onDecision(move, {slot, room}) {
            if (room.roundNumber !== 2 || slot !== 0 || move.event !== "bewitch-character") return;
            shot = move;
        },
        onState(room) {
            if (room.roundNumber === 2 && room.currentCharacter === "4_1" && room.witchedstate === 1 &&
                room.currentPlayer === 0 && room.king === 1) captured = true;
        }});
    assert.deepEqual(shot.args, ["4_1"]);
    assert.equal(shot.weights[0].chance, 1);
    assert.equal(shot.weights[0].alternative, "7_2");
    assert.ok(!shot.weights.some(t => t.role === "7_2"));
    assert.ok(captured);
});

test("the last chooser takes the crown over Abbot and the crown holder can defend it with a ban", () => {
    const match = duel(1);
    match.act("take-character");
    const view = match.view();
    const {room, player} = view;
    const bot = adaptiveFactories[2](api);
    room.king = 0;
    room.playerCharacter = [[0], []];
    player.hand = ["watchtower", "flea_market", "church", "church"].map(support.district);
    player.choose = ["2_2", "3_2", "4_1", "5_2", "6_2", "8_2"];
    // With a possible Witch, keep the Wizard and use the Blackmailer
    // as the decoy rather than exposing the same attack on both turns
    assert.equal(bot.decide(view).ranking[0].role, "3_2");
    player.action = "discard";
    player.character = ["3_2"];
    player.choose.splice(1, 1);
    const discard = bot.decide(view).ranking;
    assert.equal(discard[0].role, "2_2");
    assert.equal(discard.find(item => item.role === "4_1").firstChoice, undefined);
    room.playerCharacter = [[0, 0], [0]];
    Object.assign(player, {action: "choose", choose: ["4_1", "5_2"]});
    const king = bot.decide(view).ranking[0];
    assert.equal(king.role, "4_1");
    assert.equal(king.firstChoice.keep, false);
    room.ender = 0;
    assert.equal(bot.decide(view).ranking.find(item => item.role === "4_1").firstChoice, undefined);

    const holder = adaptiveFactories[2](api);
    Object.assign(room, {ender: null, king: 1, playerCharacter: [[0], [0, 0]]});
    Object.assign(player, {action: "discard", character: ["6_2", "5_2"], choose: ["3_2", "4_1", "7_2"],
        hand: ["watchtower", "library", "barracks", "papal_residence"].map(support.district)});
    const ban = holder.decide(view).ranking[0];
    assert.equal(ban.role, "4_1");
    assert.equal(ban.firstChoice.keep, true);
});

test("Witch preference counts a public reveal once and ignores a hidden discard and a changed opponent", () => {
    const match = duel(1);
    match.act("take-character");
    match.act("take-character");
    const {room, player, setup, slot} = match.view();
    const rival = room.king;
    let history;
    const client = createBotClient({userId: room.playerSlots[slot], send() {}}, {
        decide(view) {
            history = view.witchHistory;
            return {event: "take-character", args: [0], revision: view.room.stateRevision};
        }
    });
    client.receive("game-setup", setup);
    const publish = () => client.receive("state", {...room, stateRevision: ++room.stateRevision});
    function pick(round, offered) {
        Object.assign(room, {phase: 1, roundNumber: round, currentPlayer: slot, currentCharacter: "0",
            playerCharacter: {[rival]: [0], [slot]: []}});
        publish();
        client.receive("player-state", {...player, choose: offered});
        assert.ok(client.act());
    }
    function reveal(role) {
        Object.assign(room, {phase: 2, currentCharacter: role, currentPlayer: rival,
            playerCharacter: {[rival]: [role, 0], [slot]: [0, 0]}});
        publish();
        publish();
    }
    const missing = ["2_2", "3_2", "4_1", "5_2", "6_2", "8_2"];
    pick(1, missing);
    reveal("1_2");
    pick(2, missing);
    assert.deepEqual(history, {picks: 1, chances: 1});
    reveal("7_2");
    pick(3, player.choose);
    assert.deepEqual(history, {picks: 1, chances: 1});
    reveal("2_2");
    pick(4, missing);
    assert.deepEqual(history, {picks: 1, chances: 2});
    room.playerSlots[rival] = "replacement";
    pick(5, missing);
    assert.equal(history, undefined);
});

function kingThenAbbot() {
    const match = duel(2);
    const {room, state, draft, act} = match;
    const picks = draft();
    assert.deepEqual(state.players[1].character, ["6_2", "5_2"]);
    assert.deepEqual(picks[3].ranking[0].builds, ["manor"]);
    assert.equal(picks[5].ranking[0].role, "4_1");
    assert.equal(room.king, 0);
    act("take-resources");
    act("build");
    act("take-income");
    act("end-turn");
    assert.equal(room.currentCharacter, "5_2");
    return match;
}

test("consecutive Abbot and Alchemist turns keep the more expensive payment for the actual refund", () => {
    const {room, act} = kingThenAbbot();
    assert.deepEqual(act("take-resources").args, ["coins"]);
    const build = act("build");
    assert.deepEqual(build.builds, ["manor"]);
    assert.deepEqual(build.followUp, {role: "6_2", build: "palace", refund: 5, gold: 5, saved: 2});
    assert.equal(act("mixed-income").args[0], 0);
    act("end-turn");
    assert.equal(room.playerGold[1], 3);
    assert.equal(room.currentCharacter, "6_2");
    assert.deepEqual(act("take-resources").args, ["coins"]);
    assert.deepEqual(act("build").builds, ["palace"]);
    assert.equal(room.playerGold[1], 0);
    act("end-turn");
    assert.equal(room.playerGold[1], 5);
    assert.equal(room.playerScore[1], 16);
    assert.equal(room.playerHand[1], 0);
});

test("a threatened or unavailable Alchemist cannot guarantee the second construction", () => {
    const {act, view} = kingThenAbbot();
    act("take-resources");
    act("build");
    const position = view();
    for (const change of [{assassined: "6_2"}, {witched: "6_2"}, {robbed: "6_2"},
        {blackmailed: ["6_2", "8_2"]}, {magistrated: ["3_2", "4_1", "6_2"]}]) {
        const move = adaptiveFactories[2](api).decide({...position, room: {...position.room, ...change}});
        assert.equal(move.followUp, undefined);
        assert.deepEqual(move.builds, ["palace"]);
    }
});

test("Witch accounts for both opposing roles when buying time for her own Vizier", () => {
    const setup = duelSetup();
    setup.characters[3] = "4_4";
    setup.characters[6] = "7_3";
    const first = setup.characters.filter(id => id !== "3_2");
    const second = ["4_4", "5_2", "6_2", "7_3"];
    const room = {roundNumber: 5, phase: 2, king: 0, currentPlayer: 0, currentCharacter: "1_2",
        characterInGame: setup.characters, characterFace: [], playerCharacter: [["1_2", 0], [0, 0]],
        playerGold: [4, 1], playerScore: [15, 25], playerHand: [2, 1], districtDeckCount: 48, districtDiscardCount: 21,
        citySize: 7, ender: null, tookResource: true, buildDistricts: -1, blackmailed: [], tax: 0,
        playerDistricts: [["sloboda", "harbor", "fortress"],
            ["dragon_gate", "barracks", "stone_bridge", "watchtower", "seminary", "monastery"]]
            .map(city => city.map(support.district))};
    const player = {hand: ["harbor", "basilica"].map(support.district), character: ["1_2", "4_4"],
        action: "witch-action", choose: null};
    const ctx = context(api, {room, player, slot: 0, setup, weights: {...defaultWeights, ...adaptive[2].weights},
        duel: {first, second, ban: "6_2", gold: 2, cards: 2, points: 15, deck: 48, discard: 21},
        knownDiscard: ["framework", "cathedral", "architects_workshop", "castle", "watchtower",
            "flea_market", "town_hall", "monument", "catacombs"]});
    ctx.weights = phaseWeights("late_tempo", ctx, ctx.weights);
    const [shot, ...others] = targets(ctx, {}, false);
    assert.equal(shot.role, "2_2");
    assert.equal(shot.alternative, "8_2");
    assert.ok(shot.chance > 0 && shot.chance < 1);
    assert.ok(Math.abs(shot.beforeReply - shot.chance) < 1e-10);
    assert.ok(others.every(t => t.beforeReply === 0));
    assert.ok(others.some(t => t.chance > shot.chance));
});

test("the next duel draft remembers public spells, but resets on a changed opponent", () => {
    const setup = duelSetup();
    const room = {roundNumber: 3, playerGold: [4, 2], playerHand: [2, 2], playerScore: [5, 9],
        playerCharacter: [[], [0]], playerSlots: ["self", "neighbor"], characterInGame: setup.characters,
        roleHistory: {"1_2": {actorSlot: 1, round: 2, actions: [{type: "bewitch", roles: ["2_2"], missed: true}]}}};
    const view = {room, player: {choose: setup.characters.slice(2)}, slot: 0, setup};
    const draft = {round: 2, slot: 0, duel: {opponent: "neighbor", first: setup.characters.slice(1)}};
    const observed = duelOffer(view, draft);
    assert.deepEqual(observed.spells, {"2_2": 1});
    assert.equal(draft.duel.spells, undefined);
    room.playerSlots[1] = "replacement";
    assert.equal(duelOffer(view, draft).spells, undefined);
    room.playerSlots[1] = "neighbor";
    room.roundNumber++;
    assert.equal(duelOffer(view, draft).spells, undefined);
});

test("duel remembers which of two missing roles was actually revealed, even after a missed spell", () => {
    const setup = duelSetup();
    const first = setup.characters.slice(0, 7);
    const room = {roundNumber: 2, playerGold: [1, 2], playerHand: [2, 2], playerScore: [5, 9],
        playerCharacter: [[], [0]], playerSlots: ["self", "neighbor"], characterInGame: setup.characters,
        roleHistory: {"1_2": {actorSlot: 0, round: 1, actions: [{type: "bewitch", roles: ["6_2"], missed: true}]},
            "3_2": {round: 1, actorSlot: 1}}};
    const view = {room, player: {choose: setup.characters.slice(2)}, slot: 0, setup};
    const draft = {round: 1, slot: 0, duel: {opponent: "neighbor", first, opener: "1_2",
        second: first.filter(r => !["1_2", "3_2", "6_2"].includes(r))}};
    assert.equal(duelOffer(view, draft).pairs["3_2,6_2"], "3_2");
    delete room.roleHistory["3_2"];
    assert.deepEqual(duelOffer(view, draft).pairs, {});
    // Even without a spell, the crown observed both the outgoing
    // offer and the reveal. A later Witch can use that evidence
    room.roleHistory = {"6_2": {round: 1, actorSlot: 1}};
    draft.duel.opener = "2_2";
    draft.duel.second = first.filter(r => !["2_2", "3_2", "6_2"].includes(r));
    assert.equal(duelOffer(view, draft).pairs["3_2,6_2"], "6_2");
    room.roleHistory["6_2"].round = 0;
    assert.deepEqual(duelOffer(view, draft).pairs, {});
});

test("the crown learns the last pair from its own ban and public reveals only", () => {
    const {setup, room, player} = wizardOffer();
    const first = setup.characters.filter(id => id !== "7_2");
    const prior = {opponent: "bot", opener: "1_2", first, second: ["2_2", "4_1", "6_2", "8_2"],
        ban: "8_2", rivalGold: 4, rivalCards: 2};
    const draft = {round: 1, slot: 0, duel: prior};
    room.roundNumber = 2;
    room.roleHistory = {"2_2": {round: 1, actorSlot: 0}, "6_2": {round: 1, actorSlot: 1}};
    const view = {room, player: {...player, choose: first}, slot: 0, setup};
    assert.deepEqual(duelOffer(view, draft).lastPairs, {"4_1,6_2": {taken: "6_2", gold: 4, cards: 2}});
    room.roleHistory["6_2"].round = 0;
    assert.deepEqual(duelOffer(view, draft).lastPairs, {});
});

test("the crown separates spells it revealed to the rival from spells the rival cast", () => {
    const {room, player, setup} = wizardOffer();
    const first = setup.characters.filter(id => id !== "7_2");
    const prior = {opponent: "bot", opener: "1_2", first, second: ["4_1", "5_2", "6_2", "8_2"]};
    const draft = {round: 1, slot: 0, duel: prior};
    room.roundNumber = 2;
    room.roleHistory = {"1_2": {round: 1, actorSlot: 0, actions: [{type: "bewitch", roles: ["3_2"], missed: true}]}};
    const view = {room, player: {...player, choose: first}, slot: 0, setup};
    const seen = duelOffer(view, draft);
    assert.deepEqual(seen.ownSpells, {"3_2": 1});
    assert.deepEqual(seen.ownWizardCalls, {wizard: 1});
    assert.deepEqual(seen.spells, {});
    assert.deepEqual(seen.wizardCalls, {});
    assert.equal(prior.ownSpells, undefined);
    const second = duelOffer(view, {...draft, duel: {...prior, first: first.slice(0, 6), second: ["4_1", "6_2"]}});
    assert.deepEqual(second.ownSpells, {"3_2": 1});
    assert.deepEqual(second.ownWizardCalls, {});
    room.roleHistory["1_2"].actions[0].roles = ["8_2"];
    assert.deepEqual(duelOffer(view, draft).ownWizardCalls, {});
    room.playerSlots[1] = "new";
    assert.equal(duelOffer(view, draft).ownWizardCalls, undefined);
});

test("the Witch anticipates a rival adapting to her previous attack on the missing pair", () => {
    const setup = duelSetup();
    setup.characters[3] = "4_4";
    setup.characters[6] = "7_3";
    const room = {roundNumber: 3, phase: 2, turnId: 9, king: 0, currentPlayer: 0, currentCharacter: "1_2",
        characterInGame: setup.characters, characterFace: [], playerCharacter: [["1_2", 0], [0, 0]],
        playerGold: [4, 2], playerScore: [4, 4], playerHand: [4, 4], districtDeckCount: 69, districtDiscardCount: 2,
        citySize: 7, ender: null, tookResource: true, buildDistricts: -1, blackmailed: [], tax: 0,
        playerDistricts: [[support.district("castle")], [support.district("harbor")]]};
    const player = {hand: ["school_of_magic", "manor", "monastery", "market"].map(support.district),
        character: ["1_2", "6_2"], action: "witch-action"};
    function aim(named, key) {
        const duel = {first: setup.characters.filter(id => id !== "7_3"), second: ["4_4", "5_2", "6_2", "8_2"],
            ban: "8_2", gold: 2, cards: 4, points: 4, deck: 69, discard: 2,
            ownSpells: {[named]: 1}, ownWizardCalls: {[key]: 1}};
        const ctx = context(api, {room, player, slot: 0, setup, duel, weights: {...defaultWeights, ...adaptive[2].weights}});
        ctx.weights = phaseWeights("late_tempo", ctx, ctx.weights);
        const shots = targets(ctx, {}, false);
        assert.equal(shots.length, 4);
        for (const t of shots) {
            const alternative = shots.find(other => other.role === t.alternative);
            assert.ok(Math.abs(t.chance + alternative.chance - 1) < 1e-9);
            assert.ok(t.beforeReply >= 0 && t.beforeReply <= t.chance);
            assert.ok(t.chance <= 0.82 + 1e-9);
        }
        return shots[0].role;
    }
    assert.equal(aim("3_2", "wizard"), "2_2");
    assert.equal(aim("2_2", "other"), "3_2");
});

test("the Vizier becomes attractive again when the rival can no longer fund an Alchemist", () => {
    const setup = duelSetup();
    setup.characters[3] = "4_4";
    setup.characters[6] = "7_3";
    const room = {roundNumber: 5, phase: 2, king: 0, currentPlayer: 0, currentCharacter: "1_2",
        characterInGame: setup.characters, characterFace: [], playerCharacter: [["1_2", 0], [0, 0]],
        playerGold: [1, 0], playerScore: [23, 26], playerHand: [1, 2], districtDeckCount: 54, districtDiscardCount: 12,
        citySize: 7, ender: null, tookResource: false, buildDistricts: -1, blackmailed: [], tax: 0,
        playerDistricts: [["palace", "stone_bridge", "artisans_court", "barracks", "poor_house", "flea_market"],
            ["prison", "seminary", "market", "capitol", "school_of_magic", "castle"]].map(city => city.map(support.district))};
    const player = {hand: [support.district("watchtower")], character: ["1_2", "2_2"], action: "witch-action"};
    const duel = {first: setup.characters.filter(id => id !== "7_3"), second: ["2_2", "4_4", "6_2", "8_2"],
        ban: "8_2", gold: 1, cards: 1, points: 23, deck: 54, discard: 12};
    const ctx = context(api, {room, player, slot: 0, setup, duel, weights: {...defaultWeights, ...adaptive[2].weights}});
    ctx.weights = phaseWeights("late_tempo", ctx, ctx.weights);
    const without = targets(ctx, {}, false)[0];
    duel.lastPairs = {"4_4,6_2": {taken: "6_2", gold: 4, cards: 4}};
    const funded = targets(ctx, {}, false)[0];
    assert.equal(funded.role, "4_4");
    assert.equal(funded.chance, without.chance);
    duel.lastPairs["4_4,6_2"].gold = 0;
    assert.ok(targets(ctx, {}, false).find(t => t.role === "4_4").chance < funded.chance);
});

test("a neutral Diplomat exchange can reopen Capitol, but only with a playable next color", () => {
    const setup = duelSetup();
    setup.characters[3] = "4_4";
    setup.characters[6] = "7_3";
    const room = {roundNumber: 4, turnId: 16, phase: 2, king: 1, currentPlayer: 1, currentCharacter: "8_2",
        characterInGame: setup.characters, characterFace: [], playerCharacter: [["3_2", "4_4"], ["1_2", "8_2"]],
        playerGold: [1, 0], playerScore: [23, 26], playerHand: [1, 2], districtDeckCount: 54, districtDiscardCount: 12,
        citySize: 7, ender: null, tookResource: true, buildDistricts: 0, incomeAction: false, witched: "3_2", tax: 0,
        playerDistricts: [["palace", "stone_bridge", "seminary", "barracks", "poor_house", "flea_market"],
            ["prison", "artisans_court", "market", "capitol", "school_of_magic", "castle"]].map(city => city.map(support.district))};
    // These hands are contrasting possibilities. The historical hand was private
    const trade = type => {
        const player = {hand: [type, "prison"].map(support.district), character: ["1_2", "8_2"], action: "diplomat-action"};
        const ctx = context(api, {room, player, setup, slot: 1, startCitySize: 5, weights: {...defaultWeights, ...adaptive[2].weights}});
        ctx.weights = phaseWeights("late_tempo", ctx, ctx.weights);
        return diplomatOptions(ctx);
    };
    const option = trade("quarry");
    assert.equal(option.give, "artisans_court");
    assert.equal(option.receive, "seminary");
    assert.equal(option.points, 0);
    assert.deepEqual(option.bonuses, {capitol: -3, all_colors: 3});
    assert.ok(option.links > 0);
    assert.equal(trade("church").receive, "poor_house");
    assert.equal(trade("great_wall").receive, "poor_house");
    room.nextRoundBuildingBan = true;
    assert.equal(trade("quarry").links, 0);
});

test("the second pick can fund a Wizard theft after the stolen card loses its extra build", () => {
    const setup = duelSetup();
    setup.characters[3] = "4_4";
    setup.characters[6] = "7_3";
    const playerDistricts = [
        ["castle", "monastery", "museum", "market", "docks", "prison"],
        ["dragon_gate", "fortress", "manor", "cathedral", "market", "prison"]
    ].map(city => city.map(support.district));
    const room = {phase: 1, roundNumber: 6, currentPlayer: 1, currentCharacter: "0", king: 0,
        characterInGame: setup.characters, characterFace: [], playerCharacter: [[0, 0], [0]],
        playerDistricts, playerHand: [1, 1], playerGold: [8, 0], playerScore: [23, 29],
        districtDeckCount: 43, districtDiscardCount: 22, citySize: 7, ender: null, tax: 0};
    const player = {action: "choose", character: ["3_2"], choose: ["6_2", "8_2"], hand: [support.district("manor")]};
    const pick = known => adaptiveFactories[2](api).decide({setup, slot: 1, room, player, knownHands: {0: known}}).ranking;
    const [diplomat, alchemist] = pick([]);
    assert.equal(diplomat.role, "8_2");
    assert.equal(diplomat.savedFinish.budget, 6);
    assert.equal(alchemist.savedFinish.budget, 4);
    assert.ok(diplomat.savedFinish.chance < 1 && diplomat.savedFinish.chance > alchemist.savedFinish.chance);
    const known = pick(["well_of_wishes"]);
    assert.equal(known[0].savedFinish.chance, 1);
    assert.equal(known[1].savedFinish.chance, 0);
    // The stolen Manor cannot be built as a duplicate by the Diplomat
    assert.ok(pick(["manor"]).every(t => !t.savedFinish.chance));
});

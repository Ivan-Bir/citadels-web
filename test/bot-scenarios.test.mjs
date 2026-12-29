import test from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import api from "../public/setup.js";
import {districtCard} from "../bot/draw.mjs";
import {adaptiveFactories} from "../bot/strategies.mjs";
import {createBot, defaultWeights} from "../bot/index.mjs";
import {context} from "../bot/position.mjs";
import {rivalCanAct} from "../bot/characters.mjs";
import {draftTree, conditionDraft} from "../bot/scenarios.mjs";
import {targets} from "../bot/roles.mjs";
import {finishingReply, replyHands} from "../bot/replies.mjs";
import {botPreset} from "../bot/tools/bot-preset.mjs";

const card = type => districtCard(api, type);
const cards = line => line.split(" ").map(card);
const make = () => adaptiveFactories[2](api);

// Public board at the eighth draft. No other seat's private cards or choices
function eighth(slot) {
    const setup = botPreset(["--setup", fileURLToPath(new URL("../bot/setup-second-line.json", import.meta.url))]);
    setup.districts.unique.masons_guild = 1;
    const playerDistricts = [
        "observatory market monastery fortress castle",
        "factory docks poor_house library barracks",
        "palace manor manor basilica prison",
        "prison church judicial_chamber docks flea_market",
        "seminary stone_bridge castle keep great_wall"
    ].map(cards);
    playerDistricts[1][2].poorHouseGold = 0;
    playerDistricts[3][2].judicialUsed = true;
    const offers = ["1_2", "2_2", "4_2", "6_2", "8_2", "9_2"];
    return {setup, slot, knownHands: {}, knownDiscard: slot ? ["harbor"] : ["watchtower", "watchtower"],
        player: {hand: cards(slot ? "trading_post gold_mine" : "market town_hall"),
            character: [], action: "choose", choose: offers.slice(slot)},
        room: {phase: 1, roundNumber: 8, turnId: 35, stateRevision: 215 + slot, currentPlayer: slot,
            currentCharacter: "0", king: 0, characterFace: ["3_2", "7_2"], characterInGame: setup.characters,
            playerCharacter: playerDistricts.map((_, i) => i < slot ? [0] : []),
            playerDistricts, playerGold: [2, 8, 3, 0, 0], playerHand: [2, 4, 2, 4, 3], playerScore: [21, 21, 20, 12, 22],
            districtDeckCount: 36, districtDiscardCount: 6, citySize: 7, buildingBan: true, nextRoundBuildingBan: false,
            ender: null, tax: 0, blackmailed: [], magistrated: [], witched: null, assassined: null,
            tookResource: false, buildDistricts: 0, incomeAction: false}};
}

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + " ≠ " + b);
const position = view => ({...context(api, view), weights: defaultWeights});

test("a missing card in a six-role offer stays possible until the crown's first pick is known", () => {
    const roles = ["1_1", "2_3", "3_4", "4_1", "5_1", "6_2", "7_1", "8_2"];
    const ctx = {slot: 0, players: 2, rivals: [{slot: 4}], player: {character: ["1_1", "6_2"]},
        room: {phase: 2, characterInGame: roles, characterFace: [], currentCharacter: "1_1",
            playerCharacter: {0: ["1_1", 0], 4: [0, 0]}},
        duel: {first: roles.filter(r => r !== "4_1" && r !== "8_2"), second: ["5_1", "6_2"], ban: "3_4"}, unusedRole: "5_1",
        seatOdds: () => 0};
    assert.equal(rivalCanAct(ctx, "8_2"), true);
    assert.equal(rivalCanAct(ctx, "3_4"), false);
    assert.equal(rivalCanAct(ctx, "5_1"), false);
    assert.equal(rivalCanAct(ctx, "6_2"), false);
    ctx.duel.certain = "4_1";
    assert.equal(rivalCanAct(ctx, "8_2"), false);
    delete ctx.duel.certain;
    ctx.room.playerCharacter[4] = ["4_1", 0];
    ctx.room.currentCharacter = "6_2";
    ctx.room.playerCharacter[0][1] = "6_2";
    assert.equal(rivalCanAct(ctx, "8_2"), false);
    assert.equal(rivalCanAct(ctx, "7_1"), true);
    ctx.room.assassined = "7_1";
    assert.equal(rivalCanAct(ctx, "7_1"), false);
});

test("an opposing Witch can act through our own second role but cannot revive a discarded one", () => {
    const roles = ["1_2", "2_3", "3_4", "4_4", "5_1", "6_2", "7_1", "8_2"];
    const ctx = {slot: 0, players: 2, rivals: [{slot: 1}], player: {character: ["2_3", "8_2"]},
        room: {phase: 2, characterInGame: roles, characterFace: [], currentCharacter: "2_3",
            playerCharacter: [["2_3", 0], ["1_2", 0]]}, duel: {first: roles.filter(id => id !== "7_1")}};
    assert.equal(rivalCanAct(ctx, "8_2"), false);
    ctx.room.witched = "8_2";
    assert.equal(rivalCanAct(ctx, "8_2"), true);
    ctx.room.witched = "7_1";
    assert.equal(rivalCanAct(ctx, "7_1"), false);
});

test("a five-seat crown can exclude the face-down discard along with both open cards", () => {
    const ctx = position(eighth(0));
    assert.equal(rivalCanAct(ctx, "8_2"), true);
    assert.equal(rivalCanAct(ctx, "5_2"), false);
    assert.equal(rivalCanAct(ctx, "7_2"), false);
});

test("the middle chooser rules out a missing Diplomat only after the earlier pick is revealed", () => {
    const view = eighth(1);
    const {room, player} = view;
    player.choose = ["2_2", "4_2", "5_2", "6_2", "9_2"];
    let ctx;
    const bot = createBot(api, {}, (position, weights) => {
        ctx = position;
        return weights;
    });
    bot.decide(view);
    Object.assign(room, {phase: 2, currentCharacter: "4_2", playerCharacter: [[0], ["4_2"], [0], [0], [0]]});
    Object.assign(player, {character: ["4_2"], action: null, choose: null});
    bot.decide(view);
    assert.equal(rivalCanAct(ctx, "8_2"), true);
    assert.equal(rivalCanAct(ctx, "8_2", ctx.rivals.find(p => p.slot === 2)), false);
    room.playerCharacter[0] = ["1_2"];
    bot.decide(view);
    assert.equal(rivalCanAct(ctx, "8_2"), false);
    assert.equal(rivalCanAct(ctx, "6_2"), true);
    room.roundNumber++;
    bot.decide(view);
    assert.equal(rivalCanAct(ctx, "8_2"), true);
});

test("the opening Spy plan and the next player's forecast survive gaps in the seat numbers", () => {
    function opening(ids) {
        const setup = api.getDefaultSetup(4);
        setup.characters = ["1_3", "2_3", "3_1", "4_1", "5_2", "6_1", "7_3", "8_1"];
        const field = value => Object.fromEntries(ids.map(id => [id, structuredClone(value)]));
        const slot = ids.at(-1);
        const room = {phase: 1, roundNumber: 1, turnId: 0, stateRevision: 1, currentPlayer: slot, king: slot,
            currentCharacter: "0", characterFace: ["6_1", "1_3"], characterInGame: setup.characters,
            playerCharacter: field([]), playerDistricts: field([]), playerGold: field(2), playerHand: field(4),
            playerScore: field(0), districtDeckCount: 69, districtDiscardCount: 0, citySize: 7, ender: null, tax: 0};
        const player = {action: "choose", hand: cards("watchtower watchtower poor_house castle"),
            character: [], choose: ["2_3", "3_1", "4_1", "5_2", "8_1"]};
        const {ranking} = make().decide({room, player, slot, setup});
        assert.equal(ranking[0].role, "2_3");
        assert.ok(ranking.every(r => Number.isFinite(r.draftScore)));
        return ranking.map(r => [r.role, r.draftScore, r.scenario.holders["4_1"]?.[ids[0]]]);
    }
    const dense = opening([0, 1, 2, 3]);
    const sparse = opening([0, 2, 5, 7]);
    assert.deepEqual(sparse, dense);
});

test("two earlier picks compete with one discard, and the remaining offer is private to green", () => {
    const view = eighth(2);
    const ctx = position(view);
    const tree = draftTree(ctx).get("4_2");
    const {holders, paths, witch} = tree.result;
    // 3 possible discards, 2 ways to assign earlier seats, 3 × 2 later picks
    assert.equal(paths, 36);
    const missing = ["1_2", "2_2", "5_2"];
    for (const {picks, hidden, blackmail} of tree.nodes) {
        assert.equal(new Set([...picks, hidden]).size, 6);
        assert.deepEqual([...picks.slice(0, 2), hidden].sort(), missing);
        assert.equal(picks[2], "4_2");
        if (blackmail) assert.ok(blackmail.tokens.every(t => t.role[0] > "2"));
    }
    for (const slot of ctx.pickOrder)
        close(Object.values(holders).reduce((s, owners) => s + (owners[slot] ?? 0), 0), 1);
    for (const owners of Object.values(holders))
        assert.ok(Object.values(owners).reduce((a, b) => a + b, 0) < 1 + 1e-10);
    close(witch.taken, holders["1_2"][0] + holders["1_2"][1]);
    assert.equal(holders["1_2"][3], undefined);
    assert.equal(holders["2_2"][4], undefined);

    // The crown knew the discard, and names an absent rank five
    Object.assign(view.room, {phase: 2, currentCharacter: "1_2", witched: "5_2",
        playerCharacter: [["1_2"], [0], [0], [0], [0]]});
    const posterior = conditionDraft(tree, position(view));
    close(posterior.holders["5_2"][1], 1);
    assert.equal(posterior.holders["2_2"], undefined);
    assert.equal(posterior.paths, 6);
    assert.equal(tree.result.paths, 36);
});

test("a threatened exchange, three noble incomes and a rival's purse change the draft independently", () => {
    const view = eighth(2);
    const rank = () => make().decide(view).ranking;
    const [emperor, diplomat] = rank();
    assert.equal(emperor.role, "4_2");
    assert.equal(emperor.resources, 3);
    assert.equal(diplomat.role, "8_2");
    assert.ok(diplomat.exchange.points > 0);
    assert.ok(diplomat.priorWitch.risk > emperor.priorWitch.risk);
    view.room.playerGold[1] = 1;
    const blackmailer = option => option.scenario.holders["2_2"][1];
    assert.ok(blackmailer(rank().find(r => r.role === "4_2")) < blackmailer(emperor));
    view.room.playerGold[1] = 8;
    view.room.buildingBan = false;
    assert.ok(rank().find(r => r.role === "6_2").ability > 0);
    view.room.buildingBan = true;
    view.room.characterFace[0] = "1_2";
    assert.equal(rank()[0].role, "8_2");
    view.room.characterFace[0] = "3_2";
    view.room.playerDistricts[2] = cards("church monastery cathedral basilica prison");
    assert.equal(rank()[0].role, "8_2");
});

test("in a full room even the crown must price a Witch returning to the last seat", () => {
    const view = eighth(0);
    const {room, player} = view;
    room.characterFace = [];
    for (let i = 5; i < 8; i++) {
        room.playerCharacter.push([]);
        room.playerDistricts.push([]);
        room.playerScore.push(0);
        room.playerHand.push(3);
        room.playerGold.push(2);
    }
    player.choose = room.characterInGame.slice(1);
    const option = make().decide(view).ranking.find(o => o.role === "8_2");
    assert.deepEqual(option.priorWitch.holders.map(p => p.slot), [7]);
    assert.ok(option.priorWitch.risk > 0);
    close(option.priorWitch.risk, option.threats.find(t => t.attacker === "1_2").chance);
});

test("a known Market cannot pay for a Patriarch or Collector build through the cache", () => {
    const view = eighth(0);
    view.room.buildingBan = false;
    view.room.characterFace = ["1_2", "3_2"];
    view.setup.characters[4] = "5_4";
    view.setup.characters[6] = "7_4";
    view.room.characterInGame = view.setup.characters;
    view.player.choose = ["2_2", "4_2", "5_4", "6_2", "7_4", "9_2"];
    view.room.districtDeckCount = view.room.districtDiscardCount = 0;
    view.room.playerHand[1] = 1;
    view.knownHands[1] = ["market"];
    const {outlook} = draftTree(position(view)).get("4_2");
    assert.ok(outlook[1]["2_2"].build > 0);
    assert.equal(outlook[1]["5_4"].build, 0);
    assert.equal(outlook[1]["7_4"].build, 0);
});

test("a two-build reply pays the first tax and respects actual city size", () => {
    const view = eighth(2);
    view.room.buildingBan = false;
    view.room.districtDeckCount = view.room.districtDiscardCount = 0;
    view.room.characterInGame[8] = "9_3";
    view.knownHands[0] = ["prison", "church"];
    const ctx = position(view);
    const p = ctx.rivals.find(p => p.slot === 0);
    const samples = replyHands(ctx, p);
    close(finishingReply(ctx, p, "7_1", samples, 2).finish, 0);
    close(finishingReply(ctx, p, "7_1", samples, 3).finish, 1);
    view.knownHands[0] = ["catacombs", "church"];
    const changed = position(view);
    const other = changed.rivals.find(q => q.slot === 0);
    close(finishingReply(changed, other, "7_1", replyHands(changed, other), 8).finish, 0);
});

function lastSpace() {
    const view = eighth(2);
    view.room.buildingBan = false;
    view.room.playerDistricts[0] = cards("market monastery prison church watchtower barracks");
    view.room.playerHand[0] = 1;
    view.room.playerGold[0] = 2;
    view.setup.rules.bonuses.allColors = 0;
    const ctx = position(view);
    return {ctx, p: ctx.rivals.find(r => r.slot === 0)};
}

test("a rival takes gold with a Castle but looks for a cheaper card with a Palace", () => {
    const {ctx, p} = lastSpace();
    const samples = ["castle", "castle", "castle", "palace"].map(id => ({hand: cards(id), draw: cards("tavern")}));
    const reply = finishingReply(ctx, p, "2_2", samples, 2);
    close(reply.finish, 1);
    close(reply.gain, 7.25);
});

test("one hand means one resource decision before the face-down draw", () => {
    const {ctx, p} = lastSpace();
    ctx.setup.rules.bonuses.allColors = 3;
    p.city = cards("monastery prison church watchtower manor observatory");
    const samples = ["docks", "palace"].map(id => ({hand: cards("castle"), draw: cards(id)}));
    // Cash guarantees 8. Drawing earns either 10 or 0, with no hindsight switch
    close(finishingReply(ctx, p, "2_2", samples, 3).gain, 8);
    close(finishingReply(ctx, p, "2_2", samples.slice(0, 1), 3).gain, 10);
});

test("a Scholar can redraw a rejected card after exhausting the deck", () => {
    const {ctx, p} = lastSpace();
    p.city = cards("market monastery prison watchtower barracks");
    p.left = 2;
    p.cards = 0;
    ctx.room.districtDeckCount = 2;
    ctx.room.districtDiscardCount = 0;
    ctx.unseen = {total: 2, counts: {tavern: 1, temple: 1}};
    close(finishingReply(ctx, p, "7_3", replyHands(ctx, p), 2).finish, 1);
});

test("a Scholar who already reshuffled has an ordinary Library draw before recycling new rejects", () => {
    const {ctx, p} = lastSpace();
    p.city = cards("market monastery prison barracks library");
    p.left = 2;
    p.cards = 0;
    ctx.room.districtDeckCount = 2;
    ctx.room.districtDiscardCount = 9;
    const draw = cards("palace palace castle castle castle fortress fortress watchtower temple");
    const reply = () => finishingReply(ctx, p, "7_3", [{hand: [], draw}], 2);
    close(reply().finish, 1);
    ctx.room.districtDeckCount = 11;
    ctx.room.districtDiscardCount = 0;
    close(reply().finish, 1);
});

test("a Treasury can score the resource even without a build", () => {
    const {ctx, p} = lastSpace();
    p.city[0] = card("imperial_treasury");
    p.treasury = 1;
    p.cards = 0;
    const reply = finishingReply(ctx, p, "2_2", [{hand: [], draw: []}], 2);
    close(reply.finish, 0);
    close(reply.gain, 2);
});

test("the Scholar cannot arrange the order of rejected cards in the discard", () => {
    const {ctx, p} = lastSpace();
    p.city = cards("market monastery prison barracks church");
    p.left = 2;
    p.cards = 0;
    ctx.room.districtDeckCount = 7;
    ctx.room.districtDiscardCount = 0;
    const row = cards("watchtower temple palace palace palace palace palace");
    for (const draw of [row, row.toReversed()]) {
        const reply = finishingReply(ctx, p, "7_3", [{hand: [], draw}], 2);
        close(reply.finish, 1 / 3);
    }
    ctx.room.districtDiscardCount = 2;
    const draw = row.concat(cards("palace palace"));
    close(finishingReply(ctx, p, "7_3", [{hand: [], draw}], 2).finish, 1 / 4);
});

test("a three-seat Witch considers the Marshal's capture even before the second pick", () => {
    const setup = api.getDefaultSetup(3);
    setup.characters = ["1_2", "2_4", "3_2", "4_4", "5_2", "6_1", "7_3", "8_3", "9_4"];
    const room = {phase: 1, roundNumber: 4, turnId: 18, stateRevision: 98, currentPlayer: 1,
        currentCharacter: "0", king: 1, characterFace: [], characterInGame: setup.characters, citySize: 8,
        playerCharacter: [[], [], []], playerGold: [4, 5, 0], playerScore: [14, 16, 14], playerHand: [3, 2, 2],
        playerDistricts: ["trading_post church manor market cathedral", "harbor temple factory laboratory",
            "docks prison den_of_thieves manor"].map(cards), districtDeckCount: 50, districtDiscardCount: 7};
    const player = {action: "choose", character: [], hand: cards("harbor fortress"),
        choose: setup.characters.filter(id => id !== "5_2")};
    const move = make().decide({room, player, setup, slot: 1});
    const witch = move.ranking.find(o => o.role === "1_2");
    assert.equal(witch.possession.role, "8_3");
    assert.equal(move.ranking[0].role, "1_2");
    assert.ok(witch.possession.chance > 0 && witch.possession.chance <= 1);
});

test("a recent possession raises risk only when the missing Witch could have been picked", () => {
    const setup = api.getDefaultSetup(3);
    setup.characters = ["1_2", "2_4", "3_2", "4_4", "5_2", "6_1", "7_3", "8_3", "9_4"];
    const room = {phase: 1, roundNumber: 5, turnId: 25, stateRevision: 137, currentPlayer: 2, king: 1,
        currentCharacter: "0", characterFace: [], characterInGame: setup.characters, citySize: 8,
        playerCharacter: [[], [0], []], playerGold: [3, 1, 0], playerScore: [21, 26, 24], playerHand: [0, 1, 0],
        playerDistricts: ["manor imperial_treasury palace church watchtower prison",
            "market prison church factory castle trading_post map_room",
            "watchtower town_hall laboratory manor haunted_quarter tavern prison"].map(cards),
        districtDeckCount: 20, districtDiscardCount: 24, roleHistory: {"8_3": {round: 4, stolen: true}}};
    const player = {character: [], action: "choose", hand: [], choose: setup.characters.filter(id => !["1_2", "7_3"].includes(id))};
    const marshal = () => make().decide({room, player, slot: 2, setup}).ranking.find(o => o.role === "8_3");
    assert.ok(marshal().repeatRisk > 0);
    room.roleHistory["8_3"].round = 3;
    assert.equal(marshal().repeatRisk, undefined);
    room.roleHistory["8_3"].round = 4;
    room.king = 2;
    room.playerCharacter[1] = [];
    player.choose = setup.characters.slice(1);
    assert.equal(marshal().repeatRisk, undefined);
});

test("three seats keep the two passes separate after a public reveal", () => {
    const view = eighth(0);
    const {room, player} = view;
    for (const key of ["playerDistricts", "playerCharacter", "playerScore", "playerHand", "playerGold"])
        room[key] = room[key].slice(0, 3);
    room.characterFace = [];
    room.buildingBan = false;
    room.phase = 2;
    room.currentCharacter = "1_2";
    room.playerCharacter = [["1_2", 0], [0, 0], [0, 0]];
    player.character = ["1_2", "8_2"];
    player.action = "witch-action";
    player.choose = null;
    const ctx = position(view);
    ctx.trio = {first: room.characterInGame.slice(0, 8), second: ["5_2", "6_2", "7_2", "8_2"], order: [0, 1, 2]};
    const chances = () => Object.fromEntries(targets(ctx, null, false).map(t => [t.role, t.chance]));
    const before = chances();
    assert.equal(before["9_2"], undefined);
    assert.equal(rivalCanAct(ctx, "9_2"), false);
    const next = ctx.rivals.find(p => p.slot === 1);
    assert.equal(rivalCanAct(ctx, "4_2", next), true);
    close(before["2_2"] + before["3_2"] + before["4_2"], 2);
    close(before["5_2"] + before["6_2"] + before["7_2"], 2);
    room.playerCharacter[1][0] = "2_2";
    assert.equal(rivalCanAct(ctx, "4_2", next), false);
    assert.equal(rivalCanAct(ctx, "4_2"), true);
    room.witched = room.currentCharacter = "2_2";
    player.action = "blackmailer-action";
    const after = Object.fromEntries(targets(ctx, null, true).map(t => [t.role, t.chance]));
    close(after["3_2"] + after["4_2"], 1);
    close(after["5_2"] + after["6_2"] + after["7_2"], 2);
});

test("a last pick from an empty hand can challenge two ready leaders by exchanging before the build", () => {
    const view = eighth(2);
    const {room, player, setup} = view;
    delete setup.districts.unique.masons_guild;
    setup.characters[3] = "4_4";
    setup.characters[6] = "7_3";
    view.slot = 4;
    view.knownDiscard = ["monastery", "manor", "barracks"];
    Object.assign(player, {hand: [], choose: ["8_2", "9_2"]});
    const playerDistricts = [
        "palace manor basilica fortress watchtower", "stone_bridge castle quarry factory citadel cathedral",
        "castle seminary cathedral school_of_magic fortress manor", "prison trading_post market citadel gold_mine",
        "monastery manor prison well_of_wishes seminary catacombs church"
    ].map(cards);
    Object.assign(room, {currentPlayer: 4, roundNumber: 10, characterInGame: setup.characters,
        characterFace: ["5_2", "2_2"], buildingBan: false, playerCharacter: [[0], [0], [0], [0], []],
        playerScore: [22, 29, 27, 18, 24], playerGold: [3, 0, 2, 3, 3], playerHand: [4, 0, 0, 4, 0],
        playerDistricts, districtDeckCount: 2, districtDiscardCount: 42});
    const [pick, queen] = make().decide(view).ranking;
    assert.equal(pick.role, "8_2");
    assert.ok(pick.priorWitch.risk > queen.priorWitch.risk);
    assert.ok(pick.finish.chance > queen.finish.chance);
    assert.ok(pick.reply.finishBefore > 0);
    assert.equal(pick.exchange.receive, "basilica");
    assert.equal(pick.scenario.holders["9_2"], undefined);
});

test("Emperor denies the crown to an unplayed leader approaching completion", () => {
    const view = eighth(1);
    view.player = {hand: cards("citadel town_hall citadel"), action: "emperor-action", character: ["4_2"]};
    Object.assign(view.room, {phase: 2, currentCharacter: "4_2", king: 2, buildingBan: false,
        playerCharacter: [[0], ["4_2"], [0], ["1_2"], [0]], playerGold: [4, 1, 0, 2, 4],
        playerScore: [29, 19, 22, 22, 18], playerHand: [2, 3, 2, 0, 3], buildDistricts: 1,
        playerDistricts: ["fortress gold_mine basilica manor capitol", "forgery church judicial_chamber castle keep prison",
            "market docks catacombs papal_residence manor watchtower", "laboratory stone_bridge market castle trading_post docks",
            "necropolis castle cathedral seminary"].map(cards)});
    assert.deepEqual(make().decide(view).args, [4, "coin"]);
    view.room.playerScore[0] = 17;
    assert.deepEqual(make().decide(view).args, [0, "coin"]);
});

test("the Wizard can close on a known duplicate even after an ordinary reply with the same income", () => {
    for (const n of [7, 8]) {
        const setup = api.getDefaultSetup(n);
        setup.characters[2] = "3_2";
        const playerDistricts = Array.from({length: n}, (_, i) =>
            i === 1 ? cards("market tavern temple watchtower barracks castle") : []);
        const room = {phase: 1, king: 0, roundNumber: 6, currentCharacter: "0", currentPlayer: 0, citySize: 7,
            characterInGame: setup.characters, characterFace: [], tax: 0, playerDistricts,
            playerScore: playerDistricts.map(city => api.calculateDistrictScore(city)),
            playerGold: Array(n).fill(0), playerHand: Array(n).fill(1), playerCharacter: playerDistricts.map(() => []),
            districtDeckCount: 65 - 6 - n, districtDiscardCount: 0};
        const player = {hand: cards("church"), action: "choose", character: [], choose: setup.characters.slice(0, -1)};
        const ctx = position({room, setup, player, slot: 0, knownHands: {1: ["market"]}});
        const plans = draftTree(ctx).get("1_1").outlook[1];
        close(plans["2_1"].finish, 0);
        close(plans["3_2"].finish, 1);
        close(plans["3_2"].gain, 6);
    }
});

test("known discards enter a projected draw only after the old deck runs out", () => {
    const view = eighth(2);
    view.room.buildingBan = false;
    view.room.playerHand[0] = 0;
    view.room.districtDiscardCount = 1;
    view.knownDiscard = ["watchtower"];
    for (const remaining of [0, 1]) {
        view.room.districtDeckCount = remaining;
        const ctx = position(view);
        ctx.unseen = {total: 8, counts: {cathedral: 8}};
        const p = ctx.rivals.find(r => r.slot === 0);
        for (const sample of replyHands(ctx, p)) {
            assert.deepEqual(sample.hand, []);
            assert.deepEqual(sample.draw.map(c => c.type), remaining ? ["cathedral", "watchtower"] : ["watchtower"]);
        }
    }
});

test("the last chooser can prove the Assassin missed and still expects the Sculptor to move", () => {
    const setup = api.getDefaultSetup(8);
    setup.characters[6] = "7_2";
    const playerDistricts = ["imperial_treasury castle church barracks market",
        "manor castle tavern market church prison monastery", "palace monastery barracks docks well_of_wishes",
        "palace docks", "fortress", "watchtower", "temple", "cathedral"].map(cards);
    const room = {roundNumber: 8, phase: 1, king: 1, currentPlayer: 0, currentCharacter: "0", citySize: 7,
        characterInGame: setup.characters, characterFace: [], playerCharacter: playerDistricts.map((_, i) => i ? [0] : []),
        playerDistricts, playerGold: [2, 0, 2, 0, 0, 0, 0, 0], playerHand: [0, 1, 0, 0, 0, 0, 0, 0],
        playerScore: [21, 14, 22, 8, 5, 1, 1, 5], districtDeckCount: 18, districtDiscardCount: 22, tax: 0};
    const lastCard = playerDistricts[1].pop();
    const player = {hand: [], action: "choose", character: [], choose: ["7_2", "8_1"]};
    const bot = make();
    const view = {room, player, setup, slot: 0};
    assert.equal(bot.decide(view).ranking[0].role, "8_1");
    playerDistricts[1].push(lastCard);
    Object.assign(room, {phase: 2, king: 3, currentCharacter: "8_1", ender: 1, turnId: 30,
        playerCharacter: [["8_1"], ["6_1"], [0], ["4_1"], ["1_1"], ["2_1"], ["3_1"], ["5_1"]],
        assassined: "7_2", buildDistricts: 1, tookResource: true, incomeAction: false});
    room.playerScore[0] = 24;
    room.playerScore[1] = 21;
    room.playerGold[0] = 5;
    room.playerHand[1] = 0;
    Object.assign(player, {action: "warlord-action", character: ["8_1"], choose: null});
    const attack = bot.decide(view);
    assert.equal(attack.event, "destroy");
    assert.deepEqual(attack.args, [2, 1]);
});

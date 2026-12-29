import test from "node:test";
import assert from "node:assert/strict";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";
import {adaptiveFactories} from "../bot/strategies.mjs";
import {play} from "../bot/actions.mjs";
import {createBotClient} from "../bot/client.mjs";
import {duelOffer} from "../bot/duel.mjs";
import {observeHands} from "../bot/memory.mjs";
import {context} from "../bot/position.mjs";
import {defaultWeights} from "../bot/index.mjs";
import {targets, witchResource} from "../bot/roles.mjs";
import {blackmailResponse} from "../bot/blackmail.mjs";
import {pickOdds, wizardDouble, wizardExposure, warrantYield} from "../bot/duel-read.mjs";

const packs = {
    assassin: ["1_1", "2_3", "3_2", "4_4", "5_4", "6_2", "7_2", "8_1"],
    witch: ["1_2", "2_2", "3_2", "4_1", "5_1", "6_2", "7_4", "8_1"],
    magistrate: ["1_3", "2_3", "3_4", "4_4", "5_1", "6_2", "7_1", "8_2"]
};
const cards = types => types.map(support.district);
const strategy = () => adaptiveFactories[2](api);

function table(pack, mine, city, other, hand, gold) {
    const setup = api.getDefaultSetup(2);
    setup.characters = packs[pack].slice();
    setup.districts.unique = {masons_guild: 1, flea_market: 3, school_of_magic: 1, poor_house: 1,
        framework: 3, dragon_gate: 1, den_of_thieves: 1, forgery: 1, factory: 1, museum: 1, capitol: 1};
    const bot = strategy();
    let move;
    const client = createBotClient({
        userId: "host",
        send(event, ...args) { game.userEvent("host", event, args); }
    }, {decide(view) { return move = bot.decide(view); }});
    const {game} = support.createRoom(2, (to, event, data) => {
        if (event === "message" || event === "setup-error") assert.fail(data);
        if (to === "host" || to.has?.("host")) client.receive(event, data);
    });
    game.userEvent("host", "start-game", [setup.characters, setup.districts.unique, null, support.timer,
        setup.districts.basic, {rules: setup.rules, starting: setup.starting}]);
    const {room, state} = game;
    const player = state.players[0];
    for (const s of [0, 1]) {
        state.players[s].hand = cards(s ? hand : mine);
        room.playerHand[s] = state.players[s].hand.length;
        room.playerGold[s] = gold[s];
        room.playerDistricts[s] = cards(s ? other : city).map((card, i) => ({...card, instanceId: s + "-" + i}));
        Object.assign(state.players[s], {action: null, choose: null, character: []});
    }
    room.king = 1;
    room.currentPlayer = 0;
    game.refreshScoreDetails();
    const view = {room, player, setup, slot: 0};
    function draft(offer, held = []) {
        room.phase = 1;
        room.playerCharacter = {0: held.map(() => 0), 1: [0]};
        Object.assign(player, {action: offer.length === 5 ? "discard" : "choose", character: held, choose: offer});
        const result = bot.decide(view);
        assert.ok(result.ranking.every(x => Number.isFinite(x.score)));
        return offer[result.args[0]];
    }
    function turn(role, action, revealed) {
        const rank = Number(role[0]);
        Object.assign(room, {phase: 2, currentCharacter: role, turnId: 10, roundNumber: 3,
            tookResource: true, incomeAction: false, buildDistricts: 1});
        state.currentIndCharacter = rank;
        state.characterRoles[role] = 0;
        Object.assign(player, {action, character: [role]});
        room.playerCharacter = {0: [role], 1: revealed};
        room.stateRevision++;
        game.userJoin({userId: "host", userName: "Test"});
    }
    function act() {
        assert.ok(client.act());
        return move;
    }
    return {game, room, state, player, act, draft, view, turn, client};
}

test("the Witch cannot take the crown, so secure the King on the six-card offer", () => {
    const duel = table("witch", ["framework", "docks", "monastery", "church"], [], [],
        ["school_of_magic", "citadel", "harbor", "seminary"], [2, 2]);
    const offer = packs.witch.slice(2);
    assert.equal(duel.draft(offer), "4_1");
    assert.equal(duel.draft(offer.filter(id => id !== "4_1"), ["4_1"]), "3_2");
});

function closingDraft(gold) {
    const duel = table("magistrate", ["papal_residence", "docks", "manor", "palace"],
        ["seminary", "church", "flea_market", "cathedral", "sloboda", "prison"],
        ["seminary", "judicial_chamber", "castle", "well_of_wishes", "monastery", "capitol"],
        ["temple", "market", "castle"], gold);
    duel.room.roundNumber = 6;
    duel.room.characterFace = [];
    return duel;
}

test("with construction banned the Bishop secures income and covers the Diplomat counterpick", () => {
    const duel = closingDraft([0, 5]);
    Object.assign(duel.room, {king: 0, buildingBan: true, playerCharacter: {0: [], 1: []}});
    duel.room.playerHand[1] = 2;
    const offer = packs.magistrate.filter(role => role !== "3_4");
    assert.equal(duel.draft(offer), "5_1");
    assert.equal(duel.draft(["1_3", "4_4", "6_2", "7_1"], ["5_1"]), "4_4");
});

test("a remembered hand does not guarantee three coins if the rival can spend them as Magistrate", () => {
    const duel = table("magistrate", ["palace", "town_hall", "dragon_gate", "forgery", "keep", "judicial_chamber"],
        ["docks"], ["seminary", "monastery"], ["citadel", "necropolis", "framework", "arsenal"], [1, 3]);
    Object.assign(duel.room, {king: 0, roundNumber: 2, characterFace: [], playerCharacter: {0: [], 1: []}});
    duel.view.knownHands = {1: ["citadel", "necropolis", "framework", "arsenal"]};
    Object.assign(duel.player, {action: "choose", choose: packs.magistrate.filter(id => id !== "5_1")});
    const choice = strategy().decide(duel.view);
    assert.equal(choice.ranking[0].role, "1_3");
    assert.equal(choice.ranking.find(r => r.role === "2_3").resources, 0);
});

test("a ban makes the Navigator a better partner for a funded siege than a second builder", () => {
    const duel = table("assassin", ["manor", "dragon_gate", "prison", "church"],
        ["castle", "palace", "park", "watchtower"], ["cathedral", "great_wall", "manor"],
        ["temple", "market"], [0, 6]);
    Object.assign(duel.room, {king: 0, buildingBan: true, characterFace: []});
    duel.draft(packs.assassin.slice(1));
    assert.equal(duel.draft(["4_4", "5_4", "6_2", "7_2"], ["8_1"]), "7_2");
});

test("protect the Architect's pair from a Shaman color ban and spend the refund across turns", () => {
    for (const [other, wanted] of [["8_2", "6_2"], ["8_2", "5_1"], ["4_4", "6_2"]]) {
        const duel = closingDraft([7, 9]);
        const offer = packs.magistrate.slice(2);
        assert.equal(duel.draft(offer), "7_1");
        assert.equal(duel.draft(offer.filter(r => r !== "7_1"), ["7_1"]), "3_4");
        assert.equal(duel.draft([other, wanted], ["7_1"]), wanted);
    }
});

test("a possible Witch can take the Bishop's shield and attack with the Warlord", () => {
    const duel = table("witch", ["docks", "forgery"], ["monastery", "church", "seminary", "flea_market"],
        ["school_of_magic", "citadel", "seminary"], ["harbor", "poor_house", "den_of_thieves"], [0, 6]);
    duel.room.roundNumber = 4;
    const offer = ["2_2", "3_2", "4_1", "5_1", "7_4", "8_1"];
    duel.draft(offer);
    // Force the original first pick, even if the new policy prefers the King
    assert.equal(duel.draft(offer.filter(r => r !== "5_1"), ["5_1"]), "8_1");
});

test("the Spy remembers a private inspection after the hand is returned", () => {
    const duel = table("assassin", ["castle"], [], [], ["school_of_magic"], [0, 3]);
    const {room, state, act, client} = duel;
    duel.turn("2_3", "spy-action", [0, 0]);
    const first = act();
    assert.equal(first.event, "spy-choose-player");
    assert.equal(room.playerHand[1], 0);
    assert.equal(act().event, "spy-cards-end");
    assert.equal(room.playerHand[1], 1);
    room.turnId++;
    room.roundNumber++;
    state.players[0].action = "spy-action";
    room.stateRevision++;
    client.receive("state", room);
    client.receive("player-state", state.players[0]);
    assert.deepEqual(act().args, [1, 9]);
});

test("a different seat or a missed update invalidates an inspection", () => {
    const before = {phase: 3, currentCharacter: "2_3", currentPlayer: 0, turnId: 10, targetSlot: 1,
        playerSlots: ["A", "B"], playerHand: [0, 0], stateRevision: 12};
    const after = {...before, phase: 2, playerHand: [0, 1], stateRevision: 13};
    const inspection = {target: 1, type: "spy", cards: ["manor"]};
    const see = (slot, update) => observeHands({}, before, {...after, ...update}, slot, [], null, inspection);
    assert.deepEqual(see(0), {1: ["manor"]});
    assert.deepEqual(see(1), {});
    assert.deepEqual(see(0, {stateRevision: 14}), {});
    assert.deepEqual(see(0, {playerSlots: ["A", "C"]}), {});
});

test("the Wizard preserves a paid build before discarding cards for a stolen Den", () => {
    const duel = table("witch", ["forgery", "docks", "manor", "cathedral", "den_of_thieves"],
        ["monastery", "church", "flea_market"], ["school_of_magic", "citadel", "seminary", "harbor", "poor_house", "manor"],
        [], [6, 1]);
    duel.player.hand.at(-1).wizard = true;
    duel.turn("3_2", null, ["2_2", 0]);
    assert.equal(duel.act().event, "build");
    assert.equal(duel.act().event, "build-den-of-thieves");
    assert.equal(duel.room.playerScore[0], 16);
    assert.equal(duel.room.playerGold[0], 0);
    assert.equal(duel.player.hand.length, 0);
});

test("the Shaman blocks an observed Market and keeps the upgrade before taking the Framework", () => {
    const duel = table("magistrate", ["museum", "castle", "sloboda", "capitol"], ["cathedral", "flea_market"],
        ["factory", "masons_guild"], ["flea_market", "manor", "watchtower", "palace", "framework"], [0, 0]);
    const {state, room, act} = duel;
    state.districtDeck.unshift(...cards(["dragon_gate", "cathedral", "poor_house"]));
    state.players[1].hand[0].buildDiscount = 1;
    duel.turn("3_4", "shaman-target", ["2_3", 0]);
    assert.equal(act().event, "shaman-target");
    assert.equal(act().event, "shaman-card");
    assert.equal(act().event, "shaman-return");
    assert.equal(state.players[1].shamanForbiddenKind, 9);
    assert.equal(act().event, "shaman-keep");
    assert.equal(state.players[0].hand.at(-1).type, "dragon_gate");
    assert.equal(state.districtDeck[0].type, "framework");
    assert.equal(act().event, "flea-market-action");
    assert.ok(state.players[0].hand.some(c => c.type === "framework"));
    assert.equal(room.phase, 2);
});

test("the Shaman takes the affordable nine-point Gate before the opponent can use their last role", () => {
    const duel = table("magistrate", ["town_hall", "church", "judicial_chamber", "temple"],
        ["docks", "seminary", "haunted_quarter", "forgery", "church"],
        ["keep", "monastery", "citadel", "old_chest", "basilica"],
        ["necropolis", "framework", "poor_house", "prison", "harbor", "prison", "harbor", "dragon_gate"], [0, 6]);
    duel.turn("3_4", "shaman-target", ["1_3", 0]);
    Object.assign(duel.room, {roundNumber: 5, tookResource: false});
    duel.player.character.push("4_4");
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.equal(duel.act().event, "shaman-target");
    assert.equal(duel.act().args[0], 7);
    assert.equal(duel.player.choose[0].type, "dragon_gate");
});

test("duel history distinguishes publicly played cards from attacks on a decoy", () => {
    const {view, room, player} = table("assassin", ["castle"], [], [], ["temple"], [2, 2]);
    player.choose = packs.assassin.slice(1);
    const first = duelOffer(view);
    const draft = {round: 1, slot: 0, duel: first};
    room.roundNumber = 2;
    room.roleHistory = {"1_1": {round: 1, actorSlot: 1, actions: [{type: "kill", roles: ["8_1"]}]}};
    const next = duelOffer(view, draft);
    assert.equal(next.calls["8_1"], 1);
    assert.equal(next.frequency["8_1"], undefined);
    assert.equal(next.frequency["1_1"], 1);
    room.playerSlots[1] = "replacement";
    assert.equal(duelOffer(view, draft).calls, undefined);
});

test("a military build funds the raid without collecting twice", () => {
    const duel = table("assassin", ["watchtower", "monastery"], [], ["fortress", "temple"], [], [4, 1]);
    duel.turn("8_1", "warlord-action", ["3_2", "4_4"]);
    duel.room.incomeAction = true;
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.equal(duel.act().event, "build");
    assert.equal(duel.room.playerDistricts[0][0].type, "watchtower");
    assert.equal(duel.act().event, "take-income");
    const move = duel.act();
    assert.equal(move.event, "destroy");
    assert.deepEqual(move.args, [1, 0]);
    assert.equal(duel.room.playerGold[0], 0);
    assert.equal(duel.room.playerScore[1], 1);
});

test("a Warlord removes the color bonus and respects the Bishop and Keep", () => {
    function move(revealed, witch) {
        const duel = table("witch", [], [], ["keep", "castle", "monastery", "watchtower", "docks"], [], [5, 0]);
        duel.turn("8_1", "warlord-action", revealed);
        if (witch) {
            duel.room.playerCharacter[0].push("1_2");
            duel.room.witched = "5_1";
            duel.room.witchedstate = 1;
            duel.game.userJoin({userId: "host", userName: "Test"});
        }
        return duel.act();
    }
    assert.equal(move(["5_1", "4_1"], false).event, "end-turn");
    const raid = move(["5_1", "4_1"], true);
    assert.equal(raid.event, "destroy");
    assert.notEqual(raid.args[1], 0);
    assert.ok(raid.points >= 4);
});

test("public draft scores are independent of the actual face-down role and the rival hand", () => {
    const duel = table("magistrate", ["castle", "sloboda", "capitol", "poor_house", "framework"],
        ["cathedral", "flea_market"], ["factory", "masons_guild", "flea_market"],
        ["temple", "manor", "palace", "dragon_gate"], [2, 2]);
    const offer = packs.magistrate.filter(id => id !== "6_2");
    duel.room.king = 0;
    duel.room.roundNumber = 3;
    duel.room.playerCharacter = {0: [], 1: []};
    Object.assign(duel.player, {choose: offer, action: "choose", character: []});
    const first = strategy().decide(duel.view);
    assert.ok(first.ranking.every(r => Number.isFinite(r.tree)));
    duel.state.players[1].hand = cards(["watchtower", "temple", "church", "fortress"]);
    duel.state.discarded = ["6_2"];
    assert.deepEqual(strategy().decide(duel.view), first);
});

test("the Warlord keeps both construction slots of a winning Stable line", () => {
    const duel = table("assassin", ["stable", "market"], ["manor", "castle", "palace", "church", "harbor"],
        ["castle"], [], [4, 0]);
    duel.turn("8_1", "warlord-action", ["1_1", "2_3"]);
    assert.equal(duel.act().event, "build");
    assert.equal(duel.act().event, "build");
    assert.equal(duel.room.ender, 0);
});

test("the Warlord looks before giving up a winning draw to pay for destruction", () => {
    const duel = table("assassin", [], ["manor", "castle", "palace", "divination_tower", "church", "harbor"],
        ["castle"], [], [1, 0]);
    duel.state.districtDeck.unshift(...cards(["tavern", "temple"]));
    duel.turn("8_1", "warlord-action", ["1_1", "2_3"]);
    duel.room.tookResource = false;
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.equal(duel.act().event, "divination-tower-action");
    assert.equal(duel.act().event, "district-peek-close");
    assert.deepEqual(duel.act().args, ["card"]);
    assert.equal(duel.act().event, "take-card");
    assert.equal(duel.act().event, "build");
    assert.equal(duel.room.ender, 0);
});

test("the Warlord scores maturing wine when his own construction ends the game", () => {
    const duel = table("assassin", ["watchtower"], ["manor", "market", "trading_post", "tavern", "church", "temple"],
        ["castle", "winery", "manor", "monastery", "docks", "market"], [], [4, 0]);
    const {room, game, act} = duel;
    room.playerDistricts[1][1].wineAge = 4;
    game.refreshScoreDetails();
    duel.turn("8_1", "warlord-action", ["1_1", "2_3"]);
    room.incomeAction = true;
    room.roundNumber = 5;
    game.userJoin({userId: "host", userName: "Test"});
    assert.equal(act().event, "build");
    assert.equal(act().event, "take-income");
    assert.deepEqual(act().args, [1, 1]);
    assert.equal(act().event, "end-turn");
    assert.equal(room.phase, 0);
    assert.deepEqual(room.winnerPlayers, [0]);
    assert.deepEqual(Object.values(room.playerScore), [16, 15]);
});

test("the Treasury credits military income after a new Barracks once", () => {
    const duel = table("assassin", ["barracks"], ["imperial_treasury", "prison", "watchtower"],
        ["church"], [], [3, 0]);
    duel.turn("8_1", "warlord-action", ["1_1", "2_3"]);
    duel.room.incomeAction = true;
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.equal(duel.act().event, "build");
    assert.equal(duel.act().event, "take-income");
    assert.equal(duel.room.playerGold[0], 3);
    assert.equal(duel.act().event, "destroy");
    assert.equal(duel.room.playerGold[0], 2);
});

test("a winning Vizier collects two gold for a larger lead before the last regular build", () => {
    const duel = table("magistrate", ["castle", "monastery", "old_chest", "barracks"],
        ["town_hall", "castle", "prison", "basilica", "dragon_gate", "palace"],
        ["poor_house", "monastery", "judicial_chamber", "docks", "watchtower"], ["park"], [1, 5]);
    duel.turn("4_4", null, [0, 0]);
    duel.room.incomeAction = true;
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.deepEqual(duel.act().args, [0, 10]);
    assert.equal(duel.room.playerGold[0], 3);
    assert.equal(duel.act().event, "build");
    assert.equal(duel.room.playerDistricts[0].at(-1).type, "monastery");
    assert.equal(duel.room.playerScore[0], 42);
    assert.equal(duel.room.ender, 0);
});

test("the Warlord can replace his own Chest when it funds an otherwise unreachable Gate", () => {
    const duel = table("assassin", ["dragon_gate"], ["old_chest", "manor"], ["keep"], ["castle"], [3, 0]);
    duel.turn("8_1", "warlord-action", ["2_3", "5_4"]);
    const move = duel.act();
    assert.equal(move.event, "destroy");
    assert.deepEqual(move.args, [0, 0]);
    assert.equal(duel.room.playerGold[0], 6);
    assert.equal(duel.act().event, "build");
    assert.equal(duel.room.playerDistricts[0].at(-1).type, "dragon_gate");
    assert.equal(duel.room.playerScore[0], 12);
});

test("the Arsenal can deny a finish before the Vizier passes the crown to the other player", () => {
    const duel = table("magistrate", ["cathedral", "papal_residence", "observatory", "palace"],
        ["citadel", "flea_market", "well_of_wishes", "great_wall", "arsenal"],
        ["monastery", "factory", "town_hall", "capitol", "old_chest", "castle"],
        ["forgery", "basilica"], [2, 3]);
    duel.turn("7_1", null, ["2_3", "5_1"]);
    duel.room.king = 0;
    duel.room.playerDistricts[0][1].actionsUsed = {flea_market: duel.room.turnId};
    duel.game.userJoin({userId: "host", userName: "Test"});
    const move = duel.act();
    assert.equal(move.event, "arsenal-destroy");
    assert.deepEqual(move.args, [1, 1, 4]);
    assert.equal(duel.room.playerScore[0], 21);
    assert.equal(duel.room.playerScore[1], 18);
});

test("the Arsenal gives up completion protection only when the draft rules out a Diplomat reply", () => {
    for (const missing of ["8_2", "4_4", null]) {
        const duel = table("magistrate", ["forgery", "great_wall", "arsenal", "factory"],
            ["manor", "old_chest", "barracks", "citadel", "flea_market", "temple"],
            ["seminary", "keep", "catacombs", "castle", "citadel"], [], [3, 6]);
        const {room, player, game} = duel;
        Object.assign(room, {king: 0, roundNumber: 3, characterFace: []});
        if (missing) {
            duel.draft(packs.magistrate.filter(id => id !== missing));
            duel.draft(["2_3", "3_4", "5_1", "6_2"], ["1_3"]);
        }
        duel.turn("2_3", "spy-action", [0, 0]);
        player.choose = null;
        player.character.unshift("1_3");
        room.playerCharacter[0].unshift("1_3");
        game.userJoin({userId: "host", userName: "Test"});
        assert.equal(duel.act().event, "build");
        assert.equal(room.ender, 0);
        assert.deepEqual([room.playerScore[0], room.playerScore[1]], [23, 19]);
        const move = duel.act();
        if (missing !== "8_2") {
            assert.equal(move.event, "end-turn");
            continue;
        }
        assert.equal(move.event, "arsenal-destroy");
        assert.deepEqual(move.args, [1, 4, 6]);
        assert.equal(room.ender, 0);
        assert.deepEqual([room.playerScore[0], room.playerScore[1]], [20, 13]);
    }
});

test("the Warlord keeps the Chest when the Bishop protects his own city", () => {
    const duel = table("witch", ["dragon_gate"], ["old_chest", "manor"], ["keep"], ["castle"], [3, 0]);
    duel.turn("8_1", "warlord-action", ["1_2", "4_1"]);
    duel.room.playerCharacter[0].push("5_1");
    duel.game.userJoin({userId: "host", userName: "Test"});
    const move = duel.act();
    assert.equal(move.event, "destroy");
    assert.deepEqual(move.args, [1, 0]);
    assert.equal(duel.room.playerDistricts[0][0].type, "old_chest");
});

test("with an empty hand, race a ready city before the Diplomat loses access", () => {
    const duel = table("magistrate", [], ["prison", "basilica", "factory", "barracks", "den_of_thieves"],
        ["temple", "watchtower", "manor", "capitol", "well_of_wishes", "harbor"],
        ["castle", "sloboda"], [3, 0]);
    duel.view.knownHands = {1: ["castle"]};
    Object.assign(duel.room, {roundNumber: 5, districtDeckCount: 55, districtDiscardCount: 8});
    assert.equal(duel.draft(["2_3", "3_4", "4_4", "6_2", "7_1", "8_2"]), "7_1");
});

test("the Shaman can take both known cards off the deck before a rival Architect draws", () => {
    const duel = table("magistrate", [], ["prison", "basilica", "factory", "barracks", "den_of_thieves"],
        ["temple", "watchtower", "manor", "capitol", "well_of_wishes", "harbor"],
        ["castle", "sloboda"], [3, 2]);
    duel.turn("3_4", "shaman-target", ["1_3", 0]);
    Object.assign(duel.room, {roundNumber: 5, tookResource: false, magistrated: ["3_4", "4_4", "8_2"]});
    duel.player.character.push("8_2");
    duel.state.districtDeck.unshift(...cards(["haunted_quarter", "poor_house", "monastery", "castle", "palace"]));
    duel.game.userJoin({userId: "host", userName: "Test"});
    for (const event of ["shaman-target", "shaman-card", "shaman-return", "shaman-keep"])
        assert.equal(duel.act().event, event);
    const top = duel.state.districtDeck.slice(0, 2);
    const draw = duel.act();
    assert.equal(draw.event, "take-resources");
    assert.deepEqual(draw.args, ["card"]);
    assert.deepEqual(duel.player.choose, top);
});

test("the Shaman with no gold can prefer a construction reserve to another expensive card", () => {
    const duel = table("magistrate", ["seminary", "town_hall", "church"],
        ["docks", "prison", "citadel", "harbor", "church"], ["docks", "harbor", "old_chest", "factory"],
        ["manor"], [0, 5]);
    duel.turn("3_4", null, ["2_3", 0]);
    Object.assign(duel.room, {phase: 3, roundNumber: 4, tookResource: false});
    Object.assign(duel.player, {action: "shaman-keep", character: ["1_3", "3_4"],
        choose: cards(["well_of_wishes", "great_wall", "basilica"])});
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.equal(duel.act().event, "shaman-keep");
    const move = duel.act();
    assert.equal(move.event, "take-resources");
    assert.deepEqual(move.args, ["coins"]);
});

test("the Shaman saves a Framework for two known Architect builds without relying on the draw", () => {
    const duel = table("magistrate", ["docks", "palace", "town_hall", "dragon_gate"], [], [],
        ["citadel", "monastery", "necropolis", "forgery", "framework"], [0, 2]);
    duel.turn("3_4", "shaman-target", ["1_3", 0]);
    duel.room.tookResource = false;
    duel.player.character = ["7_1", "3_4"];
    duel.room.playerCharacter[0].push(0);
    duel.state.districtDeck = cards(["arsenal", "keep", "judicial_chamber"]);
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.equal(duel.act().event, "shaman-target");
    assert.equal(duel.act().args[0], 4);
    assert.equal(duel.act().event, "shaman-return");
    assert.equal(duel.act().event, "shaman-keep");
    assert.equal(duel.player.hand.at(-1).type, "framework");
    assert.deepEqual(duel.act().args, ["coins"]);
    duel.turn("7_1", null, ["1_3", "5_1"]);
    duel.room.buildDistricts = 3;
    duel.room.playerGold[0] += 2;
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.equal(duel.act().event, "build");
    assert.equal(duel.act().event, "framework-action");
    assert.equal(duel.room.playerScore[0], 9);
    assert.equal(duel.room.playerGold[0], 1);
});

test("during a ban the Shaman denies a useful Framework upgrade over a duplicate", () => {
    const duel = table("magistrate", ["castle", "great_wall", "dragon_gate", "palace"],
        ["town_hall", "watchtower", "prison", "basilica"],
        ["poor_house", "monastery", "judicial_chamber", "docks", "castle"],
        ["park", "monastery", "harbor", "framework", "flea_market", "watchtower", "school_of_magic"], [0, 5]);
    duel.turn("3_4", "shaman-target", ["2_3", 0]);
    duel.room.buildingBan = true;
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.equal(duel.act().event, "shaman-target");
    const choice = duel.act();
    assert.equal(choice.event, "shaman-card");
    assert.ok([0, 6].includes(choice.args[0]));
});

test("the Alchemist uses an Observatory when a full refund already protects the purse", () => {
    const duel = table("assassin", ["flea_market", "arsenal", "harbor"],
        ["castle", "observatory", "church", "monastery", "manor"],
        ["seminary", "cathedral", "flea_market"], ["watchtower"], [8, 4]);
    duel.turn("6_2", null, ["1_1", "8_1"]);
    duel.room.tookResource = false;
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.deepEqual(duel.act().args, ["card"]);
    assert.equal(duel.player.choose.length, 3);
});

test("a Witch saves the price of two Wizard builds before seeing the victim's hand", () => {
    const duel = table("witch", ["barracks"], ["great_wall", "church", "watchtower", "harbor", "haunted_quarter"],
        ["castle", "palace", "judicial_chamber", "sloboda", "keep"], ["forgery", "town_hall"], [5, 0]);
    duel.turn("1_2", "witch-action", [0, 0]);
    const {view, player, room} = duel;
    room.king = 0;
    room.roundNumber = 7;
    room.tookResource = false;
    room.buildDistricts = -1;
    player.character.push("3_2");
    room.playerCharacter[0].push(0);
    const draft = {first: packs.witch.filter(id => id !== "2_2"), second: ["3_2", "5_1", "7_4", "8_1"],
        opener: "1_2", ban: "8_1", gold: 5, points: room.playerScore[0], cards: 1, rivalCards: 2, rivalGold: 0,
        deck: room.districtDeckCount, discard: room.districtDiscardCount};
    const ctx = context(api, {...view, weights: defaultWeights, duel: draft});
    assert.equal(witchResource(ctx, {}).resource, "coins");
    for (const item of targets(ctx, {}, false)) {
        assert.ok(item.beforeReply >= 0 && item.beforeReply <= item.chance);
    }
});

test("a Wizard with an empty hand can still steal a thirteen-point finish", () => {
    const duel = table("assassin", ["basilica"], [], ["manor", "church", "market", "watchtower", "prison", "castle"],
        [], [1, 2]);
    const ctx = context(api, duel.view);
    assert.equal(wizardExposure(ctx, ctx.rivals[0]), 13);
    duel.room.buildingBan = true;
    assert.equal(wizardExposure(ctx, ctx.rivals[0]), 0);
});

test("a past decoy discounts an ambiguous removal but cannot affect the last pick", () => {
    const duel = table("assassin", ["manor"], [], [], ["castle"], [2, 3]);
    duel.player.choose = packs.assassin.slice(1);
    const ctx = context(api, {...duel.view, duel: duelOffer(duel.view)});
    const earlier = pickOdds(ctx, "2_3", 1);
    const last = pickOdds(ctx, "2_3", 3);
    ctx.duel.decoys = {"2_3": 1};
    assert.ok(pickOdds(ctx, "2_3", 1) < earlier);
    assert.equal(pickOdds(ctx, "2_3", 3), last);
});

test("a warrant only takes one district from the Architect and respects known duplicates", () => {
    const duel = table("magistrate", ["docks"], ["manor"], [], ["manor"], [0, 3]);
    const ctx = context(api, {...duel.view, knownHands: {1: ["manor"]}});
    const rival = ctx.rivals[0];
    assert.equal(warrantYield(ctx, rival, "6_2"), 0);
    assert.ok(warrantYield(ctx, rival, "7_1") > 0);
    ctx.setup.rules.magistrateOverLimit = true;
    assert.equal(warrantYield(ctx, rival, "6_2"), 3);
    ctx.room.buildingBan = true;
    assert.equal(warrantYield(ctx, rival, "7_1"), 0);
});

test("the Vizier banks an exposed Citadel when the Architect can still build it", () => {
    const duel = table("magistrate", ["palace", "citadel"], ["poor_house", "manor", "palace"],
        ["great_wall", "barracks"], ["castle"], [6, 1]);
    duel.turn("4_4", null, ["1_3", 0]);
    duel.player.character.unshift("7_1");
    duel.room.playerCharacter[0].unshift(0);
    duel.room.magistrated = ["4_4", "7_1", "8_2"];
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.equal(duel.act().event, "end-turn");
    assert.equal(duel.room.playerGold[0], 6);
    assert.ok(duel.player.hand.some(c => c.type === "citadel"));
});

test("a remembered Docks finish can come before a highly probable Diplomat", () => {
    const duel = table("magistrate", ["sloboda", "fortress"],
        ["monastery", "flea_market", "necropolis", "keep", "observatory"],
        ["monastery", "factory", "arsenal", "watchtower", "dragon_gate", "manor"],
        ["cathedral", "docks"], [4, 0]);
    duel.turn("1_3", "magistrate-action", [0, 0]);
    duel.room.roundNumber = 5;
    duel.room.king = 0;
    duel.player.character.push("6_2");
    duel.room.playerCharacter[0].push(0);
    const offer = packs.magistrate.filter(id => id !== "7_1");
    const draft = {first: offer, second: ["2_3", "4_4", "5_1", "6_2"], ban: "2_3",
        opener: "1_3", gold: 4, cards: 2, points: 17, rivalGold: 0, rivalCards: 2, rivalPoints: 24};
    const ctx = context(api, {...duel.view, duel: draft, knownHands: {1: ["cathedral", "docks"]},
        weights: defaultWeights});
    const ranks = targets(ctx, {}, false);
    const vizier = ranks.find(r => r.role === "4_4");
    const diplomat = ranks.find(r => r.role === "8_2");
    assert.equal(vizier.closingPrize, 10);
    assert.equal(diplomat.closingPrize, undefined);
    assert.ok(vizier.score > diplomat.score);
    assert.ok(Math.abs(ranks.reduce((sum, r) => sum + (r.chance ?? 0), 0) - 2) < 1e-9);
});

test("the Spy saves the Seminary instead of handing it to the Magistrate before the Diplomat", () => {
    const duel = table("magistrate", ["palace", "flea_market", "church", "seminary", "forgery"],
        [], [], ["castle", "harbor", "temple"], [5, 3]);
    duel.turn("2_3", null, ["1_3", 0]);
    duel.room.roundNumber = 1;
    duel.player.character.push("8_2");
    duel.room.playerCharacter[0].push(0);
    duel.room.magistrated = ["2_3", "7_1", "8_2"];
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.equal(duel.act().event, "end-turn");
    assert.deepEqual(duel.room.playerDistricts[0], []);
    assert.equal(duel.room.playerGold[0], 5);
});

test("blackmail risk distinguishes an opening pick from the later pick and ignores the hidden token", () => {
    const duel = table("witch", ["monastery", "town_hall"], ["manor"], ["keep"], ["castle"], [4, 1]);
    duel.turn("4_1", "blackmailed-response", ["2_2", 0]);
    const {room, player, view} = duel;
    room.king = 0;
    room.blackmailed = ["4_1", "7_4"];
    const first = packs.witch.filter(id => id !== "1_2");
    function risk(opener, late) {
        const second = ["5_1", "6_2", late, "8_1"];
        player.character = [opener, late];
        const ctx = context(api, {...view, weights: defaultWeights, duel: {opener, first, second}});
        return blackmailResponse(ctx).threat.chance;
    }
    const open = risk("4_1", "7_4");
    const later = risk("7_4", "4_1");
    assert.ok(open > later && later > 0 && open < 1);
    duel.state.trueBlackmailed = "4_1";
    assert.equal(risk("4_1", "7_4"), open);
    duel.state.trueBlackmailed = "7_4";
    assert.equal(risk("4_1", "7_4"), open);
});

test("the bribe leaves enough for the second role only if the Collector permits the build", () => {
    const duel = table("witch", ["poor_house", "church"], [], [], ["castle"], [4, 2]);
    duel.turn("4_1", "blackmailed-response", ["2_2", 0]);
    duel.room.blackmailed = ["4_1", "6_2"];
    const value = types => {
        duel.player.hand = cards(types);
        const estimate = held => {
            duel.player.character = held;
            const ctx = context(api, {...duel.view, weights: defaultWeights});
            return blackmailResponse(ctx).afterPayment.value;
        };
        return estimate(["4_1", "7_4"]) - estimate(["4_1"]);
    };
    assert.ok(value(["poor_house", "cathedral"]) > 0);
    assert.equal(value(["monastery", "manor"]), 0);
});

test("the Wizard saves two coins when drawing would strand the stolen Harbor on the Collector", () => {
    const duel = table("witch", ["harbor"], ["sloboda", "citadel", "flea_market", "den_of_thieves", "dragon_gate"],
        ["watchtower", "well_of_wishes", "seminary", "sloboda", "town_hall"], [], [1, 2]);
    duel.turn("3_2", null, [0, 0]);
    duel.player.character.unshift("7_4");
    duel.room.playerCharacter[0].unshift(0);
    duel.room.tookResource = false;
    duel.player.hand[0].wizard = true;
    duel.game.userJoin({userId: "host", userName: "Test"});
    assert.deepEqual(duel.act().args, ["coins"]);
    assert.equal(duel.room.playerGold[0], 3);
    assert.equal(duel.player.hand[0].type, "harbor");
});

test("the Witch prices a second Wizard construction using only the observed hand and remaining budget", () => {
    const duel = table("witch", ["monastery", "castle", "school_of_magic"],
        ["church"], ["judicial_chamber"], ["harbor"], [4, 5]);
    const seen = context(api, {...duel.view, knownHands: {1: ["harbor"]}});
    assert.equal(wizardDouble(seen, seen.rivals[0], 7), 1);
    assert.equal(wizardDouble(seen, seen.rivals[0], 6), 0);
    const unseen = context(api, duel.view);
    const p = wizardDouble(unseen, unseen.rivals[0], 6);
    assert.ok(p > 0 && p < 1);
    duel.state.players[1].hand = cards(["temple"]);
    const changed = context(api, duel.view);
    assert.equal(wizardDouble(changed, changed.rivals[0], 6), p);
});

test("a known duplicate is a safe Spy opening and may finance the other character", () => {
    const duel = table("magistrate", ["laboratory", "castle", "prison", "citadel"],
        ["old_chest", "castle", "church", "fortress", "tavern", "docks"],
        ["manor", "market", "temple"], ["old_chest", "harbor"], [0, 0]);
    duel.turn("1_3", "magistrate-action", [0, 0]);
    duel.player.character.push("8_2");
    const draft = {first: packs.magistrate.filter(id => id !== "5_1"),
        second: ["3_4", "4_4", "6_2", "8_2"], ban: "3_4"};
    const ctx = context(api, {...duel.view, duel: draft, knownHands: {1: ["old_chest", "harbor"]}});
    const rival = ctx.rivals[0];
    assert.equal(warrantYield(ctx, rival, "2_3"), 0);
    const late = warrantYield(ctx, rival, "4_4");
    assert.ok(late > 0);
    ctx.duel.ban = "2_3";
    assert.equal(warrantYield(ctx, rival, "4_4"), 0);
});

test("the Shaman cannot spend a Spy resource when the crown knows that the Spy was discarded", () => {
    const duel = table("magistrate", ["castle", "church", "docks", "barracks"], ["tavern"], [], [], [1, 0]);
    const ctx = context(api, {...duel.view, duel: {first: packs.magistrate.filter(id => id !== "2_3")}});
    const rival = ctx.rivals[0];
    const low = warrantYield(ctx, rival, "3_4");
    ctx.duel.first = packs.magistrate.filter(id => id !== "7_1");
    assert.ok(warrantYield(ctx, rival, "3_4") > low);
    ctx.duel.ban = "2_3";
    assert.equal(warrantYield(ctx, rival, "3_4"), low);
});

test("a Shaman can afford the Gate after the Spy only when the two roles can belong together", () => {
    const duel = table("magistrate", ["dragon_gate", "palace", "town_hall"], ["docks", "keep"],
        ["seminary", "monastery", "citadel"], ["framework", "arsenal"], [2, 1]);
    duel.player.character = ["1_3", "8_2"];
    const draft = {first: ["1_3", "3_4", "4_4", "6_2", "7_1", "8_2"], second: ["4_4", "8_2"], ban: "7_1"};
    const ctx = context(api, {...duel.view, duel: draft});
    const prize = () => warrantYield(ctx, ctx.rivals[0], "3_4");
    assert.equal(prize(), 12);
    draft.first = packs.magistrate.filter(id => id !== "5_1");
    assert.ok(prize() < 12);
    draft.second = ["3_4", "4_4", "6_2", "8_2"];
    assert.equal(prize(), 12);
});

test("the Magistrate remembers an early pass but not actions after a confiscation or a seat change", () => {
    const duel = table("magistrate", ["palace"], ["keep"], ["citadel"], ["church"], [1, 3]);
    const {room, player, view} = duel;
    room.roundNumber = 3;
    player.choose = packs.magistrate.slice(2);
    const draft = {slot: 0, round: 2, duel: {opponent: room.playerSlots[1], first: packs.magistrate.slice(1)}};
    const rival = {round: 2, actorSlot: 1, actions: [], builds: []};
    room.roleHistory = {"1_3": {round: 2, actorSlot: 0, actions: [
        {type: "warrants", roles: ["2_3", "3_4", "6_2"]}, {type: "confiscate", roles: ["3_4"]}
    ]}, "2_3": rival, "3_4": {...rival, builds: [{district: "palace", paid: 5}]}, "6_2": rival};
    assert.deepEqual(duelOffer(view, draft).avoidedWarrants, ["2_3"]);
    room.playerSlots[1] = "replacement";
    assert.equal(duelOffer(view, draft).avoidedWarrants, undefined);
});

test("a rich rival who can deploy the Architect alongside a Spy should not get both", () => {
    const duel = table("magistrate", ["laboratory", "harbor", "great_wall", "capitol", "masons_guild", "harbor"],
        ["barracks", "observatory", "watchtower", "cathedral"], ["sloboda", "church", "castle"],
        ["prison", "old_chest", "barracks", "cathedral", "town_hall"], [5, 8]);
    duel.room.roundNumber = 4;
    duel.view.knownHands = {1: ["prison", "old_chest", "barracks"]};
    const offer = ["1_3", "3_4", "4_4", "6_2", "7_1", "8_2"];
    duel.draft(offer);
    assert.equal(duel.draft(offer.slice(1), ["1_3"]), "7_1");
});

test("an Alchemist can probe with a cheaper card instead of risking the School", () => {
    const duel = table("magistrate", ["church", "monastery", "watchtower", "school_of_magic"],
        ["poor_house", "laboratory", "capitol"], ["docks", "judicial_chamber"],
        ["castle", "harbor"], [7, 2]);
    duel.turn("6_2", null, ["1_3", 0]);
    duel.room.magistrated = ["2_3", "6_2", "7_1"];
    duel.game.userJoin({userId: "host", userName: "Test"});
    const move = duel.act();
    assert.equal(move.event, "build");
    assert.ok(move.args[0] < 3);
    assert.ok(duel.player.hand.some(c => c.type === "school_of_magic"));
});

test("try the Market before spending the only resource action on a low probability draw", () => {
    const duel = table("magistrate", ["great_wall", "sloboda", "palace", "papal_residence"],
        ["manor", "church", "old_chest", "flea_market", "docks", "fortress"],
        ["seminary", "watchtower", "castle", "framework", "monastery", "prison"], ["castle"], [0, 1]);
    duel.turn("4_4", null, [0, 0]);
    Object.assign(duel.room, {incomeAction: true, tookResource: false});
    duel.state.districtDeck[0] = support.district("barracks");
    duel.game.userJoin({userId: "host", userName: "Test"});
    const move = duel.act();
    assert.equal(move.event, "flea-market-action");
    assert.equal(duel.room.tookResource, false);
    assert.ok(duel.player.hand.some(c => c.type === "palace"));
    assert.ok(duel.player.hand.some(c => c.type === "barracks"));
    assert.deepEqual(duel.act().args, ["coins"]);
});

test("a past ban no longer hides the Witch's exposure to an affordable Warlord raid", () => {
    const duel = table("witch", ["palace", "well_of_wishes"],
        ["monastery", "monastery", "manor", "harbor", "school_of_magic"],
        ["laboratory", "masons_guild", "factory", "forgery"], [], [6, 5]);
    duel.turn("1_2", "witch-action", [0, 0]);
    const {view, player, room} = duel;
    room.king = 0;
    room.roundNumber = 6;
    room.buildDistricts = -1;
    player.character.push("7_4");
    room.playerCharacter[0].push(0);
    const draft = {first: packs.witch.filter(id => id !== "6_2"), second: ["2_2", "3_2", "4_1", "7_4"],
        opener: "1_2", ban: "3_2", gold: 4, cards: 2, rivalGold: 5, rivalCards: 0,
        points: 19, rivalPoints: 21, decoys: {"8_1": 2, "5_1": 1},
        deck: room.districtDeckCount, discard: room.districtDiscardCount};
    const ctx = context(api, {...view, weights: defaultWeights, duel: draft});
    const ranked = targets(ctx, {}, false);
    assert.ok(ranked.find(c => c.role === "8_1").chance > ranked.find(c => c.role === "5_1").chance);
});

test("the Witch considers funding the Wizard via the unbanned Blackmailer", () => {
    const duel = table("witch", ["prison", "watchtower", "arsenal", "castle", "town_hall"],
        ["manor", "harbor", "barracks", "seminary"], ["old_chest", "harbor", "docks", "park", "well_of_wishes"],
        ["manor", "fortress"], [2, 0]);
    duel.turn("1_2", "witch-action", [0, 0]);
    const {view, player, room} = duel;
    room.king = 0;
    room.roundNumber = 7;
    room.buildDistricts = -1;
    player.character.push("7_4");
    room.playerCharacter[0].push(0);
    const draft = {first: packs.witch.filter(id => id !== "4_1"), second: ["2_2", "5_1", "6_2", "7_4"],
        opener: "1_2", ban: "5_1", gold: 0, cards: 5, rivalGold: 0, rivalCards: 2, points: 14, rivalPoints: 21,
        decoys: {"3_2": 2, "8_1": 1}, frequency: {"8_1": 2, "3_2": 1}, ownCalls: {"2_2": 1},
        deck: room.districtDeckCount, discard: room.districtDiscardCount};
    const target = () => targets(context(api, {...view, weights: defaultWeights, duel: draft}), {}, false)
        .find(c => c.role === "3_2");
    const allowed = target();
    draft.ban = "2_2";
    assert.ok(allowed.chance > target().chance);
    assert.equal(allowed.alternative, "8_1");
});

test("only confirmed plays increase the Assassin's estimate of a repeated Vizier pick", () => {
    const duel = table("assassin", ["castle", "watchtower"], ["church"], ["manor"], ["docks"], [2, 3]);
    duel.turn("1_1", "assassin-action", [0, 0]);
    duel.room.king = 0;
    duel.player.character.push("8_1");
    duel.room.playerCharacter[0].push(0);
    const draft = {first: packs.assassin.filter(id => id !== "5_4"), second: ["2_3", "6_2", "7_2", "8_1"],
        opener: "1_1", ban: "2_3", gold: 2, cards: 2, points: 2, rivalGold: 3, rivalCards: 1, rivalPoints: 3};
    const chance = () => {
        const ctx = context(api, {...duel.view, weights: defaultWeights, duel: draft});
        const ranks = targets(ctx, {}, false);
        const get = id => ranks.find(r => r.role === id).chance;
        assert.ok(Math.abs(get("4_4") + get("3_2") - 1) < 1e-9);
        return get("4_4");
    };
    const initial = chance();
    duel.state.characterRoles["4_4"] = 1;
    assert.equal(chance(), initial);
    draft.frequency = {"4_4": 1};
    assert.ok(chance() > initial);
});

test("the Architect does not add a fourth exhibit when the remaining Diplomat can take the Museum", () => {
    const duel = table("magistrate", ["forgery", "den_of_thieves", "docks"],
        ["museum", "docks", "old_chest", "prison", "manor", "cathedral"],
        ["temple"], ["church"], [0, 4]);
    const {room, player, view} = duel;
    room.playerDistricts[0][0].exposition = cards(["castle", "watchtower", "manor"]);
    duel.game.refreshScoreDetails();
    duel.turn("7_1", null, [0, "4_4"]);
    room.king = 0;
    player.character.unshift("1_3");
    room.playerCharacter[0].unshift("1_3");
    const draft = {first: packs.magistrate.filter(id => id !== "3_4"), second: ["2_3", "4_4", "6_2", "7_1"],
        opener: "1_3", ban: "2_3", gold: 1, cards: 2, points: 16, rivalGold: 7, rivalCards: 2, rivalPoints: 12};
    const next = () => play(context(api, {...view, weights: defaultWeights, duel: draft})).event;
    assert.equal(next(), "end-turn");
    room.playerGold[1] = 0;
    duel.game.refreshScoreDetails();
    assert.equal(next(), "museum-action");
    room.playerGold[1] = 4;
    duel.game.refreshScoreDetails();
    player.character[0] = room.playerCharacter[0][0] = draft.opener = "5_1";
    assert.equal(next(), "museum-action");
});

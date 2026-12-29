"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {playingRoom, createRoom, district} = require("../test-support/game.cjs");
const setup = require("../public/setup");

const cards = (...ids) => ids.map(district);
const save = game => JSON.parse(JSON.stringify(game.getSnapshot()));
const send = (game, event, ...args) => game.userEvent("host", event, args);
function turn(role, action, hand = [], city = []) {
    const {game, messages} = playingRoom();
    const {room, state} = game;
    room.characterInGame = [...room.characterInGame, "9_3"];
    room.characterInGame[Number(role[0]) - 1] = role;
    room.characterFace = [];
    room.currentCharacter = role;
    room.turnId = 10;
    room.buildDistricts = 3;
    room.playerDistricts[0] = cards(...city);
    room.playerGold[0] = 20;
    room.playerHand[0] = hand.length;
    room.playerCharacter[0] = [role];
    state.characterRoles = {[role]: 0};
    state.currentIndCharacter = Number(role[0]);
    Object.assign(state.players[0], {action, hand: cards(...hand), character: [role]});
    messages.length = 0;
    return {game, messages};
}

// Finish the draft through the normal handler, controlling which ranks will be skipped.
function finishDraft(game, roles) {
    game.room.currentPlayer = 0;
    game.state.players[0].action = "choose";
    game.state.characterDeck = [roles[0], "unused"];
    roles.slice(1).forEach((role, index) => {
        game.state.characterRoles[role] = index + 1;
        game.state.players[index + 1].character = [role];
        game.room.playerCharacter[index + 1] = [0];
    });
    send(game, "take-character", 0);
}

test("the Collector publishes the result immediately, keeps it until called and clears it even on a skip", () => {
    for (const assignment of ["chosen", "face-up", "face-down"]) {
        const skipped = assignment !== "chosen";
        const {game, messages} = turn("7_4", "collector-search");
        game.state.districtDeck = cards("museum", "park");
        send(game, "collector-search", "special", 9);
        assert.deepEqual(game.room.roleHistory, {});
        send(game, "collector-search", "special", 10);
        send(game, "collector-search", "special", 10);
        const packet = messages.find(m => m.event === "state" && m.target.has("spectator"));
        const instant = structuredClone(packet.data.roleHistory["7_4"]);
        assert.equal(instant.round, game.room.roundNumber);
        assert.deepEqual(instant.actions, [{type: "collect", cards: 2}]);
        assert.doesNotMatch(JSON.stringify(instant), /museum|park|special|basis/);
        send(game, "take-resources", "coins");
        const history = structuredClone(game.room.roleHistory["7_4"]);
        assert.deepEqual(history.actions, [...instant.actions, {type: "resource", gold: 2, cards: 0}]);
        send(game, "end-turn");
        assert.equal(game.room.phase, 1);
        assert.equal(game.room.roundNumber, history.round + 1);
        assert.deepEqual(game.room.roleHistory["7_4"], history);

        const restored = createRoom().game;
        const legacy = save(game);
        legacy.room.roleHistory["7_4"].actions[0].basis = "special";
        restored.setSnapshot(legacy);
        restored.room.characterFace = assignment === "face-up" ? ["7_4"] : [];
        finishDraft(restored, skipped ? ["6_1", "8_1"] : ["6_1", "7_4", "8_1"]);
        assert.equal(restored.room.currentCharacter, "6_1");
        assert.deepEqual(restored.room.roleHistory["7_4"], history);
        assert.equal(restored.room.skippedRoles["7_4"], undefined);
        send(restored, "take-resources", "coins");
        send(restored, "end-turn");
        assert.equal(restored.room.currentCharacter, skipped ? "8_1" : "7_4");
        assert.equal(restored.room.roleHistory["7_4"], undefined);
        assert.equal(restored.room.skippedRoles["7_4"], assignment === "face-down" ? restored.room.roundNumber : undefined);
        restored.clearTurnTimer();
    }
});

test("the Assassin's target only gains a skip mark at round end for a face-down discard", () => {
    for (const assignment of ["face-up", "face-down", "chosen", "removed"]) {
        const chosen = assignment === "chosen" || assignment === "removed";
        const {game} = turn("1_1", "assassin-action");
        const {state, room} = game;
        if (assignment === "face-up") room.characterFace = ["3_1"];
        if (chosen) {
            state.characterRoles["3_1"] = 1;
            state.players[1].character = ["3_1"];
            room.playerCharacter[1] = [0];
        }
        state.characterRoles["5_1"] = 2;
        state.players[2].character = ["5_1"];
        room.playerCharacter[2] = [0];
        send(game, "kill-character", "3_1");
        send(game, "take-resources", "coins");
        send(game, "end-turn");
        assert.equal(room.currentCharacter, "5_1");
        assert.deepEqual(room.skippedRoles, {"2_1": room.roundNumber, "4_1": room.roundNumber});
        const restored = createRoom().game;
        restored.setSnapshot(save(game));
        assert.deepEqual(restored.room.skippedRoles, room.skippedRoles);
        if (assignment === "removed") delete restored.state.characterRoles["3_1"];
        restored.userEvent("player-2", "take-resources", ["coins"]);
        restored.userEvent("player-2", "end-turn", []);
        assert.equal(restored.room.roundNumber, room.roundNumber + 1);
        assert.equal(restored.room.skippedRoles["3_1"], assignment === "face-down" ? room.roundNumber : undefined);
        assert.equal(restored.room.skippedRoles["9_3"], room.roundNumber);
        finishDraft(restored, ["3_1", "5_1"]);
        assert.equal(restored.room.skippedRoles["3_1"], undefined);
        restored.clearTurnTimer();
    }
});

test("only the 15 roles with color income get an income row", () => {
    const roles = Object.keys(setup.characterNames).filter(setup.hasColorIncome);
    assert.deepEqual(roles, ["4_1","4_2","4_3","4_4","5_1","5_2","5_3","5_4","6_1","6_3","6_4","8_1","8_2","8_3","8_4"]);
});

test("double income counts toward the total without a separate line in current or restored history", () => {
    for (const [role, type] of [["4_1", "sloboda"], ["5_1", "papal_residence"], ["6_1", "exchange"], ["8_1", "citadel"]]) {
        const {game} = turn(role, null, [], [type, "school_of_magic"]);
        game.room.incomeAction = true;
        send(game, "take-income", game.room.turnId);
        const history = game.room.roleHistory[role];
        assert.deepEqual(history.actions, [{type: "income", gold: 3, cards: 0, points: 0}]);
        assert.deepEqual(history.districts, [{district: "school_of_magic"}]);
        const legacy = save(game);
        legacy.room.roleHistory[role].districts.push({district: type, doubleIncome: true});
        const restored = createRoom().game;
        restored.setSnapshot(legacy);
        assert.deepEqual(restored.room.roleHistory[role], history);
    }
});

test("the basic card resource is only recorded after confirmation, separate from the ability and income", () => {
    const {game} = turn("6_1", null, [], ["tavern", "market"]);
    game.room.incomeAction = true;
    game.state.districtDeck = cards("temple", "castle");
    send(game, "take-resources", "card");
    assert.deepEqual(game.room.roleHistory, {});
    send(game, "take-card", 0);
    send(game, "take-resources", "coins");
    send(game, "take-income", game.room.turnId);
    const history = game.room.roleHistory["6_1"];
    assert.deepEqual(history.actions, [
        {type: "resource", gold: 0, cards: 1},
        {type: "income", gold: 2, cards: 0, points: 0}
    ]);
    assert.doesNotMatch(JSON.stringify(history), /temple|castle/);
});

test("the Puppeteer's face-down predictions reveal in place, even in reverse order after reconnect", () => {
    const {game, messages} = turn("1_4", "puppeteer-action");
    for (const [slot, role] of [[1, "4_1"], [2, "5_1"]]) {
        game.state.characterRoles[role] = slot;
        game.state.players[slot].character = [role];
        game.room.playerCharacter[slot] = [0];
    }
    const predictions = game => game.room.roleHistory["1_4"].actions.filter(entry =>
        ["prediction", "hit", "miss"].includes(entry.type));
    send(game, "puppeteer-swap", 10, [1, 2]);
    send(game, "puppeteer-guess", 10, 1, "5_1");
    assert.deepEqual(predictions(game), [{type: "prediction", target: {slot: 1, user: "player-1"}}]);
    send(game, "puppeteer-guess", 10, 2, "6_1");
    const pending = structuredClone(predictions(game));
    assert.deepEqual(pending[1], {type: "prediction", target: {slot: 2, user: "player-2"}});
    const publicPacket = messages.findLast(m => m.event === "state" && m.target.has("spectator"));
    assert.doesNotMatch(JSON.stringify(publicPacket.data.roleHistory), /5_1|6_1/);

    send(game, "take-resources", "coins");
    send(game, "end-turn");
    const miss = {...pending[1], type: "miss", roles: ["6_1"], gold: 0};
    assert.deepEqual(predictions(game), [pending[0], miss]);
    const restored = createRoom().game;
    restored.setSnapshot(save(game));
    restored.userEvent("player-2", "take-resources", ["coins"]);
    restored.userEvent("player-2", "end-turn", []);
    assert.deepEqual(predictions(restored), [{...pending[0], type: "hit", roles: ["5_1"], gold: 1}, miss]);
    restored.clearTurnTimer();
});

test("the resource row counts only cards kept from the Library after the Bandit's share", () => {
    const {game} = turn("7_1", null, [], ["library", "observatory"]);
    game.room.banditShareSlot = 0;
    game.state.banditRecipient = 1;
    game.state.districtDeck = cards("temple", "castle", "market");
    send(game, "take-resources", "card");
    assert.deepEqual(game.room.roleHistory["7_1"].actions, [{type: "resource", gold: 0, cards: 2}]);
});

test("construction records actual payments separately, including a framework mirror and only taxes paid", () => {
    const {game} = turn("7_1", null, ["manor", "mirror_hall", "market"], ["framework"]);
    game.room.playerGold[0] = 6;
    game.state.players[0].hand[0].buildDiscount = 1;
    game.room.playerDistricts[1] = cards("castle");
    send(game, "build", 8);
    send(game, "framework-action", 1, 0, game.room.stateRevision - 1, 1, 0);
    assert.deepEqual(game.room.roleHistory, {});
    send(game, "build", 0);
    send(game, "framework-action", 0, 0, game.room.stateRevision, 1, 0);
    send(game, "build", 0);
    const history = game.room.roleHistory["7_1"];
    assert.deepEqual(history.builds, [
        {district: "manor", paid: 2, tax: 1},
        {district: "castle", paid: 0, framework: true, tax: 1},
        {district: "market", paid: 2}
    ]);
    assert.deepEqual(history.districts, [{district: "mirror_hall", result: "castle"}]);
    assert.deepEqual(history.actions, [
        {type: "additional-build", district: "castle"}, {type: "additional-build", district: "market"}
    ]);
    assert.equal(game.room.playerGold[0], 0);
    assert.equal(game.room.tax, 2);
});

test("the Wizard reveals the taken card only on a successful build", () => {
    const {game} = turn("3_2", "wizard-player-action");
    game.state.players[1].hand = cards("manor", "church");
    game.room.playerHand[1] = 2;
    send(game, "wizard-choose-player", 1);
    send(game, "wizard-choose-card", 0);
    const history = game.room.roleHistory["3_2"];
    game.room.playerGold[0] = 0;
    send(game, "build", 0);
    assert.doesNotMatch(JSON.stringify(history), /manor|church/);
    game.room.playerGold[0] = 4;
    send(game, "build", 0);
    assert.equal(history.actions.find(action => action.type === "wizard-take").district, "manor");
    assert.doesNotMatch(JSON.stringify(history), /church/);
});

test("the Stable does not consume the normal build before a role's extra build", () => {
    for (const role of ["3_3", "7_1", "7_3"]) {
        const {game} = turn(role, null, ["stable", "castle", "temple"]);
        for (let i = 0; i < 3; i++) send(game, "build", 0);
        assert.deepEqual(game.room.roleHistory[role].actions, [{type: "additional-build", district: "temple"}]);
    }
});

test("the Den and Cardinal report the builder's own gold, without exposing the cards used to pay", () => {
    const {game} = turn("6_2", null, ["den_of_thieves", "palace", "manor"], ["factory"]);
    send(game, "build-den-of-thieves", [1, 2], 0);
    const den = game.room.roleHistory["6_2"];
    assert.deepEqual(den.builds, [{district: "den_of_thieves", paid: 3, tax: 1}]);
    assert.equal(den.districts.find(d => d.district === "den_of_thieves").cards, -2);
    assert.doesNotMatch(JSON.stringify(den), /palace|manor/);
    const {game: cardinal} = turn("5_3", "cardinal-action", ["castle", "palace", "manor"]);
    cardinal.room.playerGold[0] = cardinal.room.playerGold[1] = 2;
    send(cardinal, "cardinal-sell", 1, 0, [1, 2]);
    const sale = cardinal.room.roleHistory["5_3"];
    assert.deepEqual(sale.builds, [{district: "castle", paid: 2}]);
    assert.equal(sale.actions[0].sent, 2);
    assert.equal(sale.actions[0].district, "castle");
    assert.doesNotMatch(JSON.stringify(sale), /palace|manor/);
});

test("district activations and end bonuses stay on the same turn without private choices", () => {
    const {game} = turn("7_1", null, ["manor", "palace", "church"],
        ["flea_market", "laboratory", "forgery", "divination_tower", "conspirators_house", "arsenal", "poor_house", "park"]);
    game.state.districtDeck = cards("castle", "market", "harbor", "cathedral");
    game.room.playerDistricts[1] = cards("old_chest");
    send(game, "flea-market-action", 0, 0);
    send(game, "flea-market-action", 0, 0);
    send(game, "laboratory-action", 0, 1);
    send(game, "divination-tower-action", 3);
    send(game, "district-peek-close");
    send(game, "conspirators-house-action", 4, "5_1");
    send(game, "forgery-action", 2);
    send(game, "arsenal-destroy", 1, 0, 5);
    const history = game.room.roleHistory["7_1"];
    assert.deepEqual(history.districts.map(d => d.district), ["flea_market", "laboratory", "divination_tower",
        "conspirators_house", "forgery", "arsenal", "old_chest"]);
    assert.equal(history.districts[0].exchanged, 1);
    assert.equal(history.districts[1].gold, 2);
    assert.equal(history.districts[4].cards, 3);
    assert.equal(history.districts[5].result, "old_chest");
    assert.equal(history.districts[6].target.slot, 1);
    game.room.tookResource = true;
    game.room.playerGold[0] = game.room.playerHand[0] = 0;
    game.state.players[0].hand = [];
    game.state.districtDeck = cards("manor", "market");
    send(game, "end-turn");
    const effects = game.room.roleHistory["7_1"].districts;
    assert.equal(effects.at(-2).district, "poor_house");
    assert.equal(effects.at(-2).gold, 1);
    assert.equal(effects.at(-1).district, "park");
    assert.equal(effects.at(-1).cards, 2);
    assert.doesNotMatch(JSON.stringify(effects), /5_1|manor|"market"|palace|church|castle|harbor|cathedral/);
});

test("a confiscation after reconnect records the refund and taxpayer on the build and the Magistrate's own action", () => {
    const {game} = turn("1_3", "magistrate-action");
    game.state.players[1].character = ["4_1"];
    game.state.characterRoles["4_1"] = 1;
    game.room.playerCharacter[1] = [0];
    game.state.players[1].hand = cards("manor");
    game.room.playerHand[1] = 1;
    game.room.playerGold[1] = 4;
    send(game, "magistrate-character", "4_1", "invalid", "2_1");
    assert.deepEqual(game.room.roleHistory, {});
    send(game, "magistrate-character", "4_1", "5_1", "2_1");
    const marks = game.room.roleHistory["1_3"].actions[0];
    assert.deepEqual(marks, {type: "warrants", roles: ["2_1", "4_1", "5_1"]});
    send(game, "take-resources", "coins");
    send(game, "end-turn");
    game.userEvent("player-1", "build", [0]);
    assert.deepEqual(game.room.roleHistory["4_1"].builds, [{district: "manor", paid: 3}]);
    const restored = createRoom().game;
    restored.setSnapshot(save(game));
    send(restored, "magistrate-open", "yes");
    const history = restored.room.roleHistory;
    assert.deepEqual(history["4_1"].builds, [{district: "manor", paid: 3, refund: 3, tax: 1, taxPayer: "1_3"}]);
    assert.deepEqual(history["1_3"].actions[0], marks);
    assert.deepEqual(history["1_3"].actions.at(-1), {type: "confiscate", district: "manor", roles: ["4_1"], tax: 1});
    assert.equal(restored.room.tax, 1);
    assert.equal(restored.room.playerGold[0], game.room.playerGold[0] - 1);
    restored.clearTurnTimer();

    for (const scenario of ["empty", "no-collector", "declined"]) {
        const replay = createRoom().game;
        replay.setSnapshot(save(game));
        if (scenario === "empty") replay.room.playerGold[0] = 0;
        if (scenario === "no-collector") replay.room.characterInGame[8] = "9_1";
        send(replay, "magistrate-open", scenario === "declined" ? "no" : "yes");
        const confiscated = replay.room.roleHistory["1_3"].actions.find(action => action.type === "confiscate");
        assert.equal(!!confiscated, scenario !== "declined");
        assert.equal(confiscated?.tax, undefined);
        assert.equal(replay.room.tax, scenario === "declined" ? 1 : 0);
        replay.clearTurnTimer();
    }
});

test("rank eight keeps the existing visualization and restores it from old snapshots", () => {
    const {game} = turn("8_1", "warlord-action");
    game.room.playerDistricts[1] = cards("prison");
    send(game, "destroy", 1, 0);
    const original = game.room.rankEightAction;
    assert.equal(original.targetCharacter, null);
    assert.deepEqual(game.room.roleHistory["8_1"].rankEight, original);
    const legacy = save(game);
    delete legacy.room.roleHistory;
    const restored = createRoom().game;
    restored.setSnapshot(legacy);
    assert.deepEqual(restored.room.roleHistory["8_1"].rankEight, original);
    game.room.tookResource = true;
    send(game, "end-turn");
    assert.equal(game.room.rankEightAction, null);
    assert.deepEqual(game.room.roleHistory["8_1"].rankEight, original);
    restored.clearTurnTimer();
});

function witchTurn(role, assigned = true) {
    const {game} = turn("1_2", "witch-action");
    game.room.characterInGame[Number(role[0]) - 1] = role;
    if (assigned) {
        game.state.characterRoles[role] = 1;
        game.state.players[1].character = [role];
        game.room.playerCharacter[1] = [0];
    }
    send(game, "bewitch-character", role);
    send(game, "take-resources", "coins");
    return game;
}

test("the Witch keeps her resource and the stolen ability, the target keeps their identity and resource", () => {
    const game = witchTurn("7_4");
    game.room.playerDistricts[1] = cards("gold_mine");
    game.state.districtDeck = cards("museum", "park");
    send(game, "end-turn");
    assert.equal(game.room.roleHistory["7_4"].stolen, true);
    game.userEvent("player-1", "take-resources", ["coins"]);
    send(game, "collector-search", "special", game.room.turnId);
    const history = game.room.roleHistory;
    assert.deepEqual(history["1_2"].actions, [
        {type: "bewitch", roles: ["7_4"]}, {type: "resource", gold: 2, cards: 0}, {type: "collect", cards: 2}
    ]);
    assert.equal(history["7_4"].actorSlot, 1);
    assert.deepEqual(history["7_4"].actions, [{type: "resource", gold: 3, cards: 0}]);
    assert.deepEqual(history["1_2"].districts, []);
});

test("the Witch's Alchemist build, tax, Forge and refund survive the next draft", () => {
    const game = witchTurn("6_2");
    game.state.players[0].hand = cards("manor");
    game.room.playerHand[0] = 1;
    game.room.playerDistricts[0] = cards("forgery");
    send(game, "end-turn");
    game.userEvent("player-1", "take-resources", ["coins"]);
    send(game, "build", 0);
    send(game, "forgery-action", 0);
    send(game, "end-turn");
    assert.equal(game.room.phase, 1);
    const restored = createRoom().game;
    restored.setSnapshot(save(game));
    const witch = restored.room.roleHistory["1_2"], victim = restored.room.roleHistory["6_2"];
    assert.equal(victim.stolen, true);
    assert.deepEqual(victim.actions, [{type: "resource", gold: 2, cards: 0}]);
    assert.deepEqual(victim.builds, []);
    assert.deepEqual(witch.builds, [{district: "manor", paid: 3, tax: 1}]);
    assert.equal(witch.districts[0].district, "forgery");
    assert.deepEqual(witch.actions.at(-1), {type: "refund", gold: 3});
});

test("a discarded target becomes a miss only once its rank has been skipped", () => {
    const game = witchTurn("6_2", false);
    game.state.characterRoles["3_1"] = 1;
    game.state.players[1].character = ["3_1"];
    game.room.playerCharacter[1] = [0];
    send(game, "end-turn");
    assert.equal(game.room.currentCharacter, "3_1");
    assert.equal(game.room.roleHistory["1_2"].actions[0].missed, undefined);
    game.userEvent("player-1", "take-resources", ["coins"]);
    game.userEvent("player-1", "end-turn", []);
    assert.equal(game.room.phase, 1);
    assert.equal(game.room.roleHistory["1_2"].actions[0].missed, true);
    assert.equal(game.room.roleHistory["6_2"], undefined);
});

test("delayed theft follows the Witch across a restore", () => {
    const game = witchTurn("2_1");
    game.state.characterRoles["4_1"] = 2;
    game.state.players[2].character = ["4_1"];
    game.room.playerCharacter[2] = [0];
    game.room.playerGold[2] = 4;
    send(game, "end-turn");
    game.userEvent("player-1", "take-resources", ["coins"]);
    send(game, "rob-character", "4_1");
    const restored = createRoom().game;
    restored.setSnapshot(save(game));
    send(restored, "end-turn");
    assert.deepEqual(restored.room.roleHistory["1_2"].actions.at(-1), {type: "robbed", roles: ["4_1"], gold: 4});
    assert.equal(restored.room.roleHistory["2_1"].actions.length, 1);
});

test("borrowed rank eight and income stay on the Witch when reloading both old and new histories", () => {
    const game = witchTurn("8_1");
    game.room.playerDistricts[0] = cards("prison");
    game.room.playerDistricts[1] = cards("market");
    send(game, "end-turn");
    game.userEvent("player-1", "take-resources", ["coins"]);
    send(game, "take-income", game.room.turnId);
    send(game, "destroy", 1, 0);
    const current = save(game);
    const {roleHistory} = current.room;
    assert.equal(roleHistory["1_2"].rankEight.role, "8_1");
    assert.equal(roleHistory["8_1"].rankEight, undefined);
    assert.equal(roleHistory["1_2"].actions.at(-1).type, "income");
    const legacy = save(game);
    const witch = legacy.room.roleHistory["1_2"], victim = legacy.room.roleHistory["8_1"];
    victim.actions[0].target = {user: victim.actor, slot: victim.actorSlot};
    victim.actions.push(witch.actions.pop());
    Object.assign(victim, {byWitch: true, actor: witch.actor, actorSlot: witch.actorSlot, rankEight: witch.rankEight});
    delete victim.stolen;
    delete witch.rankEight;
    for (const snapshot of [legacy, current]) {
        const restored = createRoom().game;
        restored.setSnapshot(snapshot);
        assert.deepEqual(save(restored).room.roleHistory, roleHistory);
    }
});

test("a Winery bonus is recorded once on the owner's revealed role, never on a hidden one", () => {
    const {game} = turn("8_1", null, [], ["winery"]);
    game.room.playerDistricts[0][0].wineAge = 4;
    game.room.playerDistricts[1] = [{...district("winery"), wineAge: 4}];
    game.room.playerCharacter[1] = [0];
    game.room.tookResource = true;
    send(game, "end-turn");
    assert.deepEqual(Object.keys(game.room.roleHistory), ["8_1"]);
    assert.deepEqual(game.room.roleHistory["8_1"].districts, [{district: "winery", points: 3}]);
});

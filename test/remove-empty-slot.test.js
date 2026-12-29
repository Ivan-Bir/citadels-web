"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const setup = require("../public/setup");
const {createRoom, chars, timer, district} = require("../test-support/game.cjs");

function table(t, {roles = chars, seats = [0, 1, 2, 3, 4], assignments = roles.slice(0, seats.length)} = {}) {
    const {game, messages} = createRoom(seats.length);
    t.after(() => game.clearTurnTimer());
    const {room, state} = game;
    room.playerSlots = Array.from({length: 8}, (_, i) => seats.includes(i) ? (i === 0 ? "host" : "p" + i) : null);
    game.userEvent("host", "start-game", [roles, setup.getDefaultSetup(seats.length).districts.unique, null, timer]);
    assert.equal(room.phase, 1);
    const actor = seats[0];
    Object.assign(room, {phase: 2, currentPlayer: actor, currentCharacter: assignments[0], tookResource: true, king: actor});
    state.characterRoles = {};
    state.currentIndCharacter = roles.indexOf(room.currentCharacter) + 1;
    seats.forEach((slot, i) => {
        const role = assignments[i];
        state.characterRoles[role] = slot;
        Object.assign(state.players[slot], {action: null, character: [role], choose: null});
        room.playerCharacter[slot] = [i === 0 ? role : 0];
    });
    return {game, room, state, messages};
}

const vacate = (game, slot) => game.userEvent("host", "remove-player", [game.room.playerSlots[slot]]);
const remove = (game, slot, revision = game.room.stateRevision, user = "host") =>
    game.userEvent(user, "remove-empty-slot", [slot, revision]);

test("a vacancy retains its game until the host confirms removal with a current revision", t => {
    const {game, room, state} = table(t, {seats: [0, 2, 4, 5, 7]});
    const slot = 2;
    const hand = [...state.players[slot].hand];
    room.king = slot;
    const museum = district("museum"), nested = district("museum"), exhibit = district("temple"), chest = district("old_chest");
    museum.exposition = [nested];
    nested.exposition = [exhibit];
    room.playerDistricts[slot] = [museum, chest];
    const score = room.playerScore[slot] = 88;
    game.userLeft(room.playerSlots[slot]);
    remove(game, slot);
    assert.equal(room.playerScore[slot], score);
    vacate(game, slot);
    const stale = room.stateRevision;
    game.userEvent("host", "toggle-lock", []);
    game.userEvent("replacement", "players-join", [slot]);
    vacate(game, slot);
    remove(game, slot, stale);
    remove(game, slot, room.stateRevision, "replacement");
    remove(game, 1);
    room.ender = 0;
    remove(game, slot);
    assert.equal(room.playerScore[slot], score);
    room.ender = null;
    const revision = room.stateRevision;
    remove(game, slot, revision);
    assert.deepEqual(Object.keys(state.players).map(Number), [0, 4, 5, 7]);
    assert.equal(room.king, 4);
    assert.equal(room.playerScore[slot], 0);
    for (const field of ["playerGold", "playerCharacter", "playerDistricts", "playerHand", "playerScoreDetails"])
        assert.equal(Object.hasOwn(room[field], slot), false);
    assert.equal(state.playersCount, 4);
    assert.deepEqual(new Set(state.districtDiscard), new Set([...hand, chest, museum, nested, exhibit]));
    assert.equal(state.districtDiscard.length, hand.length + 4);
    assert.equal(room.districtDiscardCount, state.districtDiscard.length);
    assert.equal(museum.exposition, undefined);
    assert.equal(nested.exposition, undefined);
    remove(game, slot, revision);
    game.userEvent("replacement", "players-join", [slot]);
    assert.equal(room.playerSlots[slot], null);
    vacate(game, 5);
    remove(game, 5);
    assert.ok(state.players[5]);

    const restored = createRoom().game;
    t.after(() => restored.clearTurnTimer());
    restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
    restored.userJoin({userId: "replacement", userName: "replacement"});
    assert.equal(restored.room.spectators.has("replacement"), true);
    restored.userEvent("replacement", "players-join", [slot]);
    assert.equal(restored.room.playerSlots[slot], null);
    assert.equal(restored.room.playerScore[slot], 0);
    assert.equal(restored.state.playersCount, 4);
    assert.equal(restored.state.districtDiscard.length, hand.length + 4);
});

test("draft and all Theater exchanges block removal, even with paused timers", t => {
    const {game, room, state} = table(t);
    vacate(game, 3);
    room.timersPaused = true;
    for (const phase of [1, 1.5]) {
        room.phase = phase;
        assert.ok(setup.canShowSlotRemoval(room, 3));
        assert.equal(setup.getSlotRemovalBlock(room, 3), "Нельзя удалить слот, пока идет выбор персонажей");
        remove(game, 3);
        assert.ok(state.players[3]);
    }
    room.phase = 2;
    remove(game, 3);
    assert.equal(state.players[3], undefined);
});

test("the last turn pays its normal end effects, then the first draft of four uses four seats", t => {
    const {game, room, state} = table(t, {assignments: ["8_1", "2_1", "3_1", "4_1", "5_1"]});
    const park = district("park"), drawn = [district("church"), district("temple")];
    state.players[0].hand = [];
    room.playerDistricts[0] = [park];
    state.districtDeck = drawn.slice();
    const round = room.roundNumber;
    vacate(game, 0);
    remove(game, 0);
    assert.equal(room.phase, 1);
    assert.equal(room.roundNumber, round + 1);
    assert.equal(room.currentPlayer, 1);
    assert.equal(room.characterFace.length, 2);
    assert.equal(state.discarded.length, 1);
    assert.deepEqual(state.districtDiscard, [...drawn, park]);
    for (let i = 0; i < 4; i++) {
        assert.ok(state.players[room.currentPlayer]);
        game.userEvent(room.playerSlots[room.currentPlayer], "take-character", [0]);
    }
    assert.equal(room.phase, 2);
    assert.equal(state.draftOrder.length, 4);
});

for (const [role, select, finish, reason] of [
    ["2_3", "spy-choose-player", "spy-cards-end", "Шпион"],
    ["3_2", "wizard-choose-player", "wizard-choose-card", "Волшебник"]
]) test(reason + " blocks removal only of the hand being viewed", t => {
    const roles = [...chars];
    roles[Number(role[0]) - 1] = role;
    const {game, room, state} = table(t, {roles, assignments: [role, "4_1", "5_1", "6_1", "7_1"]});
    state.players[0].action = role === "2_3" ? "spy-action" : "wizard-player-action";
    game.userEvent("host", select, [2, 5]);
    assert.equal(room.phase, 3);
    vacate(game, 2);
    assert.match(setup.getSlotRemovalBlock(room, 2), new RegExp(reason));
    assert.equal(setup.getSlotRemovalBlock(room, 1), null);
    remove(game, 2);
    assert.ok(state.players[2]);
    game.userEvent("host", finish, [0]);
    remove(game, 2);
    assert.equal(state.players[2], undefined);
});

test("the Seer's entire distribution locks all vacancies until the final card is returned", t => {
    const roles = [...chars];
    roles[2] = "3_3";
    const {game, room, state} = table(t, {roles, assignments: ["3_3", "4_1", "5_1", "6_1", "7_1"]});
    state.players[0].action = "seer-action";
    game.userEvent("host", "seer-action", []);
    vacate(game, 1);
    game.userEvent("host", "seer-return", [0]);
    assert.equal(room.seerReturnSlot, 2);
    assert.match(setup.getSlotRemovalBlock(room, 1), /Провидица/);
    remove(game, 1);
    assert.ok(state.players[1]);
    for (let i = 0; i < 3; i++) game.userEvent("host", "seer-return", [0]);
    remove(game, 1);
    assert.equal(state.players[1], undefined);
});

test("removing the Bandit lifts an already active shield as well as both resource claims", t => {
    const roles = [...chars];
    roles[1] = "2_4";
    const {game, room, state} = table(t, {roles, assignments: ["3_1", "2_4", "4_1", "5_1", "6_1"]});
    state.banditRecipient = 1;
    room.banditMarks = {tribute: "6_1", share: "3_1"};
    room.banditShareSlot = 0;
    vacate(game, 1);
    remove(game, 1);
    assert.deepEqual(room.banditMarks, {});
    assert.equal(state.banditRecipient, null);
    assert.equal(setup.getRankEightProtection(room, 0), null);
    room.tookResource = false;
    const gold = room.playerGold[0];
    game.userEvent("host", "take-resources", ["coins"]);
    assert.equal(room.playerGold[0], gold + 2);
});

test("deleting an unrevealed Emperor skips his reveal, the Witch's possession and the crown action", t => {
    const roles = [...chars];
    roles[0] = "1_2";
    roles[3] = "4_2";
    const {game, room, state, messages} = table(t, {roles, assignments: ["3_1", "4_2", "1_2", "5_1", "8_1"]});
    room.witched = "4_2";
    room.witchedstate = 2;
    room.blackmailed = ["4_2"];
    room.king = 4;
    vacate(game, 1);
    messages.length = 0;
    remove(game, 1);
    game.userEvent("host", "end-turn", []);
    assert.equal(room.currentCharacter, "5_1");
    assert.equal(room.king, 4);
    assert.equal(room.witchedstate, 2);
    assert.equal(state.characterRoles["4_2"], undefined);
    assert.equal(messages.filter(m => m.event === "state").some(m => m.data.currentCharacter === "4_2"), false);
});

test("removing the Witch during her victim's resource choice restores the victim's own ability", t => {
    const roles = [...chars];
    roles[0] = "1_2";
    const {game, room, state} = table(t, {roles, assignments: ["3_1", "1_2", "4_1", "5_1", "6_1"]});
    Object.assign(room, {witched: "3_1", witchedstate: 2, tookResource: false, buildDistricts: -1});
    game.userEvent("host", "take-resources", ["card"]);
    const choices = state.players[0].choose.slice();
    vacate(game, 1);
    remove(game, 1);
    assert.equal(room.witched, null);
    assert.equal(room.phase, 3);
    assert.deepEqual(state.players[0].choose, choices);
    game.userEvent("host", "take-card", [0]);
    assert.equal(room.currentPlayer, 0);
    assert.equal(state.players[0].action, "magician-action");
    assert.equal(room.buildDistricts, 1);
});

test("four remaining players keep the Queen and she scores for her new neighbor", t => {
    const roles = [...chars, "9_2"];
    const {game, room, state} = table(t, {roles, assignments: ["8_1", "4_1", "5_1", "9_2", "6_1"]});
    const previousGold = room.playerGold[3];
    vacate(game, 2);
    remove(game, 2);
    game.userEvent("host", "end-turn", []);
    assert.equal(room.currentCharacter, "9_2");
    assert.equal(room.playerGold[3], previousGold + 3);
    assert.equal(room.characterInGame.length, 9);
    room.ender = 4;
    room.tookResource = true;
    game.userEvent(room.playerSlots[3], "end-turn", []);
    assert.equal(room.phase, 0);
    assert.equal(room.winnerPlayers.includes(2), false);
    assert.equal(state.players[2], undefined);
});

test("a removed Magistrate declines the pending warrant and the builder continues the same turn", t => {
    const roles = [...chars];
    roles[0] = "1_3";
    const {game, room, state} = table(t, {roles, assignments: ["3_1", "1_3", "4_1", "5_1", "6_1"]});
    Object.assign(room, {currentPlayer: 1, targetSlot: 0, magistrated: ["3_1", "4_1", "5_1"]});
    state.players[1].action = "magistrate-open";
    state.trueMagistrated = "3_1";
    state.magistrateAction = {cost: 1, action: "magician-action", wasComplete: false};
    room.playerDistricts[0] = [district("temple")];
    const turn = room.turnId;
    vacate(game, 1);
    remove(game, 1);
    assert.deepEqual(room.magistrated, []);
    assert.equal(state.trueMagistrated, null);
    assert.equal(state.players[1], undefined);
    assert.equal(room.currentPlayer, 0);
    assert.equal(room.turnId, turn);
    assert.equal(state.players[0].action, "magician-action");
    assert.equal(room.playerDistricts[0][0].type, "temple");
});

for (const responder of ["magistrate-open", "blackmailed-open"]) {
    test(responder + " keeps its target seat until the responder decides", t => {
        const roles = [...chars], role = responder === "magistrate-open" ? "1_3" : "2_2";
        roles[Number(role[0]) - 1] = role;
        const {game, state, room} = table(t, {roles, assignments: ["3_1", role, "4_1", "5_1", "6_1"]});
        Object.assign(room, {currentPlayer: 1, targetSlot: 0});
        state.players[1].action = responder;
        if (responder === "magistrate-open") {
            room.magistrated = ["3_1"];
            state.magistrateAction = {cost: 1, action: "magician-action", wasComplete: false};
            room.playerDistricts[0] = [district("temple")];
        } else room.blackmailed = ["3_1"];
        vacate(game, 0);
        assert.ok(setup.getSlotRemovalBlock(room, 0));
        remove(game, 0);
        assert.ok(state.players[0]);
        assert.equal(state.players[1].action, responder);
        game.userEvent(room.playerSlots[1], responder, ["no"]);
        assert.equal(setup.getSlotRemovalBlock(room, 0), null);
        remove(game, 0);
        assert.equal(state.players[0], undefined);
    });
}

test("a removed Blackmailer releases the threatened player without payment", t => {
    const roles = [...chars];
    roles[1] = "2_2";
    const {game, room, state} = table(t, {roles, assignments: ["3_1", "2_2", "4_1", "5_1", "6_1"]});
    room.blackmailed = ["3_1", "5_1"];
    state.trueBlackmailed = "3_1";
    state.players[0].action = "blackmailed-response";
    const gold = room.playerGold[0];
    vacate(game, 1);
    remove(game, 1);
    assert.deepEqual(room.blackmailed, []);
    assert.equal(state.trueBlackmailed, null);
    assert.equal(state.players[0].action, "magician-action");
    assert.equal(room.playerGold[0], gold);
    assert.equal(room.currentPlayer, 0);
});

test("eight participants may shrink to four, even when all four vacancies already exist", t => {
    const roles = [...chars, "9_1"];
    const {game, state, room} = table(t, {roles, seats: [0,1,2,3,4,5,6,7]});
    for (const slot of [2, 3, 5, 6]) vacate(game, slot);
    for (const slot of [2, 3, 5, 6]) {
        assert.equal(setup.canShowSlotRemoval(room, slot), true);
        remove(game, slot);
    }
    assert.equal(state.playersCount, 4);
    assert.deepEqual(Object.keys(room.playerCharacter), ["0", "1", "4", "7"]);
    vacate(game, 7);
    assert.equal(setup.canShowSlotRemoval(room, 7), false);
});

test("a Shaman's target stays at the table until the card exchange is complete", t => {
    const roles = [...chars];
    roles[2] = "3_4";
    const {game, state, room} = table(t, {roles, assignments: ["3_4", "4_1", "5_1", "6_1", "7_1"]});
    state.players[0].action = "shaman-target";
    vacate(game, 1);
    vacate(game, 2);
    const assertLocked = action => {
        assert.equal(state.players[0].action, action);
        assert.match(setup.getSlotRemovalBlock(room, 1), /Шаман/);
        assert.equal(setup.getSlotRemovalBlock(room, 2), null);
        const revision = room.stateRevision;
        remove(game, 1);
        assert.equal(room.stateRevision, revision);
        assert.ok(state.players[1]);
        assert.equal(room.targetSlot, 1);
    };
    game.userEvent("host", "shaman-target", [1, room.turnId]);
    assertLocked("shaman-card");
    game.userEvent("host", "shaman-card", [1, room.turnId]);
    assertLocked("shaman-return");
    const [kept, gift] = state.players[0].choose;
    game.userEvent("host", "shaman-return", [1, room.turnId]);
    assertLocked("shaman-keep");
    assert.equal(state.players[1].hand.at(-1), gift);
    game.userEvent("host", "shaman-keep", [0, room.turnId]);
    assert.equal(setup.getSlotRemovalBlock(room, 1), null);
    remove(game, 1);
    assert.equal(state.players[1], undefined);
    assert.equal(state.players[0].hand.at(-1), kept);
    assert.ok(state.districtDiscard.includes(gift));
});

test("both predictions pay two in a five-player round even after a seat is removed", t => {
    const roles = [...chars];
    roles[0] = "1_4";
    const {game, state, room} = table(t, {roles, assignments: ["1_4", "3_1", "4_1", "5_1", "6_1"]});
    state.players[0].puppeteerGuesses = [];
    state.players[0].action = "puppeteer-predict";
    room.puppeteerMarks = [{slot: 1}, {slot: 2}];
    game.userEvent("host", "puppeteer-guess", [room.turnId, 1, "3_1"]);
    game.userEvent("host", "puppeteer-guess", [room.turnId, 2, "4_1"]);
    const gold = room.playerGold[0];
    game.userEvent("host", "end-turn", []);
    assert.equal(room.playerGold[0], gold + 2);
    vacate(game, 1);
    remove(game, 1);
    assert.equal(room.currentCharacter, "4_1");
    assert.equal(room.playerGold[0], gold + 4);
    assert.deepEqual(room.puppeteerMarks.map(mark => mark.slot), [2]);
});

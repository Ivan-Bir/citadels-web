"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {playingRoom, createRoom, district} = require("../test-support/game.cjs");

const cards = (...types) => types.map(district);
const types = hand => hand.map(card => card.type);
const emit = (game, user, event, ...args) => game.userEvent(user, event, args);
const roleChoice = (game, user, event, choice) => emit(game, user, event, choice, game.room.turnId);
const privateState = (messages, user) => messages.findLast(m => m.target === user && m.event === "player-state")?.data;

function roleTurn(role, {deck = [], discard = [], actorHand = [], targetHand = [], city = [], blackmail = false} = {}) {
    const result = playingRoom();
    const {game} = result, {room, state} = game;
    const rank = Number(role[0]);
    room.characterInGame = room.characterInGame.slice();
    room.characterInGame[rank - 1] = role;
    room.currentCharacter = room.characterInGame[rank - 2];
    state.currentIndCharacter = rank - 1;
    room.tookResource = true;
    if (blackmail) room.blackmailed = [role];
    state.characterRoles = {[role]: 0, [room.characterInGame[rank]]: 1};
    state.players[0].character = [role];
    state.players[1].character = [room.characterInGame[rank]];
    state.players[0].hand = cards(...actorHand);
    state.players[1].hand = cards(...targetHand);
    state.players[2].hand = [];
    room.playerHand[0] = actorHand.length;
    room.playerHand[1] = targetHand.length;
    room.playerHand[2] = 0;
    room.playerDistricts[0] = cards(...city);
    state.districtDeck = cards(...deck);
    state.districtDiscard = cards(...discard);
    emit(game, "host", "end-turn");
    assert.equal(room.currentCharacter, role);
    return result;
}

test("Wizard inspection and theft publish seats and signed counts, and close the private preview", () => {
    const {game, messages} = roleTurn("3_2", {targetHand: ["temple", "church"]});
    emit(game, "host", "wizard-choose-player", 1);
    for (const index of [-1, 2, "0"]) emit(game, "host", "wizard-choose-card", index);
    assert.equal(game.room.phase, 3);
    emit(game, "host", "wizard-choose-card", 0);
    emit(game, "host", "wizard-choose-card", 0);
    const packets = messages.filter(m => m.event === "state");
    assert.deepEqual(packets.flatMap(m => m.data.roleEffects || []), [
        {type: "wizard-look", slot: 0, character: "3_2", targetSlot: 1},
        {type: "wizard-take", slot: 0, character: "3_2", targetSlot: 1}
    ]);
    assert.deepEqual(packets.flatMap(m => m.data.payoutReceipts || []).map(r => [r.slot, r.cards]), [[0, 1], [1, -1]]);
    assert.equal(privateState(messages, "host").choose, null);
    assert.equal(game.getSnapshot().room.roleEffects, undefined);
});

test("a card discarded through the Laboratory loses the Wizard's extra build when drawn by the King", () => {
    const {game, messages} = roleTurn("3_2", {targetHand: ["temple", "market"], city: ["laboratory"]});
    const temple = game.state.players[1].hand[0];
    game.room.playerGold[1] = 8;
    emit(game, "host", "wizard-choose-player", 1);
    emit(game, "host", "wizard-choose-card", 0);
    assert.equal(privateState(messages, "host").hand[0].wizard, true);
    emit(game, "host", "laboratory-action", 0, 0);
    assert.equal(game.state.districtDiscard[0], temple);
    assert.deepEqual(temple, district("temple"));
    emit(game, "host", "take-resources", "coins");
    emit(game, "host", "end-turn");

    assert.equal(game.room.currentCharacter, "4_1");
    emit(game, "player-1", "take-resources", "card");
    emit(game, "player-1", "take-card", 0);
    assert.equal(game.state.players[1].hand[1], temple);
    assert.deepEqual(privateState(messages, "player-1").hand, cards("market", "temple"));
    emit(game, "player-1", "build", 0);
    assert.equal(game.room.buildDistricts, 0);
    emit(game, "player-1", "build", 0);
    assert.deepEqual(types(game.room.playerDistricts[1]), ["market"]);
    assert.deepEqual(game.state.players[1].hand, cards("temple"));
});

test("the Flea Market immediately recycles a stolen card with its discount but without the Wizard's privilege", () => {
    const {game} = roleTurn("3_2", {targetHand: ["manor"], city: ["flea_market"]});
    const manor = game.state.players[1].hand[0];
    manor.buildDiscount = 1;
    emit(game, "host", "wizard-choose-player", 1);
    emit(game, "host", "wizard-choose-card", 0);
    assert.equal(manor.wizard, true);
    emit(game, "host", "flea-market-action", 0, 0);
    assert.equal(game.state.players[0].hand[0], manor);
    assert.deepEqual(manor, {...district("manor"), buildDiscount: 1});
});

test("restoring old piles clears stale effects and preserves the Wizard's current theft", () => {
    const {game} = roleTurn("3_2", {targetHand: ["church"]});
    emit(game, "host", "wizard-choose-player", 1);
    emit(game, "host", "wizard-choose-card", 0);
    const snapshot = JSON.parse(JSON.stringify(game.getSnapshot()));
    snapshot.state.districtDeck = [{...district("temple"), wizard: true, buildDiscount: 1}];
    snapshot.state.districtDiscard = [{...district("market"), wizard: true, instanceId: "district-90"}];
    const restored = createRoom().game;
    restored.setSnapshot(snapshot);
    assert.deepEqual(restored.state.districtDeck, [{...district("temple"), buildDiscount: 1}]);
    assert.deepEqual(restored.state.districtDiscard, cards("market"));
    assert.equal(restored.state.nextDistrictId, 90);
    assert.equal(restored.state.players[0].hand[0].wizard, true);
});

test("Seer deals a single card per nonempty hand and credits each manual or forced return exactly once", () => {
    const {game, messages} = roleTurn("3_3", {targetHand: ["temple", "church"]});
    game.state.players[2].hand = cards("market");
    game.room.playerHand[2] = 1;
    game.state.players[3].hand = [];
    game.room.playerHand[3] = 0;
    emit(game, "host", "seer-action");
    emit(game, "host", "seer-return", 99);
    assert.equal(game.room.seerReturnSlot, 1);
    emit(game, "host", "seer-return", 0);
    emit(game, "host", "remove-player", "host");
    emit(game, "host", "skip-empty-turn", 0, game.room.stateRevision);
    const packets = messages.filter(m => m.event === "state");
    assert.deepEqual(packets.flatMap(m => m.data.roleEffects || []), [
        {type: "seer-draw", slot: 0, character: "3_3", targetSlot: 1},
        {type: "seer-draw", slot: 0, character: "3_3", targetSlot: 2},
        {type: "seer-return", slot: 0, character: "3_3", targetSlot: 1},
        {type: "seer-return", slot: 0, character: "3_3", targetSlot: 2}
    ]);
    assert.deepEqual(packets.flatMap(m => m.data.payoutReceipts || []).map(r => [r.slot, r.cards]), [[1, 1], [2, 1]]);
    assert.equal(privateState(messages, "player-2").hand.length, 1);
});

test("the Shaman can inspect one opponent with cards and only the Shaman receives that hand", () => {
    const {game, messages} = roleTurn("3_4", {targetHand: ["temple", "church"]});
    for (const [user, target] of [["player-1", 1], ["host", 0], ["host", 2], ["host", "1"]])
        roleChoice(game, user, "shaman-target", target);
    assert.equal(game.room.phase, 2);
    messages.length = 0;
    roleChoice(game, "host", "shaman-target", 1);
    assert.equal(game.room.targetSlot, 1);
    assert.equal(game.room.phase, 3);
    assert.deepEqual(types(privateState(messages, "host").choose), ["temple", "church"]);
    for (const message of messages.filter(m => m.target !== "host"))
        assert.doesNotMatch(JSON.stringify(message.data), /"temple"|"church"/);
    emit(game, "host", "take-card", 0);
    assert.equal(game.room.phase, 3);
    assert.equal(game.room.playerHand[1], 2);
});

test("the Shaman returns the Temple, keeps a different card and leaves the rest on top in order", () => {
    const {game, messages} = roleTurn("3_4", {targetHand: ["manor", "quarry"], deck: ["market", "temple", "prison", "castle"]});
    roleChoice(game, "host", "shaman-target", 1);
    roleChoice(game, "player-1", "shaman-card", 0);
    roleChoice(game, "host", "shaman-card", 2);
    assert.equal(game.room.districtDeckCount, 4);
    messages.length = 0;
    roleChoice(game, "host", "shaman-card", 1);
    assert.deepEqual(types(privateState(messages, "host").choose), ["quarry", "market", "temple", "prison"]);
    assert.deepEqual(types(privateState(messages, "player-1").hand), ["manor"]);
    assert.doesNotMatch(JSON.stringify(privateState(messages, "host")), /"manor"/);
    for (const message of messages.filter(m => m.target !== "host"))
        assert.doesNotMatch(JSON.stringify(message.data), /"quarry"|"market"|"temple"|"prison"/);
    emit(game, "host", "take-card", 0);
    messages.length = 0;
    roleChoice(game, "host", "shaman-return", 2);
    assert.equal(game.room.phase, 3);
    const recipient = privateState(messages, "player-1");
    assert.deepEqual(types(recipient.hand), ["manor", "temple"]);
    assert.equal(recipient.shamanGiftIndex, 1);
    assert.equal(recipient.shamanForbiddenKind, 5);
    assert.deepEqual(messages.filter(m => m.event === "state").flatMap(m => m.data.roleEffects || []),
        [{type: "shaman-return", slot: 0, character: "3_4", targetSlot: 1}]);
    assert.equal(game.room.playerHand[1], 2);
    assert.deepEqual(types(privateState(messages, "host").choose), ["quarry", "market", "prison"]);
    assert.deepEqual(types(privateState(messages, "host").hand), []);
    roleChoice(game, "host", "shaman-return", 1);
    roleChoice(game, "host", "shaman-keep", 3);
    assert.equal(game.room.phase, 3);
    roleChoice(game, "host", "shaman-keep", 1);
    assert.equal(game.room.phase, 2);
    assert.deepEqual(messages.flatMap(m => m.data?.payoutReceipts || []).filter(r => r.role === "3_4"),
        [{slot: 0, character: "3_4", role: "3_4", gold: 0, cards: 1}]);
    assert.equal(game.room.targetSlot, null);
    assert.deepEqual(types(privateState(messages, "host").hand), ["market"]);
    assert.deepEqual(types(privateState(messages, "player-1").hand), ["manor", "temple"]);
    assert.equal(privateState(messages, "player-1").shamanForbiddenKind, 5);
    for (const message of messages.filter(m => m.event === "state"))
        assert.doesNotMatch(JSON.stringify(message.data), /shamanForbiddenKind|"temple"|"quarry"|"prison"/);
    roleChoice(game, "host", "shaman-target", 1);
    roleChoice(game, "host", "shaman-keep", 3);
    emit(game, "host", "take-resources", "card");
    assert.deepEqual(types(privateState(messages, "host").choose), ["quarry", "prison"]);
});

test("a returned original card closes its color for both recipient turns and the ban expires at the next draft", () => {
    const {game, messages} = roleTurn("3_4", {targetHand: ["temple"]});
    game.state.characterRoles["5_1"] = 1;
    game.state.players[1].character.push("5_1");
    roleChoice(game, "host", "shaman-target", 1);
    roleChoice(game, "host", "shaman-card", 0);
    roleChoice(game, "host", "shaman-return", 0);
    assert.ok(!messages.flatMap(m => m.data?.payoutReceipts || []).some(r => r.role === "3_4"));
    assert.equal(game.room.phase, 2);
    assert.deepEqual(types(privateState(messages, "host").hand), []);
    emit(game, "host", "take-resources", "coins");
    emit(game, "host", "end-turn");
    for (const role of ["4_1", "5_1"]) {
        assert.equal(game.room.currentCharacter, role);
        assert.equal(privateState(messages, "player-1").shamanForbiddenKind, 5);
        emit(game, "player-1", "take-resources", "coins");
        emit(game, "player-1", "build", 0);
        assert.deepEqual(game.room.playerDistricts[1], []);
        emit(game, "player-1", "end-turn");
    }
    assert.equal(game.room.phase, 1);
    assert.equal(privateState(messages, "player-1").shamanForbiddenKind, undefined);
});

test("an old pending return is delivered once and the Shaman resumes with only the remaining cards", () => {
    const {game} = roleTurn("3_4", {targetHand: ["temple"], deck: ["market", "church", "prison"]});
    roleChoice(game, "host", "shaman-target", 1);
    roleChoice(game, "host", "shaman-card", 0);
    let snapshot = JSON.parse(JSON.stringify(game.getSnapshot()));
    snapshot.state.players[0].action = "shaman-keep";
    snapshot.state.players[0].shamanReturnIndex = 1;
    for (let load = 0; load < 2; load++) {
        const {game: restored, messages} = createRoom();
        restored.setSnapshot(snapshot);
        for (const user of ["host", "player-1", "spectator"]) restored.userJoin({userId: user, userName: user});
        assert.deepEqual(types(privateState(messages, "host").choose), ["temple", "church", "prison"]);
        assert.deepEqual(types(privateState(messages, "player-1").hand), ["market"]);
        assert.equal(privateState(messages, "player-1").shamanGiftIndex, 0);
        assert.equal(privateState(messages, "player-1").shamanForbiddenKind, 6);
        assert.deepEqual(privateState(messages, "spectator"), {});
        snapshot = JSON.parse(JSON.stringify(restored.getSnapshot()));
        roleChoice(restored, "host", "shaman-keep", 1);
        assert.deepEqual(types(privateState(messages, "host").hand), ["church"]);
        assert.equal(restored.room.playerHand[1], 1);
        emit(restored, "host", "take-resources", "card");
        assert.deepEqual(types(privateState(messages, "host").choose), ["temple", "prison"]);
    }
});

test("the Shaman fills a short row from discard and bans colorless districts when returning the Stone Bridge", () => {
    const {game, messages} = roleTurn("3_4", {targetHand: ["market"], deck: ["church"], discard: ["stone_bridge"]});
    roleChoice(game, "host", "shaman-target", 1);
    roleChoice(game, "host", "shaman-card", 0);
    assert.deepEqual(types(privateState(messages, "host").choose), ["market", "church", "stone_bridge"]);
    roleChoice(game, "host", "shaman-return", 2);
    roleChoice(game, "host", "shaman-keep", 0);
    assert.deepEqual(types(privateState(messages, "player-1").hand), ["stone_bridge"]);
    assert.equal(privateState(messages, "player-1").shamanForbiddenKind, 0);
    emit(game, "host", "take-resources", "card");
    assert.deepEqual(types(privateState(messages, "host").choose), ["church"]);
});

test("the Stone Bridge ban survives restoration, blocks both recipient turns and expires at the next draft", () => {
    let {game, messages} = roleTurn("3_4", {targetHand: ["stone_bridge", "temple"]});
    game.state.characterRoles["5_1"] = 1;
    game.state.players[1].character.push("5_1");
    game.room.playerGold[1] = 20;
    roleChoice(game, "host", "shaman-target", 1);
    roleChoice(game, "host", "shaman-card", 0);
    roleChoice(game, "host", "shaman-return", 0);
    assert.equal(privateState(messages, "player-1").shamanForbiddenKind, 0);
    const snapshot = JSON.parse(JSON.stringify(game.getSnapshot()));
    ({game, messages} = createRoom());
    game.setSnapshot(snapshot);
    for (const user of ["host", "player-1", "spectator"]) game.userJoin({userId: user, userName: user});
    emit(game, "host", "take-resources", "coins");
    emit(game, "host", "end-turn");
    for (const role of ["4_1", "5_1"]) {
        assert.equal(game.room.currentCharacter, role);
        assert.equal(privateState(messages, "player-1").shamanForbiddenKind, 0);
        emit(game, "player-1", "take-resources", "coins");
        const gold = game.room.playerGold[1], city = types(game.room.playerDistricts[1]);
        const bridge = game.state.players[1].hand.findIndex(card => card.type === "stone_bridge");
        emit(game, "player-1", "build", bridge);
        assert.equal(game.room.playerGold[1], gold);
        assert.deepEqual(types(game.room.playerDistricts[1]), city);
        assert.equal(game.state.players[1].hand[bridge].type, "stone_bridge");
        if (role === "4_1") {
            emit(game, "player-1", "build", game.state.players[1].hand.findIndex(card => card.type === "temple"));
            assert.deepEqual(types(game.room.playerDistricts[1]), ["temple"]);
        }
        emit(game, "player-1", "end-turn");
    }
    assert.equal(game.room.phase, 1);
    assert.equal(privateState(messages, "player-1").shamanForbiddenKind, undefined);
});

for (const step of ["viewing hand", "one card", "two cards", "four cards", "return selected"]) {
    for (const decision of ["host skip", "expired snapshot"]) {
        test("a Shaman " + decision + " while " + step + " conserves cards and keeps the unclaimed order", async t => {
            const stock = step === "one card" ? [] : step === "two cards" ? ["church"] : ["church", "quarry", "prison"];
            const row = ["market", ...stock];
            const original = roleTurn("3_4", {targetHand: ["market", "cathedral"], deck: stock});
            let game = original.game, messages = original.messages;
            roleChoice(game, "host", "shaman-target", 1);
            if (step !== "viewing hand") roleChoice(game, "host", "shaman-card", 0);
            if (step === "return selected") roleChoice(game, "host", "shaman-return", 2);
            if (decision === "expired snapshot") {
                game.room.timerSettings.enabled = true;
                emit(game, "host", "toggle-timers-pause");
                emit(game, "host", "toggle-timers-pause");
                const snapshot = JSON.parse(JSON.stringify(game.getSnapshot()));
                game.clearTurnTimer();
                snapshot.room.timer.endsAt = Date.now() - 100;
                const restored = createRoom();
                game = restored.game;
                messages = restored.messages;
                t.after(() => game.clearTurnTimer());
                game.setSnapshot(snapshot);
                await new Promise(resolve => setTimeout(resolve, 20));
            } else {
                emit(game, "host", "remove-player", "host");
                emit(game, "host", "skip-empty-turn", 0, game.room.stateRevision);
            }
            assert.equal(game.room.currentCharacter, "4_1");
            assert.equal(game.room.targetSlot, null);
            if (game.room.playerSlots[0] === null) {
                emit(game, "host", "toggle-lock");
                emit(game, "host", "players-join", 0);
            }
            for (const user of ["host", "player-1", "spectator"]) game.userJoin({userId: user, userName: user});
            const actor = privateState(messages, "host"), recipient = privateState(messages, "player-1");
            assert.equal(actor.choose, null);
            assert.deepEqual(privateState(messages, "spectator"), {});
            assert.equal(game.room.districtDiscardCount, 0);
            if (step === "viewing hand") {
                assert.deepEqual(types(actor.hand), []);
                assert.deepEqual(types(recipient.hand), ["market", "cathedral"]);
                assert.equal(recipient.shamanForbiddenKind, undefined);
                assert.equal(game.room.districtDeckCount, stock.length);
            } else {
                const returned = recipient.hand.at(-1);
                assert.equal(recipient.hand.length, 2);
                assert.equal(recipient.hand[0].type, "cathedral");
                if (step === "return selected") assert.equal(returned.type, "quarry");
                assert.equal(recipient.shamanForbiddenKind, returned.kind);
                assert.equal(actor.hand.length, row.length > 1 ? 1 : 0);
                const assigned = [returned.type, ...types(actor.hand)];
                assert.equal(new Set(assigned).size, assigned.length);
                assert.ok(assigned.every(id => row.includes(id)));
                const remainder = row.filter(id => !assigned.includes(id));
                assert.equal(game.room.districtDeckCount, remainder.length);
                if (remainder.length) {
                    emit(game, "player-1", "take-resources", "card");
                    assert.deepEqual(types(privateState(messages, "player-1").choose), remainder);
                }
            }
        });
    }
}

test("the Collector publishes the actual card gain once for every search basis", () => {
    for (const basis of ["hand", "city", "special"]) {
        for (const count of [0, 1, 2]) {
            const deck = (basis === "special" ? ["museum", "keep"] : ["temple", "market"]).slice(0, count);
            const {game, messages} = roleTurn("7_4", {deck});
            messages.length = 0;
            roleChoice(game, "host", "collector-search", basis);
            roleChoice(game, "host", "collector-search", basis);
            game.userJoin({userId: "host", userName: "Host"});
            const gains = messages.filter(m => m.event === "state" && m.data.abilityGain).map(m => m.data.abilityGain);
            assert.deepEqual(gains, count ? [{slot: 0, turnId: game.room.turnId, character: "7_4", role: "7_4", gold: 0, cards: count}] : [], basis + ": " + count);
            assert.equal(game.room.playerHand[0], count);
            assert.equal(game.getSnapshot().room.abilityGain, undefined);
        }
    }
});

test("the Collector gain follows the Witch portrait and excludes the Bandit's share", () => {
    for (const witch of [false, true]) {
        for (const bandit of [false, true]) {
            const {game, messages} = roleTurn("7_4", {deck: ["temple", "market"]});
            const slot = witch ? 1 : 0, user = witch ? "player-1" : "host";
            if (witch) {
                Object.assign(game.room, {witched: "7_4", witchedstate: 2});
                game.state.characterRoles["1_2"] = 1;
                game.state.players[1].character = ["1_2"];
                game.room.playerCharacter[1] = ["1_2"];
                emit(game, "host", "take-resources", "coins");
                assert.equal(game.room.currentPlayer, 1);
                assert.equal(game.state.players[1].action, "collector-search");
            }
            if (bandit) {
                game.room.banditShareSlot = slot;
                game.state.banditRecipient = 2;
            }
            messages.length = 0;
            roleChoice(game, user, "collector-search", "hand");
            const packets = messages.filter(m => m.event === "state");
            assert.deepEqual(packets.filter(m => m.data.abilityGain).map(m => m.data.abilityGain), [{
                slot, turnId: game.room.turnId, character: witch ? "1_2" : "7_4", role: "7_4", gold: 0, cards: bandit ? 1 : 2
            }]);
            assert.equal(game.room.playerHand[slot], bandit ? 1 : 2);
            assert.deepEqual(packets.flatMap(m => m.data.payoutReceipts || []).map(r => [r.slot, r.cards]), bandit ? [[2, 1]] : []);
        }
    }
});

test("the Collector searches by hand before resources, keeps skipped cards private and leaves them in order", () => {
    const {game, messages} = roleTurn("7_4", {
        actorHand: ["temple", "castle", "quarry"], deck: ["market", "docks", "palace", "prison"]
    });
    roleChoice(game, "player-1", "collector-search", "hand");
    roleChoice(game, "host", "collector-search", "deck");
    assert.equal(game.room.districtDeckCount, 4);
    messages.length = 0;
    roleChoice(game, "host", "collector-search", "hand");
    assert.deepEqual(types(privateState(messages, "host")?.hand || []), ["temple", "castle", "quarry", "market", "prison"]);
    assert.ok(messages.every(m => !JSON.stringify(m.data).includes('"docks"') && !JSON.stringify(m.data).includes('"palace"')));
    assert.equal(game.room.tookResource, false);
    roleChoice(game, "host", "collector-search", "city");
    assert.equal(game.room.playerHand[0], 5);
    emit(game, "host", "take-resources", "card");
    assert.deepEqual(types(privateState(messages, "host").choose), ["docks", "palace"]);
});

test("the Collector takes the first two special districts even when specials are already in hand and city", () => {
    const {game, messages} = roleTurn("7_4", {actorHand: ["museum"], city: ["quarry"],
        deck: ["stone_bridge", "park", "temple", "laboratory", "forgery"], discard: ["keep"]});
    messages.length = 0;
    roleChoice(game, "host", "collector-search", "special");
    assert.deepEqual(types(privateState(messages, "host").hand), ["museum", "park", "laboratory"]);
    assert.deepEqual(types(game.state.districtDeck), ["stone_bridge", "temple", "forgery"]);
    assert.deepEqual(types(game.state.districtDiscard), ["keep"]);
    assert.ok(messages.every(m => !JSON.stringify(m.data).includes('"stone_bridge"')));
    roleChoice(game, "host", "collector-search", "city");
    assert.equal(game.room.playerHand[0], 3);
});

test("the special-only search continues into the discard and spends the ability even if fewer than two exist", () => {
    for (const [deck, discard, expected] of [
        [["market", "park"], ["museum"], ["park", "museum"]],
        [["market"], ["stone_bridge", "museum"], ["museum"]],
        [["market", "stone_bridge"], ["temple"], []]
    ]) {
        const {game, messages} = roleTurn("7_4", {deck, discard});
        roleChoice(game, "host", "collector-search", "special");
        assert.deepEqual(types(privateState(messages, "host").hand), expected);
        assert.equal(game.room.playerHand[0], expected.length);
        assert.equal(game.state.players[0].action, null);
        assert.equal(game.room.districtDiscardCount, 0);
        assert.equal(game.room.districtDeckCount, deck.length + discard.length - expected.length);
    }
});

test("the Collector searches by city after resources and takes two of one missing type before touching discard", () => {
    const {game, messages} = roleTurn("7_4", {
        city: ["castle", "church", "quarry"], deck: ["temple", "market", "docks", "cathedral"], discard: ["prison"]
    });
    emit(game, "host", "take-resources", "coins");
    roleChoice(game, "host", "collector-search", "city");
    assert.deepEqual(types(privateState(messages, "host").hand), ["market", "docks"]);
    assert.equal(game.room.districtDiscardCount, 1);
    emit(game, "host", "end-turn");
    emit(game, "player-1", "take-resources", "card");
    assert.deepEqual(types(privateState(messages, "player-1").choose), ["temple", "cathedral"]);
});

for (const [discard, added] of [[["docks", "watchtower"], ["market", "watchtower"]], [["docks"], ["market"]], [[], ["market"]]]) {
    test("the Collector fills from remaining missing types in discard " + JSON.stringify(discard), () => {
        const {game, messages} = roleTurn("7_4", {city: ["palace", "church", "quarry"],
            deck: ["castle", "market", "temple"], discard});
        roleChoice(game, "host", "collector-search", "city");
        assert.deepEqual(types(privateState(messages, "host").hand), added);
        assert.equal(game.room.districtDiscardCount, 0);
        emit(game, "host", "take-resources", "card");
        assert.deepEqual(types(privateState(messages, "host").choose), ["castle", "temple"]);
    });
}

test("after completing the set the Collector prefers a different type for the free card in the current deck", () => {
    for (const [deck, expected] of [
        [["quarry", "museum", "temple"], ["quarry", "temple"]],
        [["quarry", "museum"], ["quarry", "museum"]]
    ]) {
        const {game, messages} = roleTurn("7_4", {city: ["palace", "temple", "market", "barracks"], deck, discard: ["church"]});
        roleChoice(game, "host", "collector-search", "city");
        assert.deepEqual(types(privateState(messages, "host").hand), expected);
        assert.equal(game.room.districtDiscardCount, 1);
    }
});

for (const [basis, deck, discard, expected] of [
    [["palace", "temple", "market", "barracks", "quarry"], ["market", "docks", "stone_bridge"], [], ["market", "stone_bridge"]],
    [["palace", "temple", "market", "barracks"], ["stone_bridge", "quarry"], [], ["quarry", "stone_bridge"]],
    [["palace", "temple", "market", "barracks"], ["stone_bridge", "church"], ["quarry"], ["quarry", "stone_bridge"]]
]) {
    test("with a complete collection, a free draw can include a Bridge from " + JSON.stringify(deck), () => {
        const {game, messages} = roleTurn("7_4", {city: basis, deck, discard});
        roleChoice(game, "host", "collector-search", "city");
        assert.deepEqual(types(privateState(messages, "host").hand), expected);
    });
}

test("the Collector's search waits for the blackmail response", () => {
    const {game, messages} = roleTurn("7_4", {deck: ["market", "quarry"], blackmail: true});
    game.state.characterRoles["2_2"] = 2;
    roleChoice(game, "host", "collector-search", "city");
    emit(game, "host", "take-resources", "coins");
    roleChoice(game, "host", "collector-search", "city");
    assert.equal(game.room.playerHand[0], 0);
    emit(game, "host", "blackmailed-response", "no");
    roleChoice(game, "player-2", "collector-search", "city");
    assert.equal(game.room.playerHand[2], 0);
    emit(game, "player-2", "blackmailed-open", "no");
    roleChoice(game, "host", "collector-search", "city");
    assert.deepEqual(types(privateState(messages, "host").hand), ["market", "quarry"]);
});

test("aborting the game closes the Shaman's access to the opponent's hand", () => {
    const {game, messages} = roleTurn("3_4", {targetHand: ["temple", "castle"]});
    roleChoice(game, "host", "shaman-target", 1);
    emit(game, "host", "abort-game");
    game.userJoin({userId: "host", userName: "Host"});
    assert.doesNotMatch(JSON.stringify(privateState(messages, "host")), /"temple"|"castle"/);
    assert.deepEqual(types(privateState(messages, "player-1").hand), ["temple", "castle"]);
});

test("a delayed request from a former turn cannot choose any Shaman step or perform a Collector search", () => {
    const {game} = roleTurn("3_4", {targetHand: ["temple"], deck: ["quarry", "market"]});
    for (const [command, index] of [["shaman-target", 1], ["shaman-card", 0], ["shaman-return", 2], ["shaman-keep", 0]]) {
        const before = JSON.stringify(game.getSnapshot());
        game.userEvent("host", command, [index, game.room.turnId - 1]);
        assert.equal(JSON.stringify(game.getSnapshot()), before, command);
        game.userEvent("host", command, [index, game.room.turnId]);
        assert.notEqual(JSON.stringify(game.getSnapshot()), before, command);
    }
    const {game: collector} = roleTurn("7_4", {deck: ["temple", "quarry"]});
    collector.userEvent("host", "collector-search", ["hand", collector.room.turnId - 1]);
    assert.equal(collector.room.playerHand[0], 0);
    collector.userEvent("host", "collector-search", ["hand", collector.room.turnId]);
    assert.equal(collector.room.playerHand[0], 2);
});

test("only the recipient sees which physical copy the Shaman returned, even after reconnecting or changing their hand", () => {
    const {game} = roleTurn("3_4", {targetHand: ["temple", "temple", "market"]});
    game.room.playerDistricts[1] = cards("museum");
    roleChoice(game, "host", "shaman-target", 1);
    roleChoice(game, "host", "shaman-card", 0);
    roleChoice(game, "host", "shaman-return", 0);
    const saved = JSON.parse(JSON.stringify(game.getSnapshot()));
    const {game: restored, messages} = createRoom();
    restored.setSnapshot(saved);
    for (const user of ["host", "player-1", "spectator"]) restored.userJoin({userId: user, userName: user});
    assert.deepEqual(types(privateState(messages, "player-1").hand), ["temple", "market", "temple"]);
    assert.equal(privateState(messages, "player-1").shamanGiftIndex, 2);
    assert.doesNotMatch(JSON.stringify(messages.filter(m => m.target !== "player-1")), /shamanGift/);
    emit(restored, "host", "take-resources", "coins");
    emit(restored, "host", "end-turn");
    emit(restored, "player-1", "build", 1);
    assert.equal(privateState(messages, "player-1").shamanGiftIndex, 1);
    emit(restored, "player-1", "museum-action", 1, 0);
    const recipient = privateState(messages, "player-1");
    assert.deepEqual(types(recipient.hand), ["temple"]);
    assert.equal(recipient.shamanGiftIndex, undefined);
    assert.equal(recipient.shamanForbiddenKind, 5);
    assert.equal(restored.getSnapshot().state.shamanGiftPosition, undefined);
    assert.doesNotMatch(JSON.stringify(messages.filter(m => m.event === "state")), /shamanGift/);
});

test("immediately redrawing a Shaman gift clears its marker but keeps the player's color restriction", () => {
    const {game, messages} = roleTurn("3_4", {targetHand: ["temple"]});
    game.room.playerDistricts[1] = cards("flea_market");
    roleChoice(game, "host", "shaman-target", 1);
    roleChoice(game, "host", "shaman-card", 0);
    roleChoice(game, "host", "shaman-return", 0);
    assert.equal(privateState(messages, "player-1").shamanGiftIndex, 0);
    emit(game, "host", "take-resources", "coins");
    emit(game, "host", "end-turn");
    emit(game, "player-1", "flea-market-action", 0, 0);

    const recipient = privateState(messages, "player-1");
    assert.deepEqual(recipient.hand, cards("temple"));
    assert.equal(recipient.shamanGiftIndex, undefined);
    assert.equal(recipient.shamanForbiddenKind, 5);
    assert.equal(game.getSnapshot().state.shamanGiftPosition, undefined);
});

test("legacy snapshots recover a Shaman gift only while its position is still known", () => {
    const {game} = roleTurn("3_4", {targetHand: ["temple", "temple"]});
    const snapshot = JSON.parse(JSON.stringify(game.getSnapshot()));
    snapshot.state.players[1].shamanReceived = "temple";
    for (const role of ["3_4", "4_1"]) {
        const {game: restored, messages} = createRoom();
        snapshot.room.currentCharacter = role;
        restored.setSnapshot(JSON.parse(JSON.stringify(snapshot)));
        restored.userJoin({userId: "player-1", userName: "Player"});
        assert.equal(privateState(messages, "player-1").shamanGiftIndex, role === "3_4" ? 1 : undefined);
    }
});

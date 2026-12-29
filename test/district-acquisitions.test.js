"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const setup = require("../public/setup");
const {createRoom, playingRoom, district, chars, timer} = require("../test-support/game.cjs");

function actingRoom(action, rules = {}) {
    const result = playingRoom({rules});
    const {game} = result;
    game.state.characterRoles = {};
    for (const slot of [0, 1, 2, 3]) {
        game.state.players[slot].hand = [];
        game.state.players[slot].action = null;
        game.room.playerHand[slot] = 0;
        game.room.playerGold[slot] = 20;
        game.room.playerDistricts[slot] = [];
    }
    game.state.players[0].action = action;
    game.room.ender = null;
    result.messages.length = 0;
    return result;
}
const snapshot = game => JSON.stringify(game.getSnapshot());

test("all four rank-eight roles can target the Keep and cannot target either neighbor", () => {
    for (const [role, action, event] of [
        ["8_1", "warlord-action", "destroy"], ["8_2", "diplomat-action", "exchange-districts"],
        ["8_3", "marshal-action", "seize-district"], ["8_4", "strategist-action", "strategist-return"]
    ]) {
        const {game} = actingRoom(action);
        const city = ["market", "keep", "temple", "tavern"].map(district);
        game.room.currentCharacter = role;
        game.room.playerDistricts[0] = [district("church"), district("manor")];
        game.room.playerDistricts[1] = city;
        const target = index => {
            const args = event === "exchange-districts" ? [1, 1, index] : [1, index];
            if (event === "strategist-return") args.push(game.room.stateRevision);
            game.userEvent("host", event, args);
        };
        const before = snapshot(game);
        for (const index of [0, 2]) {
            target(index);
            assert.equal(snapshot(game), before, role + " targeted neighbor " + index);
            assert.equal(game.room.rankEightAction, null);
        }
        target(1);
        assert.equal(game.state.players[0].action, null, role);
        assert.ok(!city.some(card => card.type === "keep"), role);
        assert.ok(city.every((_, index) => !setup.getKeepProtection(city, index)), role);
        if (event === "exchange-districts" || event === "seize-district") {
            const destination = game.room.playerDistricts[0];
            const index = destination.findIndex(card => card.type === "keep");
            assert.ok(index > 0, role);
            assert.ok(setup.getKeepProtection(destination, index - 1), role);
        }
        game.clearTurnTimer();
    }
});

test("the Diplomat cannot offer either neighbor of their own Keep", () => {
    const {game} = actingRoom("diplomat-action");
    game.room.playerDistricts[0] = ["market", "keep", "temple", "manor"].map(district);
    game.room.playerDistricts[1] = [district("church")];
    const before = snapshot(game);
    for (const index of [0, 2]) {
        game.userEvent("host", "exchange-districts", [index, 1, 0]);
        assert.equal(snapshot(game), before);
    }
    game.userEvent("host", "exchange-districts", [3, 1, 0]);
    assert.equal(game.room.playerDistricts[1][0].type, "manor");
    game.clearTurnTimer();
});

test("the Marshal can seize the Judicial Chamber during its building ban once it is unprotected", () => {
    const {game} = actingRoom("marshal-action");
    game.room.currentCharacter = "8_3";
    game.room.buildingBan = true;
    const chamber = {...district("judicial_chamber"), judicialUsed: true, instanceId: "district-99"};
    game.state.pendingBuildingBans = [{ownerSlot: 1, sourceId: chamber.instanceId, round: game.room.roundNumber}];
    game.room.playerDistricts[1] = [district("keep"), chamber];
    const before = snapshot(game);
    game.userEvent("host", "seize-district", [1, 1]);
    assert.equal(snapshot(game), before);
    game.room.playerDistricts[1].shift();
    game.userEvent("host", "seize-district", [1, 0]);
    assert.equal(game.room.playerDistricts[0][0].type, "judicial_chamber");
    assert.equal(game.room.playerGold[0], 17);
    assert.equal(game.room.playerGold[1], 23);
    assert.equal(game.room.buildingBan, true);
    game.clearTurnTimer();
});

test("rank eight publishes only the affected public positions once per successful action", () => {
    for (const [role, action, event, type, from, to] of [
        ["8_1", "warlord-action", "destroy", "destroy", [[1, 1]], [null]],
        ["8_2", "diplomat-action", "exchange-districts", "exchange", [[0, 0], [1, 1]], [[1, 1], [0, 0]]],
        ["8_3", "marshal-action", "seize-district", "seize", [[1, 1]], [[0, 1]]],
        ["8_4", "strategist-action", "strategist-return", "return", [[1, 1]], [[1]]]
    ]) {
        const {game, messages} = actingRoom(action);
        game.room.currentCharacter = role;
        game.room.playerDistricts[0] = [district("market")];
        game.room.playerDistricts[1] = [district("manor"), district("temple")];
        const args = type === "exchange" ? [0, 1, 1] : [1, 1];
        if (type === "return") args.push(game.room.stateRevision);
        game.userEvent("host", event, args);
        game.userEvent("host", event, args);
        const signals = messages.filter(m => m.event === "state" && m.data.cityAction);
        assert.equal(signals.length, 1, type);
        const signal = signals[0].data.cityAction;
        assert.equal(signal.type, type);
        assert.ok(signals[0].target.has("spectator"));
        assert.deepEqual(signal.moves.map(m => [m.from.slot, m.from.index]), from);
        assert.deepEqual(signal.moves.map(m => m.to ? Object.values(m.to) : null), to);
        assert.ok(signal.moves.every(m => m.instanceId && !m.card));
        assert.equal(game.getSnapshot().room.cityAction, undefined);
        const expectedMark = {role, actor: "host", actorSlot: 0, target: "player-1", targetSlot: 1,
            targetCharacter: null, district: "temple"};
        if (type !== "return") expectedMark.paid = type === "seize" ? 1 : 0;
        if (type === "exchange") expectedMark.offeredDistrict = "market";
        assert.deepEqual(signals[0].data.rankEightAction, expectedMark);
        const restored = createRoom().game;
        restored.setSnapshot(JSON.parse(snapshot(game)));
        assert.deepEqual(restored.room.rankEightAction, expectedMark);
        game.room.tookResource = true;
        game.userEvent("host", "end-turn", []);
        assert.equal(game.room.phase, 1);
        assert.equal(game.room.rankEightAction, null);
        restored.clearTurnTimer();
        game.clearTurnTimer();
    }
});

test("the Witch marks the borrowed rank eight when she destroys her own district", () => {
    const {game} = actingRoom("warlord-action");
    game.room.witched = game.room.currentCharacter = "8_1";
    game.room.witchedstate = 1;
    game.room.playerDistricts[0] = [district("market")];
    game.userEvent("host", "destroy", [0, 0]);
    assert.deepEqual(game.room.rankEightAction, {role: "8_1", actor: "host", actorSlot: 0,
        target: "host", targetSlot: 0, targetCharacter: "1_2", district: "market", paid: 1, byWitch: true});
    game.clearTurnTimer();
});

test("the Witch's action shows the borrowed eight on its owner's side and preserves other players' hidden roles", () => {
    for (const [publicRoles, targetCharacter] of [[["3_1", "8_1"], "8_1"], [[0, 0], null]]) {
        const {game} = actingRoom("warlord-action");
        game.room.witched = game.room.currentCharacter = "8_1";
        game.room.witchedstate = 1;
        game.room.playerCharacter[1] = publicRoles;
        game.room.playerDistricts[1] = [district("market")];
        game.userEvent("host", "destroy", [1, 0]);
        assert.equal(game.room.rankEightAction.byWitch, true);
        assert.equal(game.room.rankEightAction.role, "8_1");
        assert.equal(game.room.rankEightAction.targetCharacter, targetCharacter);
        game.clearTurnTimer();
    }
});

test("Marshal can acquire the second copy at X=1 but cannot increase the city to three copies", () => {
    const {game} = actingRoom("marshal-action", {duplicateLimit: 1});
    const received = district("tavern");
    game.room.playerDistricts[0] = [district("tavern")];
    game.room.playerDistricts[1] = [received, district("tavern")];
    game.userEvent("host", "seize-district", [1, 0]);
    assert.equal(game.room.playerDistricts[0].length, 2);
    assert.equal(game.room.playerDistricts[0][1], received);
    assert.equal(game.room.playerGold[0], 19);
    game.state.players[0].action = "marshal-action";
    const before = snapshot(game);
    game.userEvent("host", "seize-district", [1, 0]);
    assert.equal(snapshot(game), before);
    game.clearTurnTimer();
});
test("Diplomat applies X to both receiving cities after removing the outgoing cards", () => {
    const {game} = actingRoom("diplomat-action", {duplicateLimit: 1});
    game.room.playerDistricts[0] = [district("manor"), district("tavern")];
    game.room.playerDistricts[1] = [district("tavern"), district("manor")];
    game.userEvent("host", "exchange-districts", [0, 1, 0]);
    assert.deepEqual(game.room.playerDistricts[0].map(card => card.type), ["tavern", "tavern"]);
    assert.deepEqual(game.room.playerDistricts[1].map(card => card.type), ["manor", "manor"]);
    for (const [mine, theirs] of [
        [["manor", "tavern", "tavern"], ["tavern", "castle"]],
        [["manor", "castle"], ["tavern", "manor", "manor"]]
    ]) {
        game.state.players[0].action = "diplomat-action";
        game.room.playerDistricts[0] = mine.map(district);
        game.room.playerDistricts[1] = theirs.map(district);
        const before = snapshot(game);
        game.userEvent("host", "exchange-districts", [0, 1, 0]);
        assert.equal(snapshot(game), before);
    }
    game.state.gameRules.duplicateLimit = 0;
    game.state.players[0].action = "diplomat-action";
    const replacement = {...district("tavern"), decoration: 1};
    game.room.playerDistricts[0] = [district("tavern"), district("tavern")];
    game.room.playerDistricts[1] = [replacement];
    game.userEvent("host", "exchange-districts", [0, 1, 0]);
    assert.equal(game.room.playerDistricts[0][0], replacement);
    game.clearTurnTimer();
});
test("Diplomat's completed-city flag removes only the opponent's completed-city protection", () => {
    const {game} = actingRoom("diplomat-action", {citySize: 2});
    const enemy = district("market");
    game.room.playerDistricts[0] = [district("manor")];
    game.room.playerDistricts[1] = [enemy, district("tavern")];
    const before = snapshot(game);
    game.userEvent("host", "exchange-districts", [0, 1, 0]);
    assert.equal(snapshot(game), before);
    game.state.gameRules.diplomatCompleteCity = true;
    game.userEvent("host", "exchange-districts", [0, 1, 0]);
    assert.equal(game.room.playerDistricts[0][0], enemy);
    for (const protection of ["bishop", "keep"]) {
        game.state.players[0].action = "diplomat-action";
        game.room.playerDistricts[0] = [district("manor")];
        game.room.playerDistricts[1] = [district("market"), district(protection === "keep" ? "keep" : "tavern")];
        game.state.characterRoles = protection === "bishop" ? {"5_1": 1} : {};
        const protectedState = snapshot(game);
        game.userEvent("host", "exchange-districts", [0, 1, 0]);
        assert.equal(snapshot(game), protectedState);
    }
    game.clearTurnTimer();
});
test("rank-eight costs include every Great Wall, including a targeted Wall itself", () => {
    for (const [action, event, target, expectedGold, args] of [
        ["warlord-action", "destroy", "great_wall", 13, [1, 0]],
        ["diplomat-action", "exchange-districts", "great_wall", 15, [0, 1, 0]],
        ["marshal-action", "seize-district", "tavern", 17, [1, 0]]
    ]) {
        const {game} = actingRoom(action);
        game.room.playerDistricts[0] = [district("manor")];
        game.room.playerDistricts[1] = [district(target), district("great_wall")];
        if (target !== "great_wall") game.room.playerDistricts[1].push(district("great_wall"));
        const beforeGold = game.room.playerGold[0];
        game.userEvent("host", event, args);
        assert.equal(game.room.playerGold[0], expectedGold, event);
        assert.equal(game.room.rankEightAction.paid, beforeGold - expectedGold, event);
        assert.equal(game.state.players[0].action, null, event);
        game.clearTurnTimer();
    }
});
test("rank-eight district actions reject stale actors, invalid targets and self-acquisition atomically", () => {
    for (const [action, event, args] of [
        ["warlord-action", "destroy", [2, 0]],
        ["diplomat-action", "exchange-districts", [0, 2, 0]],
        ["marshal-action", "seize-district", [2, 0]]
    ]) {
        const {game} = actingRoom(null, {duplicateLimit: 1});
        game.state.players[1].action = action;
        game.room.playerDistricts[1] = [district("manor")];
        game.room.playerDistricts[2] = [district("tavern")];
        let before = snapshot(game);
        game.userEvent("player-1", event, args);
        assert.equal(snapshot(game), before, event + " stale actor");
        game.state.players[0].action = action;
        game.room.playerDistricts[0] = [district("market")];
        for (const target of [undefined, null, "2", -1, 99]) {
            before = snapshot(game);
            assert.doesNotThrow(() => game.userEvent("host", event,
                event === "exchange-districts" ? [0, target, 0] : [target, 0]));
            assert.equal(snapshot(game), before, event + " invalid target");
        }
        if (event !== "destroy") {
            before = snapshot(game);
            game.userEvent("host", event, event === "exchange-districts" ? [0, 0, 0] : [0, 0]);
            assert.equal(snapshot(game), before, event + " self-acquisition");
        }
        game.clearTurnTimer();
    }
});
test("Marshal and Diplomat reset transferred Wineries while preserving other instance state", () => {
    const {game} = actingRoom("marshal-action");
    const cellar = {...district("winery"), wineAge: 5, buildDiscount: 1, actionsUsed: {workshop: 3}};
    const chamber = {...district("judicial_chamber"), judicialUsed: true, actionsUsed: {judicial: 2}};
    game.room.playerDistricts[1] = [cellar, chamber];
    game.userEvent("host", "seize-district", [1, 0]);
    assert.equal(cellar.wineAge, 0);
    assert.equal(cellar.buildDiscount, 1);
    assert.deepEqual(cellar.actionsUsed, {workshop: 3});
    game.state.players[0].action = "marshal-action";
    game.userEvent("host", "seize-district", [1, 0]);
    assert.equal(game.room.playerDistricts[0][1], chamber);
    assert.equal(chamber.judicialUsed, true);
    assert.deepEqual(chamber.actionsUsed, {judicial: 2});
    const second = {...district("winery"), wineAge: 4};
    cellar.wineAge = 5;
    game.room.playerDistricts[0] = [cellar];
    game.room.playerDistricts[1] = [second];
    game.state.players[0].action = "diplomat-action";
    game.userEvent("host", "exchange-districts", [0, 1, 0]);
    assert.equal(game.room.playerDistricts[0][0], second);
    assert.equal(game.room.playerDistricts[1][0], cellar);
    assert.equal(cellar.wineAge, 0);
    assert.equal(second.wineAge, 0);
    assert.deepEqual(cellar.actionsUsed, {workshop: 3});
    game.clearTurnTimer();
});
test("exchanging a Monument announces whichever city newly completes and preserves the first finisher", () => {
    for (const [mine, theirs, previousEnder, expectedEnder] of [
        [["tavern", "market"], ["monument"], null, 0],
        [["monument"], ["tavern", "market"], null, 1],
        [["tavern", "market"], ["monument", "castle"], 1, 1]
    ]) {
        const {game, messages} = actingRoom("diplomat-action", {citySize: 3, diplomatCompleteCity: true});
        game.room.playerDistricts[0] = mine.map(district);
        game.room.playerDistricts[1] = theirs.map(district);
        game.room.ender = previousEnder;
        game.userEvent("host", "exchange-districts", [0, 1, 0]);
        assert.equal(game.room.ender, expectedEnder);
        assert.ok(messages.some(message => message.event === "state" && message.data.sound === "city-complete"));
        assert.equal(game.room.phase, 2);
        game.clearTurnTimer();
    }
});
test("a traded Monument uses the outgoing district's position, including fifth place", () => {
    const {game} = actingRoom("diplomat-action", {citySize: 6});
    game.room.playerDistricts[0] = ["manor", "tavern", "temple", "prison", "market"].map(district);
    game.room.playerDistricts[1] = [district("monument")];
    game.userEvent("host", "exchange-districts", [4, 1, 0]);
    assert.equal(game.room.playerDistricts[0][4].type, "monument");
    assert.equal(game.room.playerScoreDetails[0].citySize, 5);
    assert.equal(game.room.ender, null);
});

test("destroying one of four counted districts to the left activates the Monument bonus", () => {
    const {game} = actingRoom("warlord-action", {citySize: 6});
    game.room.playerDistricts[1] = ["temple", "catacombs", "manor", "tavern", "market", "monument"].map(district);
    assert.equal(setup.getCityDistrictCount(game.room.playerDistricts[1]), 5);
    game.userEvent("host", "destroy", [1, 0]);
    assert.equal(game.room.playerDistricts[1].length, 5);
    assert.equal(game.room.playerScoreDetails[1].citySize, 5);
    assert.equal(game.room.ender, null);
});
function pendingMagistrate(rules = {}, building = district("tavern")) {
    const result = actingRoom("magistrate-open", rules);
    const {game} = result;
    game.room.currentCharacter = "8_1";
    game.state.characterRoles = {"1_3": 0, "8_1": 1};
    game.room.targetSlot = 1;
    game.room.magistrated = ["8_1", "7_1"];
    game.state.trueMagistrated = "8_1";
    game.state.magistrateAction = {cost: 1, action: "warlord-action"};
    game.state.alchemistCoins = 1;
    game.room.playerDistricts[1] = [building];
    return result;
}

test("a confiscated Monument can finish the Magistrate's city when Catacombs precede it", () => {
    const {game, messages} = pendingMagistrate({citySize: 5}, district("monument"));
    game.room.playerDistricts[1].unshift(...["tavern", "market", "temple"].map(district));
    game.room.playerDistricts[0] = ["catacombs", "church", "manor", "prison"].map(district);
    game.userEvent("host", "magistrate-open", ["yes"]);
    assert.equal(game.room.playerScoreDetails[1].citySize, 3);
    assert.equal(game.room.playerScoreDetails[0].citySize, 5);
    assert.equal(game.room.playerDistricts[0][4].type, "monument");
    assert.equal(game.room.ender, 0);
    assert.ok(messages.some(message => message.event === "state" && message.data.sound === "city-complete"));
    const signals = messages.filter(m => m.event === "state" && m.data.cityAction);
    assert.equal(signals.length, 1);
    assert.deepEqual(signals[0].data.cityAction, {type: "confiscate", moves: [{instanceId: game.room.playerDistricts[0][4].instanceId,
        from: {slot: 1, index: 3}, to: {slot: 0, index: 4}}]});
    assert.deepEqual(signals[0].data.payoutReceipts, [{slot: 1, character: "8_1", role: "1_3", gold: 1, cards: 0}]);
});

test("Magistrate obeys X unless the explicit over-limit flag is enabled", () => {
    for (const [rules, existing, allowed] of [
        [{duplicateLimit: 0}, 1, false],
        [{duplicateLimit: 1}, 1, true],
        [{duplicateLimit: 1}, 2, false],
        [{duplicateLimit: 0, magistrateOverLimit: true}, 2, true]
    ]) {
        const target = district("tavern");
        const {game} = pendingMagistrate(rules, target);
        game.room.playerDistricts[0] = Array.from({length: existing}, () => district("tavern"));
        const before = snapshot(game);
        game.userEvent("host", "magistrate-open", ["yes"]);
        if (allowed) {
            assert.equal(game.room.playerDistricts[0].at(-1), target);
            assert.equal(game.room.playerDistricts[0].length, existing + 1);
            assert.equal(game.room.playerGold[1], 21);
            assert.equal(game.room.currentPlayer, 1);
        } else assert.equal(snapshot(game), before);
        game.clearTurnTimer();
    }
});
test("only the pending Magistrate can answer for the original builder", () => {
    for (const scenario of ["stale actor", "self target", "missing pending", "missing builder", "wrong target", "wrong Magistrate"]) {
        const {game} = pendingMagistrate();
        let actor = "host";
        if (scenario === "stale actor") {
            actor = "player-2";
            game.state.players[2].action = "magistrate-open";
        }
        if (scenario === "self target") {
            game.state.characterRoles["8_1"] = 0;
            game.room.targetSlot = 0;
        }
        if (scenario === "missing pending") game.state.magistrateAction = null;
        if (scenario === "missing builder") game.room.targetSlot = 7;
        if (scenario === "wrong target") game.room.targetSlot = 2;
        if (scenario === "wrong Magistrate") game.state.characterRoles["1_3"] = 2;
        const before = snapshot(game);
        assert.doesNotThrow(() => game.userEvent(actor, "magistrate-open", ["yes"]), scenario);
        assert.equal(snapshot(game), before, scenario);
        game.clearTurnTimer();
    }
});
test("Magistrate confiscates from the actual Witch builder rather than the bewitched character's owner", () => {
    const target = district("tavern");
    const {game} = pendingMagistrate({}, target);
    game.state.characterRoles["8_1"] = 2;
    game.state.characterRoles["1_2"] = 1;
    game.room.witched = "8_1";
    game.room.witchedstate = 2;
    game.room.playerDistricts[2] = [district("market")];
    game.userEvent("host", "magistrate-open", ["yes"]);
    assert.equal(game.room.playerDistricts[0][0], target);
    assert.equal(game.room.playerDistricts[1].length, 0);
    assert.equal(game.room.playerDistricts[2][0].type, "market");
    assert.equal(game.room.currentPlayer, 1);
    assert.equal(game.room.playerGold[1], 21);
    game.clearTurnTimer();
});
test("confiscation keeps the first completed city even when its last district moves away", () => {
    const {game, messages} = pendingMagistrate({citySize: 2});
    game.room.playerDistricts[0] = [district("market")];
    game.room.playerDistricts[1].unshift(district("temple"));
    game.room.ender = 1;
    game.userEvent("host", "magistrate-open", ["yes"]);
    assert.equal(game.room.ender, 1);
    assert.equal(game.room.playerDistricts[1].length, 1);
    assert.equal(game.room.playerDistricts[0].length, 2);
    assert.equal(game.room.playerScore[1], 5);
    assert.equal(game.room.playerScore[0], 5);
    assert.ok(messages.some(message => message.event === "state" && message.data.sound === "city-complete"));
    assert.equal(game.room.phase, 2);
    game.clearTurnTimer();
});
test("confiscation resets inherited Winery age, keeps one-use state and can finish the receiving city", () => {
    const cellar = {...district("winery"), wineAge: 5, buildDiscount: 2, actionsUsed: {workshop: 2}};
    const {game, messages} = pendingMagistrate({citySize: 2}, cellar);
    game.room.playerDistricts[0] = [district("market")];
    game.userEvent("host", "magistrate-open", ["yes"]);
    assert.equal(game.room.playerDistricts[0][1], cellar);
    assert.equal(cellar.wineAge, 0);
    assert.equal(cellar.buildDiscount, 2);
    assert.deepEqual(cellar.actionsUsed, {workshop: 2});
    assert.equal(game.room.ender, 0);
    assert.ok(messages.some(message => message.event === "state" && message.data.sound === "city-complete"));
    game.clearTurnTimer();
    const chamber = {...district("judicial_chamber"), judicialUsed: true, actionsUsed: {judicial: 2}};
    const second = pendingMagistrate({}, chamber).game;
    second.userEvent("host", "magistrate-open", ["yes"]);
    assert.equal(second.room.playerDistricts[0][0], chamber);
    assert.equal(chamber.judicialUsed, true);
    assert.deepEqual(chamber.actionsUsed, {judicial: 2});
    second.clearTurnTimer();
});
test("start accepts a disabled local creator mode but rejects enabled or malformed modes without changing the room", () => {
    for (const creatorMode of [true, "true", 0, null, undefined]) {
        const {game, messages} = createRoom();
        const before = snapshot(game);
        game.userEvent("host", "start-game", [chars, [], null, timer, setup.getDefaultBasicCounts(), {creatorMode}]);
        assert.equal(snapshot(game), before);
        assert.equal(messages.at(-1).event, "setup-error");
        if (creatorMode === true) assert.match(messages.at(-1).data, /режим творца/i);
        game.clearTurnTimer();
    }
    const {game} = createRoom();
    game.userEvent("host", "start-game", [chars, [], null, timer, setup.getDefaultBasicCounts(),
        {creatorMode: false, rules: {duplicateLimit: 2, diplomatCompleteCity: true, magistrateOverLimit: true}}]);
    assert.equal(game.room.phase, 1);
    assert.equal(game.state.gameRules.duplicateLimit, 2);
    assert.equal(game.state.gameRules.diplomatCompleteCity, true);
    assert.equal(game.state.gameRules.magistrateOverLimit, true);
    assert.equal(JSON.stringify(game.room.gameSetup).includes("creatorMode"), false);
    game.clearTurnTimer();
});
test("Magistrate response timeout declines a blocked confiscation and returns control to the builder", async () => {
    const target = {...district("winery"), wineAge: 5};
    const {game} = pendingMagistrate({}, target);
    game.room.playerDistricts[0] = [district("winery")];
    game.userEvent("host", "magistrate-open", ["yes"]);
    assert.equal(game.room.currentPlayer, 0);
    assert.equal(game.state.players[0].action, "magistrate-open");
    game.room.timer = {kind: "response", ownerSlot: 0, character: "8_1", responseType: "magistrate-open", endsAt: Date.now() - 1};
    game.restoreTurnTimer();
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(game.room.currentPlayer, 1);
    assert.equal(game.state.players[1].action, "warlord-action");
    assert.equal(game.room.playerDistricts[1][0], target);
    assert.equal(target.wineAge, 5);
    assert.equal(game.room.playerGold[1], 20);
    assert.equal(game.room.targetSlot, null);
    assert.equal(game.room.timer, null);
    game.clearTurnTimer();
});
function completingMagistratedBuild({recipientCompletes = false, trueMark = true} = {}) {
    const result = actingRoom(null, {citySize: 2, bonuses: {firstCity: 4, otherCities: 2, allColors: 0}});
    const {game} = result;
    game.room.currentPlayer = 1;
    game.room.currentCharacter = '8_1';
    game.room.buildDistricts = 1;
    game.state.characterRoles = {'1_3': 0, '8_1': 1};
    game.room.magistrated = ['8_1', '7_1'];
    game.state.trueMagistrated = trueMark ? '8_1' : '7_1';
    game.state.firstBuilding = false;
    game.state.players[1].action = 'warlord-action';
    game.state.players[1].hand = [district('tavern')];
    game.room.playerHand[1] = 1;
    game.room.playerDistricts[1] = [district('temple')];
    game.room.playerDistricts[0] = recipientCompletes ? [district('market')] : [];
    game.userEvent('player-1', 'build', [0]);
    return result;
}

function finishMagistratedRound(game) {
    game.room.tookResource = true;
    game.state.currentIndCharacter = game.room.characterInGame.length;
    game.userEvent('player-1', 'end-turn', []);
}

test('the Tax Collector token animates once per coin paid after the Magistrate resolves a building', () => {
    for (const gold of [0, 1]) {
        const {game, messages} = completingMagistratedBuild();
        game.room.characterInGame[8] = '9_3';
        game.room.tax = 0;
        game.room.playerGold[1] = gold;
        game.userEvent('host', 'magistrate-open', ['no']);
        const deposits = messages.filter(m => m.event === 'state').flatMap(m => m.data.payoutReceipts || []);
        assert.equal(game.room.tax, gold);
        assert.deepEqual(deposits, gold ? [{slot: null, character: '9_3', role: '9_3', gold: 1, cards: 0}] : []);
        assert.equal(game.getSnapshot().room.payoutReceipts, undefined);
    }
});

test('a confiscated completing build does not award a first city or end the game', () => {
    const {game, messages} = completingMagistratedBuild();
    assert.equal(game.room.currentPlayer, 0);
    assert.equal(game.state.players[0].action, 'magistrate-open');
    assert.equal(game.room.ender, null);
    assert.ok(!game.room.playerScoreDetails[1].bonuses.some(bonus => bonus.id === 'first_city'));
    assert.ok(!messages.some(message => message.event === 'state' && message.data.sound === 'city-complete'));
    game.userEvent('host', 'magistrate-open', ['yes']);
    assert.equal(game.room.playerDistricts[1].length, 1);
    assert.equal(game.room.playerDistricts[0].length, 1);
    assert.equal(game.room.ender, null);
    assert.equal(game.room.playerScore[1], 1);
    const round = game.room.roundNumber;
    finishMagistratedRound(game);
    assert.equal(game.room.phase, 1);
    assert.equal(game.room.roundNumber, round + 1);
    assert.equal(game.room.winnerPlayer, null);
    game.clearTurnTimer();
});

test('confiscation can confirm the Magistrate as the first completed city', () => {
    const {game, messages} = completingMagistratedBuild({recipientCompletes: true});
    assert.equal(game.room.ender, null);
    game.userEvent('host', 'magistrate-open', ['yes']);
    assert.equal(game.room.ender, 0);
    assert.equal(game.room.playerScore[0], 7);
    assert.equal(game.room.playerScore[1], 1);
    assert.ok(messages.some(message => message.event === 'state' && message.data.sound === 'city-complete'));
    finishMagistratedRound(game);
    assert.equal(game.room.phase, 0);
    assert.equal(game.room.winnerPlayer, 0);
    game.clearTurnTimer();
});

test('declining confiscation or revealing a bluff confirms the builder completion', () => {
    for (const [ans, trueMark] of [['no', true], ['yes', false]]) {
        const {game, messages} = completingMagistratedBuild({trueMark});
        assert.equal(game.room.ender, null);
        game.userEvent('host', 'magistrate-open', [ans]);
        assert.ok(messages.every(m => m.data?.cityAction?.type !== 'confiscate'));
        assert.ok(messages.every(m => !m.data?.payoutReceipts?.some(receipt => receipt.role === "1_3")));
        assert.equal(game.room.ender, 1);
        assert.equal(game.room.playerDistricts[1].length, 2);
        assert.equal(game.room.playerScore[1], 6);
        assert.ok(messages.some(message => message.event === 'state' && message.data.sound === 'city-complete'));
        finishMagistratedRound(game);
        assert.equal(game.room.phase, 0);
        assert.equal(game.room.winnerPlayer, 1);
        game.clearTurnTimer();
    }
});

test('a pending completing build stays unconfirmed after snapshot restoration', () => {
    const {game} = completingMagistratedBuild();
    const saved = JSON.parse(JSON.stringify(game.getSnapshot()));
    game.clearTurnTimer();
    const restored = createRoom().game;
    restored.setSnapshot(saved);
    assert.equal(restored.room.ender, null);
    assert.equal(restored.state.magistrateAction.wasComplete, false);
    restored.userEvent('host', 'magistrate-open', ['yes']);
    assert.equal(restored.room.ender, null);
    assert.equal(restored.room.playerScore[1], 1);
    finishMagistratedRound(restored);
    assert.equal(restored.room.phase, 1);
    restored.clearTurnTimer();
});

test('Magistrate response timeout confirms the builder completion before the main turn expires', async t => {
    const {game} = completingMagistratedBuild();
    t.after(() => game.clearTurnTimer());
    game.room.timer = {kind: 'response', ownerSlot: 0, character: '8_1', responseType: 'magistrate-open', endsAt: Date.now() - 1};
    game.restoreTurnTimer();
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(game.room.currentPlayer, 1);
    assert.equal(game.room.ender, 1);
    assert.equal(game.room.playerScore[1], 6);
    game.state.currentIndCharacter = game.room.characterInGame.length;
    game.room.timer = {kind: 'main', ownerSlot: 1, character: '8_1', endsAt: Date.now() - 1};
    game.restoreTurnTimer();
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(game.room.phase, 0);
    assert.equal(game.room.winnerPlayer, 1);
});

test("the Diplomat can complete either city by exchange during a Judicial Chamber ban", () => {
    for (const ban of [false, true]) for (const recipient of [0, 1]) for (const index of [3, 4]) {
        const {game, messages} = actingRoom("diplomat-action");
        const {room, state} = game;
        room.currentCharacter = room.characterInGame[7] = "8_2";
        room.tookResource = true;
        room.playerDistricts[recipient] = ["temple", "manor", "market", "tavern", "prison", "church"].map(district);
        room.playerDistricts[1 - recipient] = [district("monument")];
        if (ban) {
            room.playerDistricts[2] = [{...district("judicial_chamber"), judicialUsed: true, instanceId: "district-1"}];
            state.pendingBuildingBans = [{sourceId: "district-1", ownerSlot: 2, round: room.roundNumber}];
            game.userEvent("host", "toggle-lock", []);
        }
        assert.equal(room.buildingBan, ban);
        assert.equal(state.gameRules.diplomatCompleteCity, false);
        game.userEvent("host", "exchange-districts", recipient ? [0, 1, index] : [index, 1, 0]);
        assert.equal(room.playerDistricts[recipient][index].type, "monument");
        assert.equal(room.ender, index === 3 ? recipient : null);
        assert.equal(messages.some(m => m.data?.sound === "city-complete"), index === 3);
        assert.equal(room.phase, 2);
        game.userEvent("host", "end-turn", []);
        assert.equal(room.phase, index === 3 ? 0 : 1);
        assert.equal(room.gameEndReason, index === 3 ? "completed" : null);
    }
});

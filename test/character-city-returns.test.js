"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const setup = require("../public/setup");
const {chars, timer, createRoom, district} = require("../test-support/game.cjs");

function startRole(role, {city = [], hand = [], otherCity = [], gold = 0, otherGold = 0, rules = {}} = {}) {
    const result = createRoom();
    const {game} = result;
    const rank = Number(role.split("_")[0]);
    const roles = chars.slice();
    roles[rank - 1] = role;
    game.userEvent("host", "start-game", [roles, setup.uniqueIds, null, timer, setup.getDefaultBasicCounts(), {rules}]);
    assert.equal(game.room.phase, 1);
    game.room.phase = 2;
    game.room.currentCharacter = game.room.characterInGame[rank - 2];
    game.room.currentPlayer = 3;
    game.state.currentIndCharacter = rank - 1;
    game.room.tookResource = true;
    game.state.characterRoles = {[role]: 0, [game.room.currentCharacter]: 3};
    game.state.players[0].character = [role];
    game.room.playerCharacter[0] = [0];
    for (const [slot, cards, buildings, coins] of [[0, hand, city, gold], [1, [], otherCity, otherGold]]) {
        game.state.players[slot].hand = cards;
        game.room.playerHand[slot] = cards.length;
        game.room.playerDistricts[slot] = buildings;
        game.room.playerGold[slot] = coins;
    }
    game.userEvent("player-3", "end-turn", []);
    assert.equal(game.room.currentCharacter, role);
    result.messages.length = 0;
    return result;
}

function cityEvent(game, event, ...args) {
    game.userEvent("host", event, [...args, game.room.stateRevision]);
}

test("Strategist can collect military income before returning a rival's Market for bank compensation", () => {
    const {game, messages} = startRole("8_4", {
        city: [district("citadel"), district("school_of_magic")], otherCity: [district("market")], gold: 1, otherGold: 1
    });
    cityEvent(game, "strategist-return", 1, 0);
    assert.equal(game.room.playerHand[1], 0);
    game.userEvent("host", "take-income", [game.room.turnId]);
    assert.equal(game.room.playerGold[0], 4);
    game.userEvent("host", "take-income", [game.room.turnId]);
    cityEvent(game, "strategist-return", 1, 0);
    assert.equal(game.room.playerGold[0], 4);
    assert.equal(game.room.playerGold[1], 3);
    assert.equal(game.room.playerHand[1], 1);
    assert.equal(game.room.playerScoreDetails[1].citySize, 0);
    assert.deepEqual(messages.findLast(m => m.event === "player-state" && m.target === "player-1").data.hand, [district("market")]);
    assert.equal(game.room.buildDistricts, 1);
    cityEvent(game, "strategist-return", 0, 0);
    assert.equal(game.room.playerDistricts[0].length, 2);
});

test("returning one's own decorated Museum releases its exhibits, preserves the discount and leaves a normal build", () => {
    const museum = {...district("museum"), buildDiscount: 2, decoration: 2, instanceId: "district-8",
        exposition: [district("temple"), {...district("church"), buildDiscount: 1}]};
    const {game} = startRole("8_4", {city: [museum], gold: 6});
    const before = JSON.parse(JSON.stringify(game.getSnapshot()));
    const replay = createRoom().game;
    replay.setSnapshot(before);
    for (const table of [game, replay]) {
        cityEvent(table, "strategist-return", 0, 0);
        assert.deepEqual(table.state.players[0].hand, [
            {...district("museum"), buildDiscount: 2}, district("temple"), {...district("church"), buildDiscount: 1}
        ]);
        assert.equal(table.room.playerHand[0], 3);
        assert.equal(table.room.playerGold[0], 10);
        table.userEvent("host", "build", [0]);
        assert.equal(table.room.playerDistricts[0][0].type, "museum");
        assert.equal(table.room.playerGold[0], 8);
        assert.equal(table.room.buildDistricts, 0);
        cityEvent(table, "strategist-return", 0, 0);
        assert.equal(table.room.playerHand[0], 2);
    }
});

test("a Wizard who exhibits the stolen card cannot reuse its extra build on their Strategist turn", () => {
    const {game} = startRole("3_2", {city: [district("museum")], hand: [district("market")], gold: 8});
    game.state.players[1].hand = [district("temple")];
    game.room.playerHand[1] = 1;
    game.room.characterInGame[7] = "8_4";
    game.state.characterRoles["8_4"] = 0;
    game.state.players[0].character.push("8_4");
    game.room.playerCharacter[0].push(0);
    game.userEvent("host", "wizard-choose-player", [1]);
    game.userEvent("host", "wizard-choose-card", [0]);
    game.userEvent("host", "museum-action", [1, 0]);
    game.userEvent("host", "take-resources", ["coins"]);
    game.userEvent("host", "end-turn", []);
    assert.equal(game.room.currentCharacter, "8_4");
    cityEvent(game, "strategist-return", 0, 0);
    game.userEvent("host", "build", [0]);
    game.userEvent("host", "build", [1]);
    assert.deepEqual(game.room.playerDistricts[0].map(card => card.type), ["market"]);
    assert.deepEqual(game.state.players[0].hand.map(card => card.type), ["museum", "temple"]);
});

test("a Strategist releasing an old Wizard exhibit cannot build it after using the normal build", () => {
    const museum = {...district("museum"), exposition: [{...district("temple"), wizard: true}]};
    const {game} = startRole("8_4", {city: [museum], hand: [district("market")], gold: 8});
    const restored = createRoom().game;
    restored.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
    cityEvent(restored, "strategist-return", 0, 0);
    restored.userEvent("host", "build", [0]);
    assert.equal(restored.room.buildDistricts, 0);
    restored.userEvent("host", "build", [1]);
    assert.deepEqual(restored.room.playerDistricts[0].map(card => card.type), ["market"]);
    assert.deepEqual(restored.state.players[0].hand.map(card => card.type), ["museum", "temple"]);
});

test("Restorer takes ordinary resources and replaces a Fort with Mirror Hall in place, bypassing the Magistrate", () => {
    const {game, messages} = startRole("9_4", {city: ["market", "keep", "temple"].map(district), hand: [district("mirror_hall")]});
    game.room.playerDistricts[0][1].instanceId = "district-81";
    game.room.magistrated = ["9_4"];
    game.state.trueMagistrated = "9_4";
    game.state.characterRoles["1_3"] = 2;
    game.userEvent("host", "take-resources", ["coins"]);
    assert.equal(game.room.playerGold[0], 2);
    game.userEvent("host", "build", [0]);
    assert.equal(game.room.playerHand[0], 1);
    cityEvent(game, "restore-district", 1, 0);
    assert.deepEqual(game.room.playerDistricts[0].map(card => card.type), ["market", "mirror_hall", "temple"]);
    assert.deepEqual(game.state.players[0].hand, [district("keep")]);
    assert.equal(game.room.playerGold[0], 2);
    assert.equal(game.room.currentPlayer, 0);
    cityEvent(game, "restore-district", 1, 0);
    assert.equal(game.room.playerDistricts[0][1].type, "mirror_hall");
    assert.deepEqual(messages.filter(m => m.event === "state" && m.data.cityAction).map(m => m.data.cityAction), [{
        type: "restore", moves: [{instanceId: "district-81", from: {slot: 0, index: 1}, to: {slot: 0}},
            {instanceId: game.room.playerDistricts[0][1].instanceId, to: {slot: 0, index: 1}}]
    }]);
});

test("Restorer compares the outgoing district with Mirror Hall's six, then applies restrictions to its copy", () => {
    const {game, messages} = startRole("9_4", {
        city: ["market", "palace"].map(district), hand: [district("mirror_hall")],
        otherCity: ["temple", "market", "theater"].map(district)
    });
    const revision = game.room.stateRevision;
    const restore = (outgoing, copyIndex) => game.userEvent("host", "restore-district", [outgoing, 0, revision, 1, copyIndex]);
    restore(0, 0); // Market and Temple are close in cost, but Market and Mirror Hall are too far apart.
    restore(1, 1); // Would duplicate the Market that stays in the city.
    restore(1, 2);
    game.state.players[0].shamanForbiddenKind = 5;
    restore(1, 0);
    assert.equal(game.room.stateRevision, revision);
    assert.equal(game.state.players[0].hand[0].type, "mirror_hall");
    game.state.players[0].shamanForbiddenKind = 9; // Mirror Hall may still become a Temple.
    restore(1, 0);
    restore(1, 0); // Replay.
    assert.deepEqual(game.room.playerDistricts[0].map(card => card.type), ["market", "temple"]);
    assert.deepEqual(game.state.players[0].hand.map(card => card.type), ["palace"]);
    assert.equal(game.room.playerGold[0], 0);
    assert.equal(game.state.players[0].action, null);
    assert.equal(messages.filter(m => m.event === "state" && m.data.mirrorBuild && m.data.cityAction?.type === "restore").length, 1);
});

test("Strategist requires nominal plus two and every wall, even on a decorated or discounted target", () => {
    for (const owner of [0, 1]) {
        for (const walls of [0, 1, 2]) {
            for (const enough of [true, false]) {
                const reserve = 4 + walls;
                const coins = reserve - (enough ? 0 : 1);
                const city = [{...district("market"), decoration: 3, buildDiscount: 2},
                    ...Array.from({length: walls}, () => district("great_wall"))];
                const {game} = startRole("8_4", {gold: coins, otherGold: 1, [owner === 0 ? "city" : "otherCity"]: city});
                cityEvent(game, "strategist-return", owner, 0);
                assert.equal(game.room.playerHand[owner], Number(enough));
                assert.equal(game.room.playerGold[0], coins + (enough && owner === 0 ? 2 : 0));
                assert.equal(game.room.playerGold[1], 1 + (enough && owner === 1 ? 2 : 0));
            }
        }
    }
});

test("Strategist respects Fort, completed city and the effective Bishop, including their own city", () => {
    for (const owner of [0, 1]) {
        for (const condition of ["fort", "complete", "bishop", "witch", "former bishop", "killed bishop"]) {
            const city = [district("market")];
            if (condition === "fort") city.push(district("keep"));
            if (condition === "complete") city.push(district("tavern"));
            const {game} = startRole("8_4", {gold: 10, [owner === 0 ? "city" : "otherCity"]: city, rules: {citySize: condition === "complete" ? 2 : 7}});
            if (condition === "bishop" || condition === "killed bishop" || condition === "former bishop") game.state.characterRoles["5_1"] = owner;
            if (condition === "killed bishop") game.room.assassined = "5_1";
            if (condition === "witch" || condition === "former bishop") {
                game.room.witched = "5_1";
                game.room.witchedstate = 1;
                game.state.characterRoles["1_2"] = condition === "witch" ? owner : 2;
            }
            cityEvent(game, "strategist-return", owner, 0);
            assert.equal(game.room.playerHand[owner], Number(condition === "former bishop" || condition === "killed bishop"), condition + " owner " + owner);
        }
    }
});

test("city role commands reject an obsolete revision, a different controller, malformed indices and delayed replay", () => {
    for (const [role, event, args] of [["8_4", "strategist-return", [0, 0]], ["9_4", "restore-district", [0, 0]]]) {
        const {game} = startRole(role, {city: [district("market")], hand: [district("market")], gold: 10});
        const revision = game.room.stateRevision;
        game.userEvent("host", "take-resources", ["coins"]);
        const before = JSON.stringify(game.getSnapshot());
        for (const [user, first, second, rev] of [
            ["player-1", ...args, game.room.stateRevision], ["host", ...args, revision],
            ["host", "0", 0, game.room.stateRevision], ["host", 0, null, game.room.stateRevision],
            ["host", 0, 9, game.room.stateRevision], ["host", -1, 0, game.room.stateRevision]
        ]) {
            game.userEvent(user, event, [first, second, rev]);
            assert.equal(JSON.stringify(game.getSnapshot()), before);
        }
        cityEvent(game, event, ...args);
        const done = JSON.stringify(game.getSnapshot());
        assert.notEqual(done, before);
        cityEvent(game, event, ...args);
        assert.equal(JSON.stringify(game.getSnapshot()), done);
    }
});

test("Restorer compares the outgoing nominal with the current discounted hand price", () => {
    for (const [outgoing, incoming, discount, factories, allowed] of [
        ["market", "mirror_hall", 1, 0, true], ["market", "mirror_hall", 0, 0, false],
        ["market", "mirror_hall", 0, 1, true], ["mirror_hall", "market", 0, 0, false],
        ["mirror_hall", "manor", 0, 0, true], ["mirror_hall", "manor", 1, 0, false],
        ["manor", "mirror_hall", 0, 0, true], ["temple", "forgery", 3, 0, true],
        ["forgery", "temple", 0, 0, false], ["market", "secret_vault", 0, 0, false],
        ["manor", "market", 9, 0, true], ["castle", "market", 9, 0, false]
    ]) {
        const {game} = startRole("9_4", {
            city: [{...district(outgoing), decoration: 2, buildDiscount: 1},
                ...Array.from({length: factories}, () => district("factory"))],
            hand: [{...district(incoming), buildDiscount: discount}]
        });
        cityEvent(game, "restore-district", 0, 0);
        assert.equal(game.room.playerDistricts[0][0].type, allowed ? incoming : outgoing);
        assert.equal(game.state.players[0].hand[0].type, allowed ? outgoing : incoming);
        assert.equal(game.room.playerGold[0], 0);
    }
});

test("a discounted Mirror can restore a cost-two district and copy a cost-six district", () => {
    const {game} = startRole("9_4", {
        city: [district("market")], hand: [{...district("mirror_hall"), buildDiscount: 1}],
        otherCity: [district("cathedral")]
    });
    const replay = createRoom().game;
    replay.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
    replay.userEvent("host", "restore-district", [0, 0, replay.room.stateRevision, 1, 0]);
    assert.equal(replay.room.playerDistricts[0][0].type, "cathedral");
    assert.equal(replay.state.players[0].hand[0].type, "market");
    assert.equal(replay.room.playerGold[0], 0);
});

test("Restorer considers the outgoing copy, setup limit and Quarry when admitting another Market", () => {
    for (const [city, outgoing, limit, allowed] of [
        [["market"], 0, 0, true], [["market", "catacombs"], 1, 0, false],
        [["market", "catacombs"], 1, 1, true], [["market", "quarry", "catacombs"], 2, 0, true]
    ]) {
        const {game} = startRole("9_4", {city: city.map(district), hand: [{...district("market"), buildDiscount: 1}], rules: {duplicateLimit: limit}});
        cityEvent(game, "restore-district", outgoing, 0);
        assert.equal(game.room.playerDistricts[0][outgoing].buildDiscount === 1, allowed);
    }
});

test("Judicial Chamber blocks restoration and Shaman forbids only the incoming district's kind", () => {
    for (const [outgoing, incoming, chamber, allowed, forbiddenKind = 5] of [
        ["temple", "market", false, true], ["market", "temple", false, false],
        ["market", "stone_bridge", false, true], ["temple", "market", true, false],
        ["market", "stone_bridge", false, false, 0], ["stone_bridge", "market", false, true, 0]
    ]) {
        const {game} = startRole("9_4", {city: [district(outgoing)], hand: [district(incoming)]});
        game.state.players[0].shamanForbiddenKind = forbiddenKind;
        if (chamber) game.room.buildingBan = true;
        cityEvent(game, "restore-district", 0, 0);
        assert.equal(game.room.playerDistricts[0][0].type, allowed ? incoming : outgoing);
    }
});

test("replacing Catacombs can finish a city while an already completed city may still be restored", () => {
    for (const alreadyComplete of [true, false]) {
        const outgoing = alreadyComplete ? "keep" : "catacombs";
        const {game, messages} = startRole("9_4", {city: [outgoing, "church", "temple", "manor", "castle", "palace", "fortress"].map(district),
            hand: [district("market")], rules: {citySize: 7}});
        if (alreadyComplete) game.room.ender = 0;
        cityEvent(game, "restore-district", 0, 0);
        assert.equal(game.room.playerDistricts[0][0].type, "market");
        assert.equal(game.room.playerScoreDetails[0].citySize, 7);
        assert.equal(game.room.ender, 0);
        assert.equal(messages.some(m => m.event === "state" && m.data.sound === "city-complete"), !alreadyComplete);
        assert.equal(game.room.phase, 2);
        game.userEvent("host", "take-resources", ["coins"]);
        game.userEvent("host", "end-turn", []);
        assert.equal(game.room.gameEndReason, "completed");
    }
});

test("Restorer receives Museum and its exhibits with no bank payment, including after reconnecting", () => {
    const {game} = startRole("9_4", {gold: 1, city: [{...district("museum"), decoration: 2, buildDiscount: 2, exposition: [district("temple"), district("market")]}],
        hand: [district("church")]});
    const replay = createRoom().game;
    replay.setSnapshot(JSON.parse(JSON.stringify(game.getSnapshot())));
    for (const table of [game, replay]) {
        cityEvent(table, "restore-district", 0, 0);
        assert.equal(table.room.playerGold[0], 1);
        assert.equal(table.room.playerHand[0], 3);
        assert.deepEqual(table.state.players[0].hand, [{...district("museum"), buildDiscount: 2}, district("temple"), district("market")]);
        assert.equal(table.room.playerDistricts[0][0].type, "church");
        assert.equal(table.room.playerScoreDetails[0].citySize, 1);
    }
});

test("both returns reset Winery age and preserve its discount", () => {
    for (const role of ["8_4", "9_4"]) {
        const {game} = startRole(role, {gold: 5, city: [{...district("winery"), wineAge: 5, buildDiscount: 1}], hand: role === "9_4" ? [district("manor")] : []});
        cityEvent(game, role === "9_4" ? "restore-district" : "strategist-return", 0, 0);
        assert.deepEqual(game.state.players[0].hand[0], {...district("winery"), wineAge: 0, buildDiscount: 1});
    }
});

test("Restorer can use a second physical Smithy immediately after replacing a spent one", () => {
    const {game} = startRole("9_4", {gold: 4, city: [district("forgery")], hand: [district("forgery")]});
    game.state.districtDeck = Array.from({length: 6}, () => district("market"));
    game.userEvent("host", "forgery-action", [0]);
    assert.equal(game.room.playerHand[0], 4);
    cityEvent(game, "restore-district", 0, 0);
    game.userEvent("host", "forgery-action", [0]);
    assert.equal(game.room.playerGold[0], 0);
    assert.equal(game.room.playerHand[0], 7);
    assert.equal(game.state.players[0].hand.filter(card => card.type === "market").length, 6);
});

test("both returns immediately refill an exhausted Poor House and keep its construction discount", () => {
    for (const role of ["8_4", "9_4"]) {
        const house = {...district("poor_house"), poorHouseGold: 0, buildDiscount: 1};
        const {game} = startRole(role, {gold: 6, city: [house], hand: role === "9_4" ? [district("manor")] : []});
        cityEvent(game, role === "9_4" ? "restore-district" : "strategist-return", 0, 0);
        assert.equal(game.state.players[0].hand[0], house);
        assert.equal(setup.getPoorHouseGold(house), 4);
        assert.equal(house.buildDiscount, 1);
    }
});

test("returning Catacombs to hand resets the supply and keeps the discount", () => {
    const card = {...district("catacombs"), catacombsGold: 0, buildDiscount: 1};
    const {game} = startRole("8_4", {gold: 6, city: [card]});
    cityEvent(game, "strategist-return", 0, 0);
    assert.equal(game.state.players[0].hand.includes(card), true);
    assert.equal(setup.getCatacombsGold(card), 3);
    assert.equal(card.buildDiscount, 1);
});

import test from "node:test";
import assert from "node:assert/strict";
import api from "../public/setup.js";
import {drawOdds, finishDrawOdds, unseenDistricts} from "../bot/index.mjs";
import {followUpChance} from "../bot/draw.mjs";

function cards(...types) {
    return types.map(type => ({type, kind: api.districts[type].type, cost: api.districts[type].cost}));
}

// Specify the unobserved cards directly, then add physical copies of the
// known cards to the starting deck. No access to a server deck is needed.
function table(unseen, {city = ["market"], hand = [], other = [], discard = [], gold = 2} = {}) {
    const setup = api.getDefaultSetup(5);
    const basic = {};
    for (const type of [...unseen, ...city, ...hand, ...other, ...discard]) basic[type] = (basic[type] ?? 0) + 1;
    setup.districts = {basic, unique: {}};
    const room = {phase: 2, currentCharacter: "1_1", buildDistricts: 1, playerGold: [gold, 4],
        playerDistricts: [cards(...city), cards(...other)], citySize: api.getCityDistrictCount(cards(...city)) + 1,
        districtDeckCount: unseen.length, districtDiscardCount: discard.length};
    return {room, setup, slot: 0, player: {hand: cards(...hand)}, knownDiscard: discard};
}

function close(actual, expected) {
    assert.ok(Math.abs(actual - expected) < 1e-12, actual + " != " + expected);
}

test("of 15 pairs, 10 miss, including mixed pairs and one pair that is both expensive and blocked", () => {
    const view = table(["temple", "castle", "market", "market", "palace", "palace"],
        {city: ["market", "palace"], hand: ["temple"], other: ["temple", "church"], discard: ["castle"]});
    const odds = finishDrawOdds(api, view);
    assert.equal(odds.total, 6);
    assert.equal(odds.hits, 1);
    assert.ok(odds.canFinishFromHand);
    close(odds.impossibleChance, 10 / 15);
    close(odds.allTooExpensive, 3 / 15);
    close(odds.allDuplicates, 6 / 15);
    close(odds.allBlockedDuplicates, 6 / 15);
    close(odds.overlap, 1 / 15);
    close(odds.mixed, 2 / 15);
    close(odds.other, 0);
    assert.equal(finishDrawOdds(api, view, {budget: 5}).hits, 2);
});

test("only a built Quarry, active Wizard or configured allowance permits the city's duplicate", () => {
    const pair = ["market", "market"];
    const view = table(pair, {hand: ["quarry"]});
    view.setup.characters[2] = "3_2";
    assert.equal(finishDrawOdds(api, view).impossibleChance, 1);
    const wizard = finishDrawOdds(api, view, {role: "3_2"});
    assert.equal(wizard.allDuplicates, 1);
    assert.equal(wizard.allBlockedDuplicates, 0);
    assert.equal(wizard.impossibleChance, 0);
    view.setup.rules.duplicateLimit = 1;
    assert.equal(finishDrawOdds(api, view).finishChance, 1);
    assert.equal(finishDrawOdds(api, table(pair, {city: ["market", "quarry"]})).finishChance, 1);
    assert.equal(finishDrawOdds(api, table(pair, {city: [], hand: pair, other: ["market"]})).allDuplicates, 0);
});

test("a legal finish uses effective cost, restrictions, actual size and the card used for payment", () => {
    const odds = (type, options) => finishDrawOdds(api, table([type], options)).finishChance;
    assert.equal(odds("catacombs"), 0);
    assert.equal(odds("secret_vault"), 0);
    assert.equal(odds("keep", {city: ["factory"]}), 1);
    assert.equal(odds("necropolis", {city: ["catacombs"]}), 1);
    assert.equal(odds("castle", {city: ["framework"]}), 0);
    assert.equal(odds("den_of_thieves", {hand: ["church", "market", "manor", "palace"]}), 1);
    const view = table(["stable", "temple"]);
    view.room.buildDistricts = 0;
    assert.equal(finishDrawOdds(api, view).hits, 1);
    view.room.buildingBan = true;
    assert.equal(finishDrawOdds(api, view).other, 1);
    view.room.buildingBan = false;
    assert.equal(finishDrawOdds(api, view, {role: "7_2"}).hits, 0);
    assert.equal(finishDrawOdds(api, view, {role: "5_4"}).hits, 2);
    const mirror = table(["mirror_hall"], {city: ["mirror_hall"], other: ["castle"], gold: 6});
    assert.equal(finishDrawOdds(api, mirror).hits, 1);
    assert.equal(finishDrawOdds(api, mirror, {budget: 4}).hits, 0);
});

test("an arbitrary search can compare a pair, an Observatory, and seven Scholar choices", () => {
    const view = table(["temple", "market", "castle", "castle", "palace", "manor", "tavern", "prison"],
        {city: ["observatory"]});
    const match = card => card.kind === 5 && card.cost <= 2;
    close(drawOdds(api, view, {match}).chance, 2 / 8);
    close(drawOdds(api, view, {match, seen: 7}).chance, 7 / 8);
    assert.equal(finishDrawOdds(api, view).seen, 3);
    close(finishDrawOdds(api, view, {seen: 2}).impossibleChance, 6 / 28);
    assert.equal(finishDrawOdds(api, view, {seen: 7}).finishChance, 1);
    assert.throws(() => drawOdds(api, view, {match, seen: -1}), RangeError);
});

test("a known discard is unavailable until the draw actually crosses the shuffle boundary", () => {
    const view = table(["castle", "palace"], {discard: ["temple", "church"]});
    const odds = seen => finishDrawOdds(api, view, {seen});
    assert.equal(unseenDistricts(view).total, 2);
    assert.equal(odds(2).impossibleChance, 1);
    assert.equal(odds(3).finishChance, 1);
    view.room.districtDeckCount = 1;
    assert.equal(odds(2).finishChance, 1);
    view.room.districtDeckCount = 0;
    assert.equal(odds(2).finishChance, 1);
    assert.equal(odds(7).seen, 2);
    assert.equal(finishDrawOdds(api, table([])).impossibleChance, 1);
    const short = finishDrawOdds(api, table(["castle"]));
    assert.equal(short.impossibleChance, 1);
    assert.equal(short.allTooExpensive, 0);
});

test("one unknown deck card and a partly known discard share the unseen pool without replacement", () => {
    const view = table(["temple", "palace", "castle"], {discard: ["church"]});
    view.room.districtDeckCount = 1;
    view.room.districtDiscardCount = 2; // One hidden discard and one unknown opposing card.
    close(finishDrawOdds(api, view).impossibleChance, 2 / 3 * 1 / 2 * 1 / 2);
    view.peek = cards("palace");
    close(finishDrawOdds(api, view).impossibleChance, 1 / 4);
    view.peek = cards("temple");
    assert.equal(finishDrawOdds(api, view).impossibleChance, 0);
    view.peek = cards("castle");
    view.room.districtDeckCount = 2;
    close(finishDrawOdds(api, view).impossibleChance, 1 / 2);
});

test("a failed ability search changes the next draw, including the Scholar's six fresh rejects", () => {
    const view = table(Array(7).fill("castle"), {discard: ["temple"]});
    const cheap = new Set(["temple"]);
    close(followUpChance(view, 7, new Set(), 2, cheap, 6), 2 / 7);
    view.room.districtDeckCount = 2;
    close(followUpChance(view, 2, new Set(), 2, cheap, 0), 1);
    const mixed = table(["temple", "castle", "castle", "palace"], {discard: ["church", "castle"]});
    mixed.room.districtDeckCount = 1;
    mixed.room.districtDiscardCount = 4;
    // After two misses the two remaining draws from a shuffled pile of
    // three have a 2/3 chance of including the one known Church.
    const church = new Set(["church"]);
    close(followUpChance(mixed, 2, church, 2, church, 0), 2 / 3);
});

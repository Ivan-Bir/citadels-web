"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const setup = require("../public/setup");
const {createDeck, dealStartingHands, drawDistrictCards, discardDistrictCards} = require("../utils");

for (const players of [2,3,4,5,6,7,8]) {
    test("starting hands reserve specials for every one of " + players + " players", () => {
        const unique = setup.uniqueIds.filter(id => !["theater", "conspirators_house"].includes(id)).slice(0, players * 2);
        const deck = createDeck(players, unique), all = deck.slice();
        const hands = dealStartingHands(deck, players, {handSize: 5, minUnique: 2});
        assert.equal(hands.length, players);
        hands.forEach(hand => {
            assert.equal(hand.length, 5);
            assert.equal(hand.filter(card => card.kind === 9).length, 2);
        });
        const after = hands.flat().concat(deck);
        assert.equal(after.length, all.length);
        assert.equal(new Set(after).size, all.length);
        all.forEach(card => assert.ok(after.includes(card)));
    });
}
test("zero minimum allows extra specials and zero hand size consumes nothing", () => {
    const deck = createDeck(4, setup.uniqueIds, {});
    const hands = dealStartingHands(deck, 4, {handSize: 4, minUnique: 0});
    hands.forEach(hand => assert.equal(hand.filter(card => card.kind === 9).length, 4));
    const before = deck.slice();
    assert.deepEqual(dealStartingHands(deck, 4, {handSize: 0}), [[],[],[],[]]);
    assert.deepEqual(deck, before);
});
test("impossible or malformed deals do not alter the deck", () => {
    for (const starting of [{handSize: 99}, {handSize: 4, minUnique: 1}, {handSize: -1}, {gold: -1}]) {
        const deck = createDeck(4, []), before = deck.slice();
        assert.throws(() => dealStartingHands(deck, 4, starting));
        assert.deepEqual(deck, before);
    }
});
test("discard is separate, is consumed on reshuffle, and a draw crosses the boundary", () => {
    const a = {id: 'top'}, b = {id: 'b'}, c = {id: 'c'}, d = {id: 'd'};
    const state = {districtDeck: [a], districtDiscard: []};
    const rejected = [b,c,d];
    discardDistrictCards(state, rejected);
    assert.deepEqual(rejected, []);
    assert.deepEqual(state.districtDeck, [a]);
    const drawn = drawDistrictCards(state, 3);
    assert.equal(drawn[0], a);
    assert.equal(drawn.length, 3);
    assert.equal(state.districtDeck.length, 1);
    assert.deepEqual(state.districtDiscard, []);
    assert.deepEqual(new Set(drawn.concat(state.districtDeck)), new Set([a,b,c,d]));
});
test("draws stop safely when both piles are empty and do not recycle eagerly", () => {
    const a = {}, b = {};
    const state = {districtDeck: [a], districtDiscard: [b]};
    assert.deepEqual(drawDistrictCards(state, 0), []);
    assert.deepEqual(drawDistrictCards(state, 1), [a]);
    assert.deepEqual(state.districtDiscard, [b]);
    assert.deepEqual(drawDistrictCards(state, 100), [b]);
    assert.deepEqual(drawDistrictCards(state, 2), []);
    for (const value of [-1, NaN, Infinity, .5, '2'])
        assert.throws(() => drawDistrictCards(state, value));
});

test("omitted starting settings deal four cards per player without shared hands", () => {
    const deck = createDeck(2, []), original = deck.slice();
    const hands = dealStartingHands(deck, 2);
    assert.deepEqual(hands.map(hand => hand.length), [4, 4]);
    assert.notStrictEqual(hands[0], hands[1]);
    assert.equal(deck.length, original.length - 8);
    const remaining = hands.flat().concat(deck);
    assert.equal(remaining.length, original.length);
    assert.deepEqual(new Set(remaining), new Set(original));
});

test("a full guaranteed special hand leaves all basic cards in the deck", () => {
    const deck = createDeck(2, ["library", "museum", "park", "stable"]);
    const basic = deck.filter(card => card.kind !== 9);
    const special = deck.filter(card => card.kind === 9);
    const starting = Object.freeze({handSize: 2, minUnique: 2, gold: 0});
    const hands = dealStartingHands(deck, 2, starting);
    assert.deepEqual(hands.map(hand => hand.length), [2, 2]);
    assert.ok(hands.every(hand => hand.every(card => card.kind === 9)));
    assert.deepEqual(new Set(hands.flat()), new Set(special));
    assert.deepEqual(deck, basic);
});

test("a deal can consume the exact available number of cards", () => {
    const deck = createDeck(2, ["library", "museum"], {manor: 2, tavern: 2});
    const original = deck.slice();
    const hands = dealStartingHands(deck, 2, {handSize: 3, minUnique: 1});
    assert.deepEqual(hands.map(hand => hand.length), [3, 3]);
    assert.ok(hands.every(hand => hand.filter(card => card.kind === 9).length === 1));
    assert.deepEqual(deck, []);
    assert.equal(hands.flat().length, original.length);
    assert.deepEqual(new Set(hands.flat()), new Set(original));
});

test("being one special card short rejects the deal before consuming any cards", () => {
    const deck = createDeck(2, ["library", "museum", "park"]);
    const original = deck.slice();
    assert.throws(() => dealStartingHands(deck, 2, {handSize: 4, minUnique: 2}), /Недостаточно карт/);
    assert.deepEqual(deck, original);
});

test("invalid player counts leave a populated deck untouched", () => {
    for (const players of [undefined, null, 0, 1, 9, -1, 2.5, "2", NaN, Infinity]) {
        const deck = createDeck(2, []), original = deck.slice();
        assert.throws(() => dealStartingHands(deck, players), /от 2 до 8/);
        assert.deepEqual(deck, original);
    }
});

test("zero-card deals produce separate empty hands even with an empty deck", () => {
    const deck = [];
    const hands = dealStartingHands(deck, 8, {handSize: 0, minUnique: 0});
    assert.equal(hands.length, 8);
    assert.ok(hands.every(hand => Array.isArray(hand) && hand.length === 0));
    assert.equal(new Set(hands).size, 8);
    assert.deepEqual(deck, []);
});

test("discard appends existing card objects, consumes its source and is safe to repeat", () => {
    const top = {id: "top"}, previous = {id: "previous"};
    const first = {id: "first"}, second = {id: "second"};
    const state = {districtDeck: [top], districtDiscard: [previous]};
    const cards = [first, second];
    discardDistrictCards(state, cards);
    assert.deepEqual(cards, []);
    assert.deepEqual(state.districtDeck, [top]);
    assert.equal(state.districtDiscard.length, 3);
    assert.strictEqual(state.districtDiscard[0], previous);
    assert.strictEqual(state.districtDiscard[1], first);
    assert.strictEqual(state.districtDiscard[2], second);
    discardDistrictCards(state, cards);
    discardDistrictCards(state, []);
    assert.deepEqual(state.districtDiscard, [previous, first, second]);
});

test("discard clears the former building's state before the card can be drawn again", () => {
    const state = {districtDeck: [], districtDiscard: []};
    const effects = {
        winery: {wineAge: 5, decoration: 1},
        poor_house: {poorHouseGold: 1},
        catacombs: {catacombsGold: 0, actionsUsed: {catacombs: 2}},
        judicial_chamber: {judicialUsed: true},
        laboratory: {actionsUsed: {laboratory: 2}}
    };
    const expected = createDeck(4, Object.keys(effects), {});
    const cards = expected.map((card, index) => ({...card, ...effects[card.type], instanceId: "district-" + (index + 1)}));
    discardDistrictCards(state, cards);
    assert.deepEqual(state.districtDiscard, expected);
});

test("invalid draw counts do not alter either populated pile", () => {
    for (const count of [-1, .5, NaN, Infinity, "2", null, undefined, true, Number.MAX_SAFE_INTEGER + 1]) {
        const state = {districtDeck: [{id: "top"}], districtDiscard: [{id: "discard"}]};
        const deck = state.districtDeck.slice(), discard = state.districtDiscard.slice();
        assert.throws(() => drawDistrictCards(state, count), /количество карт/);
        assert.deepEqual(state.districtDeck, deck);
        assert.deepEqual(state.districtDiscard, discard);
    }
});

test("drawing zero cards does not recycle a discard into an empty deck", () => {
    const discarded = {id: "discard"};
    const state = {districtDeck: [], districtDiscard: [discarded]};
    assert.deepEqual(drawDistrictCards(state, 0), []);
    assert.deepEqual(state.districtDeck, []);
    assert.strictEqual(state.districtDiscard[0], discarded);
    assert.equal(state.districtDiscard.length, 1);
});

test("drawing from a nonempty deck preserves its order and leaves the discard alone", () => {
    const cards = Array.from({length: 5}, (_, id) => ({id}));
    const state = {districtDeck: cards.slice(0, 4), districtDiscard: cards.slice(4)};
    const drawn = drawDistrictCards(state, 2);
    assert.strictEqual(drawn[0], cards[0]);
    assert.strictEqual(drawn[1], cards[1]);
    assert.deepEqual(state.districtDeck, cards.slice(2, 4));
    assert.deepEqual(state.districtDiscard, cards.slice(4));
});

test("repeated draw and discard cycles neither clone nor lose cards", () => {
    const cards = Array.from({length: 12}, (_, id) => ({id}));
    const state = {districtDeck: cards.slice(0, 5), districtDiscard: cards.slice(5)};
    for (const count of [3, 7, 12, 20, 1, 12]) {
        const hand = drawDistrictCards(state, count);
        assert.equal(hand.length, Math.min(count, cards.length));
        const all = hand.concat(state.districtDeck, state.districtDiscard);
        assert.equal(all.length, cards.length);
        assert.deepEqual(new Set(all), new Set(cards));
        discardDistrictCards(state, hand);
        assert.deepEqual(hand, []);
        const stored = state.districtDeck.concat(state.districtDiscard);
        assert.equal(stored.length, cards.length);
        assert.deepEqual(new Set(stored), new Set(cards));
    }
});

for (const players of [2, 3, 8]) {
    for (const fixedCount of [0, 1, 3]) {
        test("exact special count " + fixedCount + " for " + players + " players preserves every card", () => {
            const deck = createDeck(players, setup.uniqueIds.filter(id => !["theater", "conspirators_house"].includes(id)));
            // Put excess specials first so unrestricted filling cannot accidentally pass.
            deck.sort((a, b) => Number(b.kind === 9) - Number(a.kind === 9));
            const original = deck.slice();
            const specials = original.filter(card => card.kind === 9).length;
            const hands = dealStartingHands(deck, players, {handSize: 3, minUnique: fixedCount, exactUnique: true});
            hands.forEach(hand => {
                assert.equal(hand.length, 3);
                assert.equal(hand.filter(card => card.kind === 9).length, fixedCount);
            });
            assert.equal(deck.filter(card => card.kind === 9).length, specials - players * fixedCount);
            const all = hands.flat().concat(deck);
            assert.equal(all.length, original.length);
            assert.deepEqual(new Set(all), new Set(original));
        });
    }
}

test("exact dealing rejects a shortage of basic cards atomically even with ample specials", () => {
    const deck = createDeck(2, setup.uniqueIds.filter(id => !["theater", "conspirators_house"].includes(id)), {manor: 5});
    const before = deck.slice();
    assert.throws(() => dealStartingHands(deck, 2, {handSize: 4, minUnique: 1, exactUnique: true}), /базовых/);
    assert.deepEqual(deck, before);
    assert.doesNotThrow(() => dealStartingHands(deck, 2, {handSize: 4, minUnique: 1, exactUnique: false}));
});

test("exact mode accepts an empty starting hand and an exact basic-card boundary", () => {
    const deck = createDeck(2, ["museum", "library", "park"], {manor: 4});
    const before = deck.slice();
    assert.deepEqual(dealStartingHands(deck, 2, {handSize: 0, minUnique: 0, exactUnique: true}), [[], []]);
    assert.deepEqual(deck, before);
    const hands = dealStartingHands(deck, 2, {handSize: 3, minUnique: 1, exactUnique: true});
    assert.ok(hands.every(hand => hand.length === 3 && hand.filter(card => card.kind === 9).length === 1));
    assert.equal(deck.length, 1);
    assert.equal(deck[0].kind, 9);
});

test("exact dealing still rejects a shortage of special cards before changing the deck", () => {
    const deck = createDeck(2, ["museum"]), before = deck.slice();
    assert.throws(() => dealStartingHands(deck, 2, {handSize: 3, minUnique: 1, exactUnique: true}), /Недостаточно карт/);
    assert.deepEqual(deck, before);
});

for (const handSize of [0, 1, 5, 6, 10, 11]) {
    test("balanced color limits apply to hands of " + handSize + " while preserving physical cards", () => {
        const deck = createDeck(3, {museum: 20});
        const original = deck.slice();
        const hands = dealStartingHands(deck, 3, {handSize, balanced: true});
        for (const hand of hands) {
            assert.equal(hand.length, handSize);
            for (const kind of [4, 5, 6, 8, 9])
                assert.ok(hand.filter(card => card.kind === kind).length <= Math.ceil(handSize / 5));
        }
        const dealt = new Set(hands.flat());
        assert.equal(dealt.size, handSize * 3);
        assert.ok([...dealt].every(card => original.includes(card)));
        assert.deepEqual(deck, original.filter(card => !dealt.has(card)));
    });
}

test("fixed specials are dealt first and the remaining three or four cards have distinct colors", () => {
    for (const handSize of [5, 6]) {
        const hands = dealStartingHands(createDeck(2, {museum: 12}), 2,
            {balanced: true, exactUnique: true, minUnique: 2, handSize});
        for (const hand of hands) {
            assert.equal(hand.length, handSize);
            assert.equal(hand.filter(card => card.kind === 9).length, 2);
            assert.equal(new Set(hand.filter(card => card.kind !== 9).map(card => card.kind)).size, handSize - 2);
        }
    }
});

test("balanced dealing randomizes both color selection and physical copies from the same deck", t => {
    const deck = ["manor", "temple", "tavern", "fortress", "museum"].flatMap(type =>
        Array.from({length: 4}, () => ({type, kind: setup.districts[type].type, cost: setup.districts[type].cost})));
    let sample = 0;
    t.mock.method(Math, "random", () => sample);
    const deal = () => dealStartingHands(deck.slice(), 2, {balanced: true, handSize: 2})[0];
    const first = deal();
    sample = 0.5;
    const second = deal();
    assert.notDeepEqual(new Set(first.map(card => card.kind)), new Set(second.map(card => card.kind)));
    const firstNoble = first.find(card => card.kind === 4);
    const secondNoble = second.find(card => card.kind === 4);
    assert.ok(firstNoble && secondNoble);
    assert.notStrictEqual(firstNoble, secondNoble);
});

test("joint allocation leaves scarce colors for other hands, whichever seat holds the crown", () => {
    const starting = {balanced: true, handSize: 2, firstCrownReduction: {cards: 1}};
    // Stable order tries the sole noble card for the crown before the full hand requests it.
    const plan = setup.getBalancedStartingPlan({4: 1, 5: 2}, 2, starting);
    assert.deepEqual(plan.map(quotas => [quotas[4], quotas[5]]), [[0, 1], [1, 1]]);
    for (const crown of [0, 1]) {
        const deck = createDeck(2, {}, {manor: 1, temple: 2});
        const hands = dealStartingHands(deck, 2, starting, crown);
        assert.deepEqual(hands[crown].map(card => card.kind), [5]);
        assert.deepEqual(hands[1 - crown].map(card => card.kind).sort(), [4, 5]);
        assert.equal(deck.length, 0);
    }
});

test("five basic cards cover all four colors before any color repeats", () => {
    for (const [exactUnique, specials, minUnique] of [[false, {}, 0], [true, {museum: 12}, 0], [true, {museum: 12}, 2]]) {
        const deck = createDeck(4, specials);
        const hands = dealStartingHands(deck, 4, {balanced: true, handSize: 5 + minUnique, exactUnique, minUnique,
            firstCrownReduction: {cards: 1}}, 2);
        hands.forEach((hand, slot) => {
            assert.equal(hand.filter(card => card.kind === 9).length, minUnique);
            const counts = [4, 5, 6, 8].map(kind => hand.filter(card => card.kind === kind).length);
            assert.deepEqual(counts.sort(), [1, 1, 1, slot === 2 ? 1 : 2]);
        });
    }
});

test("five remaining cards in exact mode allow a repeated basic color", () => {
    const deck = createDeck(2, {museum: 4}, {manor: 4, temple: 4, tavern: 2});
    const hands = dealStartingHands(deck, 2, {balanced: true, handSize: 7, minUnique: 2, exactUnique: true});
    for (const hand of hands)
        assert.deepEqual(hand.map(card => card.kind).sort(), [4, 4, 5, 5, 6, 9, 9]);
});

test("the crown recalculates its color cap and guaranteed specials count towards the cap", () => {
    const deck = createDeck(2, {museum: 8});
    const original = deck.slice();
    const starting = {balanced: true, handSize: 6, minUnique: 2, firstCrownReduction: {cards: 1}};
    assert.throws(() => dealStartingHands(deck, 2, starting, 1), /цвет/);
    assert.deepEqual(deck, original);
    starting.minUnique = 1;
    const hands = dealStartingHands(deck, 2, starting, 1);
    assert.equal(hands[1].length, 5);
    assert.equal(new Set(hands[1].map(card => card.kind)).size, 5);
    assert.ok(hands[0].some(card => card.kind === 9));
});

test("a colorless Stone Bridge can fill one separate color slot alongside fixed specials", () => {
    const deck = createDeck(2, {museum: 4}, {manor: 2, temple: 2, stone_bridge: 2});
    const hands = dealStartingHands(deck, 2, {balanced: true, exactUnique: true, minUnique: 2, handSize: 5});
    for (const hand of hands)
        assert.deepEqual(hand.map(card => card.kind).sort(), [0, 4, 5, 9, 9]);
    assert.equal(deck.length, 0);
});

test("a sixth available color never adds a seventh card to a hand with two guaranteed specials", () => {
    const deck = createDeck(2, {museum: 4}, {...setup.getDefaultBasicCounts(), stone_bridge: 2});
    const hands = dealStartingHands(deck, 2, {balanced: true, handSize: 6, minUnique: 2});
    for (const hand of hands) {
        assert.equal(hand.length, 6);
        assert.equal(hand.filter(c => c.kind === 9).length, 2);
        assert.equal(new Set(hand.map(c => c.kind)).size, 5);
    }
});

test("a shared color shortage rejects the entire deal before consuming cards", () => {
    const deck = createDeck(2, {}, {manor: 8, temple: 1});
    const original = deck.slice();
    assert.throws(() => dealStartingHands(deck, 2, {handSize: 2, balanced: true}), /цвет/);
    assert.deepEqual(deck, original);
});

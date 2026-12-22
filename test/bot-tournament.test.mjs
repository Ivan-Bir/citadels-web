import test from "node:test";
import assert from "node:assert/strict";
import {getLineup, runBlock, seating} from "../bot/tools/bot-tournament.mjs";
import {playMatch} from "../bot/tools/bot-match.mjs";
import {adaptiveFactories, strategyFactories, strategies} from "../bot/strategies.mjs";
import {createBot} from "../bot/index.mjs";
import api from "../public/setup.js";

test("every strategy plays each seat twice in ten different circular orders", () => {
    for (let block = 0; block < 10; block++) {
        const orders = Array.from({length: 10}, (_, i) => seating(block, i));
        const circles = orders.map(order => {
            const start = order.indexOf(0);
            return order.slice(start).concat(order.slice(0, start)).join("");
        });
        assert.equal(new Set(circles).size, 10);
        for (let id = 0; id < 5; id++) {
            const bySeat = Array(5).fill(0);
            const previous = Array(5).fill(0);
            for (const order of orders) {
                const position = order.indexOf(id);
                bySeat[position]++;
                previous[order[(position + 4) % 5]]++;
                previous[order[(position + 3) % 5]]++;
            }
            assert.ok(bySeat.every(n => n === 2));
            assert.ok(previous.every((n, other) => n === (id === other ? 0 : 5)));
        }
    }
});

test("crown and role randomness change independently of the fixed district deal", () => {
    const start = (crown, dealSeed, seed) => {
        let cards, offer;
        playMatch({seed, dealSeed, crown, factories: strategyFactories, onDeal(deal) {cards = deal;},
            onDecision(move, view) {
                if (offer) return;
                assert.equal(view.room.king, crown);
                assert.equal(view.slot, crown);
                assert.deepEqual(view.player.hand.map(c => c.type), cards.hands[crown]);
                assert.ok(!("districtDeck" in view.room) && !("deal" in view));
                offer = view.player.choose;
            }});
        return {cards, offer};
    };
    const first = start(0, 71, 123);
    for (let i = 1; i < 5; i++) assert.deepEqual(start(i, 71, 123), first);
    const next = start(2, 71, 456);
    assert.deepEqual(next.cards, first.cards);
    assert.notDeepEqual(next.offer, first.offer);
    const shuffled = start(0, 72, 123);
    assert.notDeepEqual(shuffled.cards.deck, first.cards.deck);
    assert.notDeepEqual(shuffled.cards.hands, first.cards.hands);
    assert.deepEqual(shuffled.offer, first.offer);
});

test("the balanced profile uses the unmodified policy and the other four are distinct", () => {
    const traces = factories => {
        const actions = [];
        playMatch({seed: 2317, factories, onDecision(move, view) {actions.push([view.slot, move.event, move.args]);}});
        return actions;
    };
    assert.deepEqual(strategies[4].weights, {});
    const base = traces(Array(5).fill(createBot));
    assert.deepEqual(traces(Array(5).fill(strategyFactories[4])), base);
    assert.equal(new Set(strategyFactories.map(bot => JSON.stringify(traces(Array(5).fill(bot))))).size, 5);
});

test("controls use the original phase-aware policy and separate bots for repeated profiles", () => {
    for (const key of ["control-mixed", "control-equal"]) {
        const {profiles, factories} = getLineup(key);
        assert.equal(new Set(profiles.map(p => p.id)).size, 5);
        assert.equal(new Set(factories.map(make => make(api))).size, 5);
        for (let i = 0; i < 5; i++) {
            const tempo = key === "control-equal" || i === 2;
            assert.equal(profiles[i].policy, tempo ? "late_tempo" : "balanced");
            assert.equal(factories[i], tempo ? adaptiveFactories[2] : strategyFactories[4]);
        }
    }
    assert.throws(() => getLineup("unknown"), /Unknown tournament lineup/);
});

test("both controls share all starts, including the focal bot's seat and crown position", () => {
    const schedule = key => {
        const {dealId, games} = runBlock(2, 1, undefined, key);
        return {dealId, starts: games.map(({seed, crown, interval, initialOffer, rows}) =>
            [seed, crown, interval, initialOffer, rows.map(r => r.strategy)])};
    };
    const mixed = schedule("control-mixed");
    assert.deepEqual(schedule("control-equal"), mixed);
    assert.equal(mixed.starts.filter(([, crown, , , order]) => order[crown] === 2).length, 10);
});

test("variant measurements reconcile public payouts, setup and special bonuses", () => {
    const block = runBlock(0, 1, undefined, true);
    assert.equal(block.checked, 50);
    for (const {rows, rounds} of block.games) {
        assert.equal(rows.filter(r => r.firstSetup).length, 1);
        assert.ok(rows.some(r => r.colorGold > 0));
        for (const r of rows) {
            if (r.firstSetup || r.firstCity) assert.ok(r.setupRound > 0 && r.setupRound <= rounds);
            assert.ok(r.resourceDistricts <= r.specialDistricts);
            assert.equal(r.specialPoints, Object.entries(r.bonuses)
                .filter(([id]) => !["secret_vault", "first_city", "completed_city", "all_colors"].includes(id))
                .reduce((sum, [, points]) => sum + points, 0));
        }
    }
});

test("a second pass preserves the district deal and seating but uses independent role seeds", () => {
    const block = runBlock(1, 1, undefined, "adaptive", 2);
    assert.equal(block.checked, 100);
    const seeds = new Set(block.games.map(g => g.seed));
    assert.equal(seeds.size, 20);
    for (let i = 0; i < 50; i++) {
        const a = block.games[i], b = block.games[i + 50];
        assert.equal(a.pass, 0);
        assert.equal(b.pass, 1);
        assert.equal(a.crown, b.crown);
        assert.equal(a.interval, b.interval);
        assert.deepEqual(a.rows.map(r => r.strategy), b.rows.map(r => r.strategy));
        assert.notEqual(a.seed, b.seed);
    }
});

// Compare the first changed decision per seat with changing the policy for
// the whole game. Retain one deal at a time. Nothing is written to disk.
import assert from "node:assert/strict";
import {parseArgs} from "node:util";
import {pathToFileURL} from "node:url";
import {createBot, defaultWeights} from "../index.mjs";
import {playMatch} from "./bot-match.mjs";

const seats = 5;
const credit = (game, slot) => game.winners.includes(slot) ? 1 / game.winners.length : 0;
const signature = (slot, move) => JSON.stringify([slot, move.revision, move.event, move.args]);

function totals() {
    return {pairs: 0, gained: 0, lost: 0, creditDelta: 0, pointsDelta: 0};
}

function add(stats, delta, points) {
    stats.pairs++;
    if (delta > 0) stats.gained++;
    if (delta < 0) stats.lost++;
    stats.creditDelta += delta;
    stats.pointsDelta += points;
}

function replay(seed, original, changed, prefix, pivot, once) {
    const factories = Array(seats).fill(original);
    let step = 0;
    factories[pivot.slot] = once ? api => {
        const bot = original(api);
        return {decide(view) {
            const move = bot.decide(view);
            if (step !== pivot.step) return move;
            assert.equal(signature(view.slot, move), prefix[step]);
            return pivot.alternative;
        }};
    } : changed;
    const game = playMatch({seed, factories, onDecision(move, view) {
        if (step <= pivot.step) {
            const expected = step === pivot.step ? signature(pivot.slot, pivot.alternative) : prefix[step];
            assert.equal(signature(view.slot, move), expected, "Replay diverged before or at the comparison");
        }
        step++;
    }});
    assert.ok(step > pivot.step);
    return game;
}

export function experiment({deals = 100, seed = 1, weight = "handProtection",
    from = 0, to = defaultWeights[weight], onPair} = {}) {
    if (!Number.isSafeInteger(deals) || deals < 1 || !Number.isSafeInteger(seed) || seed < 1 ||
        seed + deals > 2147483647) throw new RangeError("Invalid seed range");
    const original = api => createBot(api, {[weight]: from});
    const changed = api => createBot(api, {[weight]: to});
    const action = totals(), policy = totals();
    const bySeat = Array.from({length: seats}, () => ({action: totals(), policy: totals()}));
    const byChoice = new Map();
    let squares = 0;
    for (let deal = seed; deal < seed + deals; deal++) {
        const prefix = [];
        const pivots = new Map();
        const observers = [];
        const factories = Array.from({length: seats}, (_, slot) => api => {
            observers[slot] = changed(api);
            return original(api);
        });
        const base = playMatch({seed: deal, factories, onDecision(move, view) {
            const {slot, room} = view;
            const key = signature(slot, move);
            // Shadow policies see precisely the same player messages until
            // their first disagreement. The final result cannot select a pivot.
            if (!pivots.has(slot)) {
                const alternative = observers[slot].decide(view);
                if (signature(slot, alternative) !== key) {
                    const label = m => m.event === "take-character" ? view.player.choose[m.args[0]] :
                        ["kill-character", "rob-character", "take-resources"].includes(m.event) ? m.args[0] : m.event;
                    pivots.set(slot, {step: prefix.length, slot, round: room.roundNumber, role: room.currentCharacter,
                        gold: room.playerGold[slot], cards: room.playerHand[slot], move, alternative,
                        choice: move.event + " " + label(move) + " → " + label(alternative)});
                }
            }
            prefix.push(key);
        }});
        let dealDelta = 0;
        for (let slot = 0; slot < seats; slot++) {
            const pivot = pivots.get(slot);
            if (!pivot) {
                // Deterministic bots chose identically for this entire deal.
                add(policy, 0, 0);
                add(bySeat[slot].policy, 0, 0);
                continue;
            }
            const single = replay(deal, original, changed, prefix, pivot, true);
            const full = replay(deal, original, changed, prefix, pivot, false);
            const diff = game => [credit(game, slot) - credit(base, slot), game.scores[slot] - base.scores[slot]];
            const singleDiff = diff(single), fullDiff = diff(full);
            add(action, ...singleDiff);
            add(policy, ...fullDiff);
            add(bySeat[slot].action, ...singleDiff);
            add(bySeat[slot].policy, ...fullDiff);
            if (!byChoice.has(pivot.choice)) byChoice.set(pivot.choice, totals());
            add(byChoice.get(pivot.choice), ...singleDiff);
            dealDelta += fullDiff[0] / seats;
            onPair?.({seed: deal, ...pivot, singleDiff, fullDiff});
        }
        // One independent unit per deal, since all five seats share its initial conditions.
        squares += dealDelta ** 2;
    }
    const mean = policy.creditDelta / policy.pairs;
    const se = deals > 1 ? Math.sqrt(Math.max(0, squares / deals - mean ** 2) / (deals - 1)) : null;
    return {weight, from, to, seed, deals, matches: deals + 2 * action.pairs, action, policy,
        policyDeltaPP: 100 * mean, approx95PP: deals >= 30 && se > 0 ?
            [100 * (mean - 1.96 * se), 100 * (mean + 1.96 * se)] : null,
        bySeat, byChoice: Object.fromEntries(byChoice)};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const {values} = parseArgs({options: Object.fromEntries(
        ["seed", "deals", "weight", "from", "to"].map(key => [key, {type: "string"}]))});
    const options = Object.fromEntries(Object.entries(values).map(([key, v]) => [key, key === "weight" ? v : Number(v)]));
    console.log(JSON.stringify(experiment(options), null, 2));
}

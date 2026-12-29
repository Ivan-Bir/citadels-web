import {buildLimit, characterRules} from "./characters.mjs";
import {combinations, districtCard} from "./draw.mjs";
import {changedStanding} from "./standings.mjs";

// Reuse one set of unseen hands for every candidate role. Look at a
// complete pair of builds when an opponent can still race from two back.
// Each sample is independent of the actual deal and of engine randomness
export function replyHands(ctx, p, sampleCount = 12) {
    const pool = [];
    for (const [type, copies] of Object.entries(ctx.unseen.counts)) {
        if (!copies) continue;
        const card = districtCard(ctx.api, type);
        for (let i = 0; i < copies; i++) pool.push(card);
    }
    const known = p.known.map(id => districtCard(ctx.api, id));
    const unknown = Math.max(0, p.cards - known.length);
    const width = ctx.api.getResourceCardCount(p.city, ctx.setup.rules);
    const {districtDeckCount: deck, districtDiscardCount: discard} = ctx.room;
    const seen = Math.min(deck + discard, width + 7);
    const recycled = seen > deck ? (ctx.knownDiscard ?? []).slice(0, discard).map(id => districtCard(ctx.api, id)) : [];
    let state = 71;
    return Array.from({length: sampleCount}, (_, i) => {
        const cards = [...pool];
        // Known discards cannot be in the hand or on top of the old
        // deck. Fill the unknown slots before shuffling the discard
        const count = Math.min(pool.length, unknown + (recycled.length ? deck + discard - recycled.length : seen));
        for (let j = 0; j < count; j++) {
            state = state * 16807 % 2147483647;
            const pos = state / 2147483647;
            const k = j + Math.floor((j ? pos : (i + pos) / sampleCount) * (cards.length - j));
            [cards[k], cards[j]] = [cards[j], cards[k]];
        }
        const draw = cards.slice(unknown, count);
        if (recycled.length) {
            draw.push(...recycled);
            for (let j = deck; j < Math.min(seen, draw.length); j++) {
                state = state * 16807 % 2147483647;
                const k = j + Math.floor(state / 2147483647 * (draw.length - j));
                [draw[k], draw[j]] = [draw[j], draw[k]];
            }
            draw.length = Math.min(seen, draw.length);
        }
        // Disjoint slices of a random permutation are equally likely
        // resource draws, conditional on the same hand and visible prefix
        const branches = {};
        // Extend the shuffle beyond the Scholar row with its own random
        // stream so changing the horizon does not change the sampled hands
        let suffix = state;
        const endOfDeck = Math.min(deck, pool.length - unknown, 7 + 3 * width);
        for (let j = unknown + draw.length; j < unknown + endOfDeck; j++) {
            suffix = suffix * 48271 % 2147483647;
            const k = j + Math.floor(suffix / 2147483647 * (cards.length - j));
            [cards[k], cards[j]] = [cards[j], cards[k]];
            draw.push(cards[j]);
        }
        for (const prefix of [0, 2, 7]) {
            if (!unknown && !prefix) continue;
            const end = prefix < deck ? deck : deck + discard;
            const rows = [];
            for (let start = prefix; rows.length < 3 && start + width <= Math.min(draw.length, end); start += width)
                rows.push(draw.slice(start, start + width));
            if (rows.length > 1) branches[prefix] = rows;
        }
        return {hand: known.concat(cards.slice(0, unknown)), draw: draw.slice(0, seen), branches};
    });
}

function bestLine(ctx, p, role, hand, gold) {
    const {api, setup, room} = ctx;
    const limit = buildLimit(role);
    const tax = role !== "9_3" && room.characterInGame.includes("9_3");
    const balance = coins => coins - Number(tax && coins > 0);
    const saved = (gold - p.gold) * p.treasury + (hand.length - p.cards) * api.countDistricts(p.city, "map_room");
    let best = {points: saved, finish: 0};
    const legal = (city, card) => card.type !== "secret_vault" && card.type !== "mirror_hall" &&
        !api.getCharacterBuildRestriction(role, card) && api.canAddDistrict(city, card.type, setup.rules,
            {ignoreLimit: characterRules(role).duplicates || !!api.countDistricts(city, "quarry")});
    const free = c => c.type === "stable" || api.hasUnlimitedColorBuild(role, c);
    for (const [i, card] of hand.entries()) {
        const price = api.getBuildCost(p.city, card);
        if (price > gold || !legal(p.city, card)) continue;
        const city = [...p.city, card];
        const left = balance(gold - price);
        function score(line, coins, paid) {
            const complete = api.getCityDistrictCount(line) >= room.citySize;
            const spent = line.length - p.city.length;
            const change = changedStanding(ctx, p, line, coins + (role === "6_2" ? paid : 0),
                hand.length - spent);
            const gain = change.total - p.points + (complete ? setup.rules.bonuses.firstCity : 0);
            if (gain > best.points) best = {points: gain, finish: Number(complete)};
        }
        score(city, left, price);
        // Completing a city does not end the character's turn
        if (!left && !api.countDistricts(city, "factory")) continue;
        for (const [j, other] of hand.entries()) {
            if (j === i) continue;
            if (limit < 2 && !free(card) && !free(other)) continue;
            const payment = api.getBuildCost(city, other);
            if (payment <= left && legal(city, other)) score([...city, other], balance(left - payment), price + payment);
        }
    }
    return best;
}

// The Scholar adds up to six rejected cards to the discard. When a
// resource draw crosses the shuffle, enumerate the subsets of those
// cards and use the sampled prefix for the rest of the old discard
function scholarDraws(remaining, old, visible, kept, width, rows) {
    const rejected = visible.filter((_, j) => j !== kept);
    const draw = Math.min(width - remaining, old + rejected.length);
    const total = combinations(old + rejected.length, draw);
    const outcomes = [];
    function visit(start, picked) {
        const others = draw - picked.length;
        if (others <= old) {
            const chance = combinations(old, others) / total;
            for (const row of rows)
                outcomes.push({cards: row.slice(0, remaining + others).concat(picked), chance});
        }
        if (!others) return;
        for (let i = start; i < rejected.length; i++) visit(i + 1, picked.concat(rejected[i]));
    }
    visit(0, []);
    return outcomes;
}

export function finishingReply(ctx, p, role, samples, gold) {
    // With only one ordinary build, keep the exact single-card estimate
    // unless a free build is known or granted by the character
    if (!samples?.length || buildLimit(role) < 1 || p.left === 2 && buildLimit(role) < 2 &&
        !["4_4", "6_3"].includes(role) && !samples.some(s => s.hand.some(c => c.type === "stable"))) return;
    const width = ctx.api.getResourceCardCount(p.city, ctx.setup.rules);
    const money = ctx.api.getResourceGold(p.city, ctx.setup.rules);
    const library = ctx.api.countDistricts(p.city, "library");
    const prefix = role === "7_3" ? 7 : role === "7_1" ? 2 : 0;
    const types = cards => cards.map(c => c.type).sort().join();
    const groups = new Map();
    for (const {hand, draw, branches} of samples) {
        const visible = draw.slice(0, prefix);
        const key = types(hand) + "/" + types(visible);
        if (!groups.has(key)) groups.set(key, {hand, visible, rows: [], count: 0});
        const group = groups.get(key);
        group.count++;
        group.rows.push(...(branches?.[prefix] ?? [draw.slice(prefix, prefix + width)]));
    }
    let gain = 0, finish = 0;
    for (const {hand, visible, rows, count} of groups.values()) {
        // The Scholar commits to a card before taking the resource
        const scholar = role === "7_3" && visible.length;
        // A shuffle during the Scholar's inspection can leave enough
        // cards for the resource without recycling any new rejects
        const {districtDeckCount: deck, districtDiscardCount: discard} = ctx.room;
        const crossed = deck < visible.length;
        const remaining = deck + (crossed ? discard : 0) - visible.length;
        const recycle = scholar && remaining < width;
        const ordinary = recycle ? null : rows.map(cards => ({cards, chance: 1}));
        let best;
        for (const [i, kept] of (scholar ? visible : [null]).entries()) {
            const held = hand.concat(kept ?? visible);
            const cash = bestLine(ctx, p, role, held, gold + money);
            if (!best || cash.points > best.points) best = cash;
            let points = 0, closes = 0;
            const outcomes = ordinary ?? scholarDraws(remaining, crossed ? 0 : discard, visible, i, width, rows);
            const evaluated = recycle && !library ? new Map() : null;
            for (const {cards: rest, chance} of outcomes) {
                if (!rest.length) continue;
                let cards;
                for (const add of library ? [rest] : rest) {
                    const value = evaluated?.get(add.type) ?? bestLine(ctx, p, role, held.concat(add), gold);
                    evaluated?.set(add.type, value);
                    if (!cards || value.points > cards.points) cards = value;
                }
                points += chance * cards.points;
                closes += chance * cards.finish;
            }
            if (points / rows.length > best.points) best = {points: points / rows.length, finish: closes / rows.length};
        }
        gain += best.points * count;
        finish += best.finish * count;
    }
    return {finish: finish / samples.length, gain: gain / samples.length};
}

// Compare the strongest reply on each *joint* draft, before averaging.
// The same attack policy applies to all paths seen as the same offer.
// Stopping an unpicked role has no effect on anyone's score
export function roundReplies(ctx, tree, choice, attack) {
    const {me, rivals} = ctx;
    const bySlot = new Map([me, ...rivals].map(p => [p.slot, p]));
    const seats = tree.seats.map(({slot}) => bySlot.get(slot));
    const pending = seats.map(p => p !== me && (p.left <= 2 || p.slot === ctx.threatSlot));
    const cutoff = Math.max(...rivals.map(p => p.points));
    const planned = attack ?? choice.possession?.role;
    let pressure = 0, mass = 0, finishBefore = 0, damage = 0;
    for (const node of tree.nodes) {
        let worst = 0, earlier = 0, exposure = 0;
        for (let i = 0; i < seats.length; i++) {
            const p = seats[i], role = node.picks[i];
            if (p === me) continue;
            const plan = tree.outlook[p.slot][role];
            if (role === "1_2" && node.witch) {
                // A caught builder keeps the resource. The Witch now
                // uses her own city, hand size and income at that rank
                let gain = 0, closure = 0;
                for (const borrowed of node.picks) {
                    const chance = node.witch.spell[borrowed];
                    if (!chance) continue;
                    const acting = tree.outlook[p.slot][borrowed];
                    gain += chance * acting.gain;
                    if (borrowed < choice.role) closure += chance * acting.finish;
                    if (acting.trade?.slot === me.slot) exposure += chance * Math.max(0,
                        acting.trade.damage - acting.trade.cost * ctx.incomeWeight * 0.5);
                }
                earlier = Math.max(earlier, closure);
                worst = Math.max(worst, p.points - cutoff + gain + closure);
                continue;
            }
            const stop = planned === role ? 1 : node.witch?.spell[role] ?? node.assassin?.kill[role] ?? 0;
            const acts = 1 - stop;
            if (plan.trade?.slot === me.slot)
                exposure += acts * Math.max(0, plan.trade.damage - plan.trade.cost * ctx.incomeWeight * 0.5);
            if (!pending[i]) continue;
            const early = role < (choice.possession?.role ?? choice.role);
            if (early) earlier = Math.max(earlier, acts * plan.finish);
            const finish = early ? plan.finish * 2 : plan.finish;
            const score = p.points - cutoff + acts * (plan.gain + finish);
            worst = Math.max(worst, score);
        }
        mass += node.mass;
        pressure += node.mass * worst;
        finishBefore += node.mass * earlier;
        damage += node.mass * exposure;
    }
    return {planned, pressure: pressure / mass, finishBefore: finishBefore / mass, damage: damage / mass};
}

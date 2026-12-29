import {districtCard} from "./draw.mjs";
import {assassin, magistrate, possession, witch} from "./duel-weights.mjs";

const models = new Map([
    ["1_1,2_3,3_2,4_4,5_4,6_2,7_2,8_1", assassin],
    ["1_2,2_2,3_2,4_1,5_1,6_2,7_4,8_1", witch],
    ["1_3,2_3,3_4,4_4,5_1,6_2,7_1,8_2", magistrate]
]);

// Only use a trained value in the range of ordinary games we evaluated
// Compare card counts, never room names, preset IDs, timers or identities
const basic = {manor: 4, castle: 4, palace: 3, docks: 2, harbor: 4, town_hall: 2, temple: 1, church: 3,
    monastery: 3, cathedral: 2, watchtower: 3, prison: 3, barracks: 3, fortress: 2, seminary: 2,
    sloboda: 2, papal_residence: 1, citadel: 2};
const unique = {haunted_quarter: 1, keep: 2, framework: 1, arsenal: 2, observatory: 1, poor_house: 1,
    basilica: 1, museum: 1, well_of_wishes: 1, factory: 1, capitol: 1, necropolis: 1, forgery: 1,
    laboratory: 1, school_of_magic: 1, den_of_thieves: 1, dragon_gate: 1, park: 1, great_wall: 1,
    judicial_chamber: 1, flea_market: 3, old_chest: 2, masons_guild: 1};

function distance(actual, expected) {
    let diff = 0;
    for (const id of new Set([...Object.keys(actual), ...Object.keys(expected)]))
        diff += Math.abs((actual[id] ?? 0) - (expected[id] ?? 0));
    return diff;
}

function modelFor({players, room, setup}) {
    const roster = room.characterInGame.join();
    const model = models.get(roster);
    if (!model || players !== 2 || setup.characters.join() !== roster || room.buildingBan || room.citySize !== 7) return;
    const {rules, starting, districts} = setup;
    const {firstCity, otherCities, allColors} = rules.bonuses;
    if (rules.resourceGold !== 2 || rules.resourceCards !== 2 || firstCity !== 4 || otherCities !== 2 || allColors !== 3 || rules.duplicateLimit || rules.preventRoyalDiscard ||
        rules.preventRepeatedRandomDiscard || rules.predictableDiscard || rules.diplomatCompleteCity ||
        rules.magistrateOverLimit || starting.balanced || starting.gold !== 2 || starting.handSize !== 4 ||
        !starting.exactUnique || starting.minUnique !== 1 || starting.firstCrownReduction.gold ||
        starting.firstCrownReduction.cards || districts.unique.theater) return;
    const expected = model === magistrate ? {...unique, framework: 3} : unique;
    if (distance(districts.basic, basic) + distance(districts.unique, expected) <= 8) return model;
}

// The same hands are used for every branch. Previously seen cards have
// already been removed from unseen. The first draw is stratified across
// the pool and the remaining draws are made without replacement
export function rivalHands({api, room, unseen, rivals: [rival]}, count = 4) {
    const known = rival.known.map(id => districtCard(api, id));
    const missing = rival.cards - known.length;
    const first = room.roundNumber === 1;
    const specials = 1 - known.filter(c => c.kind === 9).length;
    if (missing < 0 || missing > unseen.total || (first && (specials < 0 || specials > missing))) return [];
    if (!missing) return [known];
    const basicPool = [], specialPool = [];
    for (const id of Object.keys(unseen.counts).sort()) {
        const card = districtCard(api, id);
        const pool = card.kind === 9 ? specialPool : basicPool;
        for (let n = 0; n < unseen.counts[id]; n++) pool.push(card);
    }
    if (first && (specials > specialPool.length || missing - specials > basicPool.length)) return [];
    const hands = [];
    let seed = 293 + room.roundNumber * 1907 + rival.cards * 89;
    for (let j = 0; j < count; j++) {
        const hand = known.slice();
        const plain = basicPool.slice(), rare = specialPool.slice();
        for (let i = 0; i < missing; i++) {
            seed = seed * 48271 % 2147483647;
            const random = seed / 2147483647;
            const choices = first ? (i < specials ? rare : plain) : null;
            const size = choices ? choices.length : plain.length + rare.length;
            if (!size) return [];
            let index = Math.floor(size * (i ? random : (j + random) / count));
            const pool = choices ?? (index < plain.length ? plain : rare);
            if (!choices && pool === rare) index -= plain.length;
            hand.push(pool.splice(index, 1)[0]);
        }
        hands.push(hand);
    }
    return hands;
}

function describe(api, rules, city, hand, gold, left, score) {
    const has = id => Number(city.some(c => c.type === id));
    const amount = n => Math.min(2, n / 3);
    const next = gold + api.getResourceGold(city, rules);
    const income = [4, 5, 8].map(k => api.getColorIncome(city, k));
    const costs = hand.filter(c => api.canAddDistrict(city, c.type, rules))
        .map(c => api.getBuildCost(city, c)).sort((a, b) => a - b);
    const gift = Math.max(0, ...city.map(c => c.type === "keep" ? 0 :
        c.cost + (c.exposition?.length ?? 0) + 3 * Number(c.type === "dragon_gate")));
    const collector = hand.filter(c => !api.getCharacterBuildRestriction("7_4", c) &&
        api.canAddDistrict(city, c.type, rules));
    const high = hand.filter(c => c.cost >= 5);
    const size = city.length;
    return [(score - 12) / 12, (left - 4) / 3, Number(left === 1), Number(left <= 2),
        amount(gold), Number(gold === 0), amount(hand.length), Number(!hand.length),
        ...income.map(n => n / 2), gift / 6, has("great_wall"), has("laboratory"),
        has("framework"), has("masons_guild"), has("flea_market"), has("factory"),
        Number(api.getPoorHouseIncome(city) > 0), has("old_chest"), has("park"), amount(high.length),
        Number(hand.some(c => c.type === "arsenal")), Number(hand.some(c => c.type === "dragon_gate")),
        Number(hand.some(c => c.type === "den_of_thieves" || c.type === "necropolis")),
        Math.min(1, Math.max(0, ...costs.filter(cost => cost <= next)) / 5),
        Math.min(1, Math.max(0, ...costs.filter(cost => cost <= next + 2)) / 5),
        Number(costs.length >= 2 && costs[0] <= next && costs[0] + costs[1] <= next + 2),
        Number(collector.some(c => api.getBuildCost(city, c) <= next)),
        Number(next >= 4), Number(next >= 6), Number(size > 0 && new Set(city.map(c => c.kind)).size >= 4)];
}

// Cache the contribution of the 32 features per player. Each leaf adds
// just six one-hot decisions in chronological order to each hidden unit
function project(rows, w, width, inputs) {
    const bias = inputs * width;
    return rows.map(row => {
        const units = w.slice(bias, bias + width);
        for (let i = 0; i < row.length; i++) {
            if (!row[i]) continue;
            const offset = i * width;
            for (let h = 0; h < width; h++) units[h] += w[offset + h] * row[i];
        }
        return units;
    });
}

// The Witch sees two missing pairs, never which role was kept. Include
// both decoys in the denominator. A missed spell is public evidence too
function spellOdds(ctx, crown) {
    const calls = (crown ? ctx.duel.ownCalls : ctx.duel.spells) ?? {};
    const weights = (role, early) => {
        const prior = early ? [0, 0, 0.42, 0.45, 0.33, 0.12, 0.14, 0.2, 0.35] :
            [0, 0, 0.34, 0.52, 0.22, 0.1, 0.12, 0.11, 0.24];
        return prior[role[0]] * (1 + 1.5 * Math.min(3, calls[role] ?? 0));
    };
    const first = ctx.room.characterInGame.map(id => weights(id, true));
    const last = ctx.room.characterInGame.map(id => weights(id, false));
    const sum = ctx.duel.first.reduce((total, id) => total + Number(id[0]) - 1, 0);
    return (b, ban, d, taken) => {
        const unchosen = sum - taken;
        const mass = first[b] + first[ban] + last[d] + last[unchosen];
        return [first[b] / mass, last[d] / mass];
    };
}

// 64 position inputs and six 8-way choices. The conditional regression
// also has 8 spell targets and 3 outcomes (miss, first pick, last pick)
function regression(rows, w, crown, odds) {
    const width = odds ? 64 : 48;
    const inputs = odds ? 123 : 112;
    const bases = project(rows, w, width, inputs);
    const end = (inputs + 1) * width;
    return (a, b, ban, c, veto, d) => {
        const early = (112 + b) * width, late = (112 + d) * width, miss = 120 * width;
        const spell = odds && a === 0 && odds(b, ban, d, (crown ? a : 0) + b + ban + c + veto + d);
        const x = (64 + a) * width, y = (72 + b) * width, z = (80 + ban) * width;
        const u = (88 + c) * width, v = (96 + veto) * width, s = (104 + d) * width;
        let total = 0;
        for (let h = 0; h < width; h++) {
            const draft = w[x + h] + w[y + h] + w[z + h] + w[u + h] + w[v + h] + w[s + h];
            let gain = 0;
            for (let i = 0; i < bases.length; i++) {
                const value = draft + bases[i][h];
                if (spell) {
                    const none = Math.max(0, value + w[miss + h]);
                    const hitFirst = Math.max(0, value + w[early + h] + w[miss + width + h]);
                    const hitLast = Math.max(0, value + w[late + h] + w[miss + 2 * width + h]);
                    gain += none + spell[0] * (hitFirst - none) + spell[1] * (hitLast - none);
                } else gain += Math.max(0, value);
            }
            total += gain * w[end + h];
        }
        return (crown ? 10 : -10) * (w[end + width] + total / bases.length);
    };
}

// The target is the change in position by the next draft, including
// who gets first choice. The exact tactical tree retains a separate vote
export function roundForecast(ctx) {
    const {duel, player, room, me, rivals: [rival], api, setup} = ctx;
    const n = player.choose.length;
    const crown = n === 7 || n === 4 || n === 3;
    if (room.phase !== 1 || room.currentPlayer !== ctx.slot || n < 2 || n > 7 ||
        player.action !== (n === 3 || n === 5 ? "discard" : "choose") || !duel?.first || duel.first.length !== (crown ? 7 : 6) ||
        n === 7 && player.choose.includes(room.characterInGame[0]) ||
        n <= 4 && duel.second?.length !== (crown ? 4 : 2)) return;
    const pool = n > 4 ? duel.first : duel.second;
    const offer = player.action === "discard" ? [...player.choose, player.character.at(-1)] : player.choose;
    const roster = room.characterInGame;
    if (new Set(duel.first).size !== duel.first.length || !duel.first.every(id => roster.includes(id)) ||
        new Set(offer).size !== pool.length || !pool.every(id => offer.includes(id)) ||
        n <= 4 && (!duel.first.includes(player.character[0]) || pool.includes(player.character[0]) ||
            !pool.every(id => duel.first.includes(id))) ||
        n === 2 && (!duel.first.includes(duel.ban) || duel.ban === player.character[0] || pool.includes(duel.ban))) return;
    const model = modelFor(ctx);
    if (!model) return;
    const hands = rivalHands(ctx);
    if (!hands.length) return;
    const features = (p, hand) => describe(api, setup.rules, p.city, hand, p.gold, p.left, p.points);
    const ours = features(me, player.hand);
    const rows = hands.map(hand => {
        const theirs = features(rival, hand);
        return crown ? ours.concat(theirs) : theirs.concat(ours);
    });
    if (!rows.every(row => row.every(Number.isFinite))) return;
    const base = regression(rows, model, crown);
    const conditional = model === witch && regression(rows, possession, crown, spellOdds(ctx, crown));
    const calls = duel.spells ?? {};
    const repeated = (calls["2_2"] ?? 0) + (calls["3_2"] ?? 0);
    const normal = Math.max(0.18, 0.55 - 0.23 * repeated);
    const rank = id => id.charCodeAt(0) - 49;
    return {
        weight: conditional ? 0.73 : 0.65,
        evaluate(first, reply, ban, second, veto, last) {
            const a = rank(first), b = rank(reply), x = rank(ban), c = rank(second), y = rank(veto), d = rank(last);
            const value = base(a, b, x, c, y, d);
            return conditional ? normal * value + (1 - normal) * conditional(a, b, x, c, y, d) : value;
        }
    };
}

// Pairwise choice probabilities fitted on 43,758 observed rounds per
// stage. The later choice has no deliberate ban. All balances are frozen
// at draft time, before the Witch collects a resource
const initial = {
    "2_2": [0.54, 0.07, -0.09, 0.05, 0.31, 0.24, -0.34, -0.35, 0.22, 0.17, 0.05, 0.09, -0.71, 0.29, -0.66, -0.71, 0.05, 0.03, -0.11],
    "3_2": [-0.3, -0.29, -0.42, -0.21, -0.04, -0.04, 0.17, -0.26, 0.04, 0.04, -0.01, 0.1, -1.29, 0.17, 0.59, 0.32, 0.09, -0.27, -0.01],
    "4_1": [0.81, 0.16, -0.23, -0.09, -0.15, -0.21, 0.31, 0.35, -0.76, -0.4, 0.12, -0.3, -0.74, -0.21, -0.12, -0.05, -0.04, 0.12, 0.07],
    "5_1": [-0.03, -0.33, 0.34, 0.03, 0.13, 0.27, 0.05, -0.09, -0.04, 0.25, 0.18, -0.28, -1, 0.1, 0.03, 0.18, 0.08, -0.1, -0.05],
    "6_2": [-0.68, 0.04, -0.09, 0.53, -0.45, -0.51, -0.15, 0.4, 0.09, 0.22, -0.09, -0.09, -0.6, -0.08, 0.1, 0.05, -0.17, -0.11, -0.05],
    "7_4": [0.01, 0.14, 0.08, -0.11, 0.03, 0.13, -0.41, -0.05, -0.01, -0.23, -0.05, 0, -0.95, -0.19, 0.07, 0.09, -0.02, 0.16, 0.01],
    "8_1": [-0.98, 0.34, 0.53, -0.08, 0.17, 0.16, 0.37, -0.01, 0.47, 0.1, -0.01, -0.11, -1.28, -0.05, -0.01, 0.06, -0.04, 0.11, 0.03]
};

const last = {
    "2_2": [-0.07, 0.12, -0.19, -0.13, 0.18, 0.05, 0.18, 0.01, 0.19, 0.07, 0.01, 0.07, -0.14, 0.19, 0.05, -0.14, 0.01, -0.01, -0.05],
    "3_2": [-0.22, -0.04, -0.24, -0.09, -0.02, 0.07, 0.18, -0.5, 0.09, 0.07, 0.02, 0.05, -0.22, -0.07, -0.02, 0.03, -0.08, 0.14, 0.02],
    "4_1": [0.27, 0.01, -0.12, -0.1, 0, 0.04, -0.14, -0.06, 0, -0.02, 0.06, -0.03, -0.06, -0.06, -0.03, 0.18, 0.05, 0.06, 0.05],
    "5_1": [-0.55, -0.29, 0.09, 0.07, 0.06, 0.11, 0.19, 0.24, 0.07, 0.39, 0.11, 0.06, -0.28, -0.02, 0.03, -0.02, 0, -0.02, 0.05],
    "6_2": [0.29, 0.1, 0.12, 0.19, -0.2, -0.23, -0.38, 0.24, -0.2, -0.39, -0.05, 0.12, -0.15, 0.02, -0.03, 0.01, -0.01, -0.16, -0.07],
    "7_4": [0.67, -0.12, 0.14, -0.07, 0.05, -0.06, 0, 0, -0.1, -0.13, -0.16, -0.23, -0.21, -0.04, -0.04, 0.02, 0.08, 0.05, 0.02],
    "8_1": [0.23, 0.19, 0.11, 0.04, -0.11, 0.02, -0.04, 0.07, -0.05, -0.1, 0, -0.03, -0.23, -0.13, 0, 0, -0.11, 0.2, 0.03]
};

export function witchRead(ctx, role, alternative, early) {
    const table = early ? initial : last;
    if (!table[role] || !table[alternative] || modelFor(ctx) !== witch) return;
    const {rivalGold, rivalCards, gold, cards, points, rivalPoints, frequency = {}, decoys = {}, ownCalls = {}} = ctx.duel;
    if (![rivalGold, rivalCards, gold, cards, points, rivalPoints].every(Number.isFinite)) return;
    const limit = n => Math.min(2, n / 3) - 1;
    const strength = id => (frequency[id] ?? 0) - (decoys[id] ?? 0);
    const habit = (strength("2_2") + strength("3_2") - strength("4_1")) / 2;
    const signal = id => Math.min(2, frequency[id] ?? 0);
    const pressure = id => Math.min(2, ownCalls[id] ?? 0);
    const score = id => {
        const data = [1, Number(ctx.room.roundNumber === 1), limit(rivalGold), limit(rivalCards), limit(gold),
            limit(cards), Number(!rivalCards), Number(!cards), Math.min(1.5, points / 20), Math.min(1.5, rivalPoints / 20),
            signal(id), Math.min(2, decoys[id] ?? 0), pressure(id), Math.max(-2, Math.min(2, habit)),
            pressure("4_1") - pressure("3_2"), pressure("2_2"), signal("2_2"), signal("4_1"), signal("3_2")];
        return data.reduce((sum, value, i) => sum + value * table[id][i], 0);
    };
    return 1 / (1 + Math.exp(score(alternative) - score(role)));
}

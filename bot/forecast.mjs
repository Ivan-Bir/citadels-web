import {income, buildLimit} from "./characters.mjs";
import {crownTerms} from "./emperor.mjs";
import {hitChance, unseenDistricts} from "./draw.mjs";
import {canAdd} from "./position.mjs";

// The observer knows each opponent's balance, hand size, and possibly
// some previously seen cards. Approximate one affordable build before
// rank five by the highest affordable price among those cards.
function balanceAfter(ctx, p, role, pool) {
    const {room, api} = ctx;
    if (role === room.assassined || role >= "5" || role <= room.currentCharacter && room.phase !== 1)
        return [[p.gold, 1]];
    const cash = api.getResourceGold(p.city, ctx.setup.rules);
    const collect = income({...ctx, me: p}, role);
    const coins = p.cards && p.gold < 5 || !room.districtDeckCount && !room.districtDiscardCount;
    const payment = role === "4_2" && p.cards && p.gold < 3 &&
        [ctx.me, ...ctx.rivals].some(q => q.slot !== room.king && q.slot !== p.slot && q.gold) ? 1 : 0;
    const budget = p.gold + (coins ? cash : 0) + collect + payment;
    if (room.buildingBan || buildLimit(role) < 1 || role === room.witched) return [[budget, 1]];
    const prices = new Map();
    const price = type => {
        const district = api.districts[type];
        const card = {type, cost: district.cost, kind: district.type};
        const cost = api.getBuildCost(p.city, card);
        return cost <= budget && canAdd(ctx, card, role, p.city) ? cost : -1;
    };
    const known = Math.max(-1, ...p.known.map(price));
    const sample = Math.min(pool.total, Math.max(0, p.cards - p.known.length) +
        (coins ? 0 : api.getResourceCardCount(p.city, ctx.setup.rules)));
    if (sample) for (const [type, count] of Object.entries(pool.counts)) {
        if (!count) continue;
        const cost = price(type);
        if (cost > known) prices.set(cost, (prices.get(cost) ?? 0) + count);
    }
    const outcomes = [];
    let hits = 0, cumulative = 0;
    function add(cost, share) {
        if (!share) return;
        let gold = budget - Math.max(0, cost);
        if (cost >= 0 && gold && ctx.setup.characters.includes("9_3")) gold--;
        if (!gold) gold += api.getPoorHouseIncome(p.city);
        if (cost < 0) gold += api.countDistricts(p.city, "artisans_court");
        outcomes.push([gold, share]);
    }
    for (const [cost, count] of [...prices].sort(([a], [b]) => b - a)) {
        hits += count;
        const chance = hitChance(pool.total, hits, sample);
        add(cost, chance - cumulative);
        cumulative = chance;
    }
    add(known, 1 - cumulative);
    return outcomes;
}

// Mix the possible roles of each seat once per decision. The draw and
// construction branches use the same assumptions about unseen hands.
function balances(ctx, rows) {
    const pool = ctx.unseen ?? unseenDistricts(ctx);
    return ctx.rivals.map(p => {
        const outcomes = new Map();
        for (const row of rows) {
            if (row.p !== p || !row.share || row.target.role === "5_2") continue;
            for (const [gold, chance] of balanceAfter(ctx, p, row.target.role, pool))
                outcomes.set(gold, (outcomes.get(gold) ?? 0) + row.share * chance);
        }
        const total = [...outcomes.values()].reduce((a, b) => a + b, 0);
        return {slot: p.slot, outcomes: total ? [...outcomes].map(([g, w]) => [g, w / total]) : [[p.gold, 1]]};
    });
}

function abbotRisk(holders, others, gold) {
    let chance = 0, richest = 0, loss = 0;
    for (const {actor, share} of holders) {
        chance += share;
        if (gold < actor.gold) continue;
        // Keep the probability of each possible tie for first. An unknown
        // choice among n equally rich targets costs us 1/n of a coin.
        let ties = [1];
        for (const p of others) {
            if (p.slot === actor.slot) continue;
            let less = 0, equal = 0;
            for (const [cash, weight] of p.outcomes) {
                if (cash < gold) less += weight;
                if (cash === gold) equal += weight;
            }
            const next = Array(ties.length + 1).fill(0);
            ties.forEach((mass, i) => { next[i] += mass * less; next[i + 1] += mass * equal; });
            ties = next;
        }
        ties.forEach((mass, i) => {
            richest += share * mass;
            if (actor.gold < gold) loss += share * mass / (i + 1);
        });
    }
    return {chance, richest: chance ? richest / chance : 0, loss};
}

function crownForecast(ctx, holders, self, closing) {
    const {room, me, pickOrder, draftPosition, rivals} = ctx;
    const nextSlot = pickOrder[(draftPosition + 1) % pickOrder.length];
    const previous = pickOrder.at(draftPosition - 1);
    const free = room.assassined === "4_2";
    let nextChance = 0, neighborChance = 0, receive = 0, fromNext = 0, coin = 0, card = 0;
    for (const {actor, owner, share} of holders) {
        if (owner.slot === nextSlot) nextChance += share;
        if (owner.slot === previous || owner.slot === nextSlot) neighborChance += share;
        if (me.slot === room.king || actor.slot === me.slot) continue;
        const eligible = [self, ...rivals].filter(p => p.slot !== room.king && p.slot !== actor.slot);
        const collect = !free && eligible.some(p => p.gold || p.cards);
        const threat = eligible.reduce((a, b) => a.strength >= b.strength ? a : b);
        // The Emperor chooses based on a private hand. Estimate the two
        // payment preferences separately using only its public size.
        const wantsCoin = !actor.cards ? 0.1 : actor.gold < 3 ? 0.8 : actor.cards > 2 ? 0.6 : 0.3;
        const terms = eligible.map(p => ({p, ...crownTerms(ctx, actor, p, closing, threat.slot)}));
        for (const [cash, probability] of [[true, wantsCoin], [false, 1 - wantsCoin]]) {
            let mine = 0, total = 0;
            for (const {p, access, risk} of terms) {
                if (collect && !p.gold && !p.cards) continue;
                const mismatch = collect && !(cash ? p.gold : p.cards);
                const weight = Math.exp((access - risk - (mismatch ? 1 : 0)) / 0.2);
                if (p === self) mine = weight;
                total += weight;
            }
            if (!total) continue;
            const mass = share * probability * mine / total;
            receive += mass;
            if (owner.slot === nextSlot) fromNext += mass;
            if (collect && (cash && self.gold || !self.cards)) coin += mass;
            else if (collect) card += mass;
        }
    }
    return {nextSlot, nextChance, neighborChance, receive, fromNext, coin, card};
}

export function createForecast(ctx, role, rows) {
    const {me, room, api, rivals} = ctx;
    const witch = [me, ...rivals].find(p => room.playerCharacter[p.slot].includes("1_2"));
    function holders(id) {
        const active = rows.filter(r => r.target.role === id && r.share > 0);
        const scale = Math.max(1, active.reduce((sum, r) => sum + r.share, 0));
        return active.map(({p, share}) => ({owner: p, actor: room.witched === id && witch ? witch : p, share: share / scale}));
    }
    const emperors = holders("4_2");
    const abbots = room.assassined === "5_2" ? [] : holders("5_2").filter(h => h.actor !== me);
    const others = abbots.length ? balances(ctx, rows) : [];
    const risks = new Map();
    const risk = gold => {
        if (!risks.has(gold)) risks.set(gold, abbotRisk(abbots, others, gold));
        return risks.get(gold);
    };
    return (acting, {gold, city, cards}) => {
        if (acting !== role) return;
        const size = api.getCityDistrictCount(city);
        const closing = ctx.final || size >= room.citySize;
        const projected = {...me, city, gold, cards, ready: size === room.citySize - 1};
        const atFour = role < "4" || room.assassined === "4_2" ? projected : me;
        const emperor = crownForecast(ctx, emperors, atFour, closing);
        // During the draft, rank six and later are exposed before their
        // own resource or build. Once in play, resolved ranks are absent.
        const atFive = role < "5" ? gold : me.gold;
        const before = risk(atFive);
        const paid = room.assassined !== "4_2" && emperor.coin && atFive ? emperor.coin : 0;
        const after = paid ? risk(atFive - 1) : before;
        const abbot = {chance: before.chance, gold: atFive,
            richest: before.richest * (1 - paid) + after.richest * paid,
            loss: before.loss * (1 - paid) + after.loss * paid};
        const access = closing ? 0 : (projected.ready || ctx.delay ? 1.4 : 0.6) + ctx.weights.crown;
        const memorial = api.countDistricts(city, "memorial") * (closing ? 5 : 1);
        const coinPrice = closing ? api.countDistricts(city, "imperial_treasury") : 1;
        const cardPrice = closing ? api.countDistricts(city, "map_room") : 1.2;
        const value = emperor.receive * (access + memorial) - (emperor.coin + abbot.loss) * coinPrice - emperor.card * cardPrice;
        // For a late role the first lost coin may put a necessary build
        // out of reach. If the Emperor already took one, count that case once.
        const shortfallChance = role > "4" ? paid + (1 - paid) * before.loss : 0;
        return {emperor, abbot, shortfallChance, value};
    };
}

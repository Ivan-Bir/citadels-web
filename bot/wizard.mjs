import {buildLimit} from "./characters.mjs";
import {hitChance, unseenDistricts} from "./draw.mjs";
import {plan} from "./plans.mjs";

// Only the stolen card is exempt from the build limit. It still costs
// gold. In a possession the ordinary resource has already been taken.
function funding(ctx) {
    const {room, me, api} = ctx;
    const draft = room.phase === 1;
    const limit = draft ? buildLimit("3_2") : room.buildDistricts;
    const coins = draft || !room.tookResource ? 2 + api.countDistricts(me.city, "gold_mine") : 0;
    return {limit, coins, budget: me.gold + coins};
}

export function wizardBuild(ctx, original, {limit, coins, budget} = funding(ctx)) {
    const card = {...original, wizard: true};
    const hand = [...ctx.player.hand, card];
    const next = {...ctx, player: {...ctx.player, hand}, me: {...ctx.me, cards: hand.length}};
    const build = plan(next, budget, "3_2", limit, coins);
    return build && !build.hand.includes(card) ? build : null;
}

// Until a hand is opened, only its public size and cards remembered by
// this seat are available. A known miss does not count as an extra draw.
export function wizardFinish(ctx) {
    const {me, room, rivals, api} = ctx;
    if (room.buildingBan || me.left < 1 || me.left > 2 || !rivals.some(p => p.cards)) return null;
    const funds = funding(ctx);
    const {budget, coins, limit} = funds;
    if (limit < 0 || plan(ctx, budget, "3_2", limit, coins)?.wins) return null;
    const unseen = ctx.unseen ?? unseenDistricts(ctx);
    const outcomes = new Map();
    function outcome(type) {
        if (!outcomes.has(type)) {
            const {cost, type: kind} = api.districts[type];
            const build = wizardBuild(ctx, {type, cost, kind}, funds);
            const wins = build?.wins && build.score.citySize >= room.citySize;
            outcomes.set(type, wins ? {rainbow: build.score.bonuses.some(b => b.id === "all_colors")} : null);
        }
        return outcomes.get(type);
    }
    let hits = 0, rainbow = 0;
    for (const [type, copies] of Object.entries(unseen.counts)) {
        if (!copies) continue;
        const result = outcome(type);
        if (!result) continue;
        hits += copies;
        if (result.rainbow) rainbow += copies;
    }
    const hands = [];
    for (const rival of rivals) {
        if (!rival.cards) continue;
        const known = rival.known.map(outcome).filter(Boolean);
        const seen = Math.min(unseen.total, Math.max(0, rival.cards - rival.known.length));
        const chance = known.length ? 1 : hitChance(unseen.total, hits, seen);
        const rainbowChance = known.some(x => x.rainbow) ? 1 : hitChance(unseen.total, rainbow, seen);
        hands.push({slot: rival.slot, seen, chance, rainbowChance});
    }
    // Equal chances preserve the existing threat order.
    hands.sort((a, b) => b.chance - a.chance || b.rainbowChance - a.rainbowChance);
    if (!hands[0]?.chance) return null;
    return {source: "wizard", budget, total: unseen.total, hits, ...hands[0], hands};
}

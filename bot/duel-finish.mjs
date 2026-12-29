import {buildLimit, characterRules, income} from "./characters.mjs";
import {projectedScore} from "./plans.mjs";

// A bound from the hand we actually hold. Try both turns in rank order
// without adding cards from an unseen draw or resolving a hidden warrant
export function closingPairs(ctx) {
    const {api, me, player, room, rivals: [other], setup} = ctx;
    if (!me.ready || !other.ready || room.buildingBan || player.hand.length < 2 ||
        player.hand.length > 6 || !room.characterInGame.includes("3_4")) return;
    const hand = player.hand;
    const cache = new Map();
    const scoreByMask = new Map();
    const board = {...ctx, room: {...room, ender: other.slot}};
    function state(mask) {
        if (!scoreByMask.has(mask)) {
            const city = [...me.city], rest = [];
            hand.forEach((c, i) => (mask & (1 << i) ? city : rest).push(c));
            scoreByMask.set(mask, {city, rest, points: projectedScore(board, city, rest, 0).total,
                treasury: api.countDistricts(city, "imperial_treasury")});
        }
        return scoreByMask.get(mask);
    }
    function result(early, late, forbidden) {
        const key = [early, late, forbidden].join();
        if (cache.has(key)) return cache.get(key);
        let best = -Infinity;
        const seen = new Map();
        function turn(role, mask, cash) {
            const {city} = state(mask);
            const gold = cash + api.getResourceGold(city, setup.rules) + (characterRules(role).startGold ?? 0);
            play(role, mask, gold, buildLimit(role), true, 0);
        }
        function play(role, mask, cash, limit, collect, refund) {
            const key = [role, mask, limit, Number(collect), refund].join();
            if (seen.get(key) >= cash) return;
            seen.set(key, cash);
            const {city, points, treasury} = state(mask);
            const pending = collect ? income(ctx, role, city) : 0;
            const balance = cash + pending + refund;
            if (role === early) turn(late, mask, balance);
            else best = Math.max(best, points + treasury * balance);
            if (limit < 0) return;
            for (const [i, card] of hand.entries()) {
                if (mask & (1 << i) || ["secret_vault", "mirror_hall"].includes(card.type)) continue;
                const extra = card.type === "stable" || api.hasUnlimitedColorBuild(role, card);
                if (!extra && !limit || api.getCharacterBuildRestriction(role, card, role > "3_4" ? forbidden : null) ||
                    !api.canAddDistrict(city, card.type, setup.rules, {ignoreLimit: !!api.countDistricts(city, "quarry")})) continue;
                const cost = api.getBuildCost(city, card);
                if (cash + pending < cost) continue;
                const funded = cost > cash;
                play(role, mask | (1 << i), cash + (funded ? pending : 0) - cost,
                    limit - Number(!extra), collect && !funded, refund + (role === "6_2" ? cost : 0));
            }
        }
        turn(early, 0, me.gold);
        cache.set(key, best);
        return best;
    }
    const colors = new Set(hand.map(c => api.getDistrictType(c)));
    return (a, b, shaman) => {
        const early = a < b ? a : b, late = a < b ? b : a;
        const total = result(early, late, null);
        if (!shaman || late < "3_4") return total;
        // Returning the selected card itself is legal, so the Shaman
        // can deny any one of its colors for all later builds
        return Math.min(total, ...Array.from(colors, kind => result(early, late, kind)));
    };
}

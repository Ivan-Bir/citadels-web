import {buildLimit, characterRules} from "./characters.mjs";
import {districtCard, hitChance, initialCounts} from "./draw.mjs";

// One stolen card, chosen from one hand. Estimate the chance of finding
// an affordable first build from the public deck mix and hand sizes.
export function wizardOpening(ctx, opponents, budget) {
    const seen = Math.max(0, ...opponents.map(p => p.cards));
    if (!seen) return 0;
    const counts = ctx.startingCounts ?? initialCounts(ctx.setup);
    let total = 0, hits = 0;
    for (const [type, count] of Object.entries(counts)) {
        total += count;
        if (type !== "secret_vault" && ctx.api.districts[type].cost <= budget) hits += count;
    }
    return hitChance(total, hits, seen);
}

// Expected best affordable ordinary build from the observer's pool. The
// same unknown hand is used on both sides of a budget comparison
export function buildProspect(ctx, seat, role, gold, draw = 0) {
    const {api, room, unseen, setup} = ctx;
    const {city, known} = seat;
    if (room.buildingBan || buildLimit(role) < 1 || !seat.left || !(seat.cards + draw))
        return {value: 0, finish: 0, refund: 0};
    const unknown = Math.min(unseen.total, Math.max(0, seat.cards - known.length) + draw);
    const ignoreLimit = characterRules(role).duplicates || !!api.countDistricts(city, "quarry");
    const buckets = Array(7).fill(0);
    let certain = -1, outs = 0, definite = false;
    function consider(type, count) {
        const card = districtCard(api, type);
        const price = api.getBuildCost(city, card);
        if (price > gold || type === "secret_vault" || type === "mirror_hall" ||
            api.getCharacterBuildRestriction(role, card) ||
            !api.canAddDistrict(city, type, setup.rules, {ignoreLimit})) return;
        if (count) buckets[price] = (buckets[price] || 0) + count;
        else certain = Math.max(certain, price);
        if (seat.left <= 2 && api.getCityDistrictCount([...city, card]) >= room.citySize) {
            if (count) outs += count;
            else definite = true;
        }
    }
    for (const type of known) consider(type, 0);
    if (unknown) for (const [type, count] of Object.entries(unseen.counts)) if (count) consider(type, count);
    let hits = 0, better = 0, refund = 0;
    for (let price = buckets.length - 1; price > certain; price--) {
        if (!buckets[price]) continue;
        hits += buckets[price];
        const chance = hitChance(unseen.total, hits, unknown);
        refund += (chance - better) * price;
        better = chance;
    }
    if (certain >= 0) refund += (1 - better) * certain;
    const finish = definite ? 1 : hitChance(unseen.total, outs, unknown);
    const builds = certain >= 0 ? 1 : better;
    return {value: refund + builds * Number(!city.length) * ctx.weights.firstDistrict, finish, refund};
}

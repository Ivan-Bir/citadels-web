import {deckEstimate, usableCards} from "./position.mjs";
import {production} from "./production.mjs";
export {production, isResourceDistrict} from "./production.mjs";

// Only the owner can inspect the hand left after this build. The Court's
// possible payment never finances the turn that would trigger it.
export function handIncome(ctx, {city, hand, gold}, card) {
    if (card.type !== "forgery" && card.type !== "artisans_court") return;
    const {api, room} = ctx;
    const size = api.getCityDistrictCount(city);
    const left = room.citySize - size;
    if (left <= 0 || ctx.final) return 0;
    const next = {...ctx, player: {...ctx.player, hand}, me: {...ctx.me, city, left, gold, cards: hand.length}};
    if (card.type === "forgery") {
        const draw = Math.min(3, room.districtDeckCount + room.districtDiscardCount);
        if (!draw) return 0;
        const net = draw * deckEstimate(next, {count: draw, budget: Math.max(0, gold - 2), future: gold < 2}).value - 2;
        return Math.min(production(ctx, city, card, hand.length), Math.max(0, net)) * (gold >= 2 ? 1 : 0.5);
    }
    if (room.nextRoundBuildingBan) return 1;
    const budget = gold + 2 + api.countDistricts(city, "gold_mine") +
        (gold === 0 ? api.countDistricts(city, "poor_house") : 0);
    const choices = usableCards(next, null).filter(c => api.getCityDistrictCount([...city, c]) > size);
    if (!choices.length) return 0.5;
    const affordable = choices.filter(c => api.getBuildCost(city, c) <= budget).length;
    // A single cheap fallback leaves room for a saving turn. Several
    // affordable alternatives make a turn without growth less attractive.
    return (1 - affordable / choices.length) / Math.max(1, affordable);
}

// Only evaluate links to cards actually held or already built.
export function potential(ctx, city, hand, {includeFactory = true} = {}) {
    const {api, room} = ctx;
    const slots = Math.max(0, room.citySize - api.getCityDistrictCount(city));
    if (!slots) return 0;
    const count = type => api.countDistricts(city, type);
    const rest = hand.filter(c => c.type !== "secret_vault" &&
        (count("quarry") || api.canAddDistrict(city, c.type, ctx.setup.rules)));
    const special = rest.filter(c => api.getDistrictType(c) === 9);
    const upcoming = Math.min(slots, special.length);
    let value = count("well_of_wishes") * upcoming;
    if (includeFactory) value += count("factory") * upcoming * 0.55;
    value += count("basilica") * Math.min(slots, rest.filter(c => c.cost % 2).length);
    if (count("capitol")) {
        const colors = [4, 5, 6, 8, 9];
        const ofColor = (cards, color) => cards.filter(c => api.getDistrictType(c) === color).length;
        if (!colors.some(c => ofColor(city, c) >= 3) &&
            colors.some(c => ofColor(city, c) + Math.min(slots, ofColor(rest, c)) >= 3)) value += 1.8;
    }
    const draw = count("library") + count("forgery") + count("park");
    value += Math.min(2, draw) * (count("map_room") + count("museum") * 0.6);
    value += count("imperial_treasury") * Math.min(2, count("gold_mine") + count("laboratory"));
    return value;
}

function specialPoints(api, score) {
    return score.bonuses.reduce((sum, {id, points}) =>
        api.districts[id]?.type === 9 && !["secret_vault", "memorial"].includes(id) ? sum + points : sum, 0);
}

// A standalone point bonus is already valued by the ordinary planner.
// Only reward a concrete scoring link or an affordable follow-up in hand.
function linkedValue(ctx, state) {
    const {api, room, setup} = ctx;
    const {city, hand, score, gold} = state;
    const count = type => api.countDistricts(city, type);
    const partners = cards => {
        const has = type => cards.some(c => c.type === type);
        const draw = has("library") || has("forgery") || has("park");
        return (draw && has("map_room") ? 2 : 0) + (draw && has("museum") ? 1.5 : 0)
            + (has("imperial_treasury") && (has("gold_mine") || has("laboratory")) ? 2 : 0);
    };
    const scored = details => details.bonuses.reduce((n, b) =>
        ["basilica", "capitol", "well_of_wishes"].includes(b.id) ? n + b.points : n, 0);
    const current = partners(city) + scored(score);
    let best = current;
    const budget = gold + 2 + count("gold_mine");
    for (const card of hand) {
        if (["secret_vault", "mirror_hall"].includes(card.type) || api.getBuildCost(city, card) > budget ||
            !api.canAddDistrict(city, card.type, setup.rules, {ignoreLimit: count("quarry") > 0})) continue;
        const next = [...city, card];
        if (api.getCityDistrictCount(next) > room.citySize) continue;
        const details = api.calculateDistrictScoreDetails(next, {allColorsBonus: setup.rules.bonuses.allColors});
        best = Math.max(best, partners(next) + scored(details));
    }
    return best >= 2 ? current + 0.6 * ctx.incomeWeight * (best - current) : 0;
}

export function developmentValue(ctx, before, after, card, sacrifice) {
    const {weights, api, room, incomeWeight} = ctx;
    if (ctx.final || after.score.citySize >= room.citySize) return 0;
    const growth = after.score.citySize - before.score.citySize;
    const setup = size => Number(size === room.citySize - 1);
    let value = weights.cityGrowth * growth +
        weights.citySetup * (setup(after.score.citySize) - setup(before.score.citySize));
    if (weights.cityIncome || weights.futureIncome) {
        const output = (state, district) => {
            const estimate = room.roundNumber > 3 ? handIncome(ctx, state, district) : undefined;
            if (estimate != null) return Math.max(weights.futureIncome, weights.cityIncome) * estimate;
            return weights.cityIncome * production(ctx, state.city, district, state.hand.length);
        };
        value += incomeWeight * (output(after, card) - (sacrifice ? output(before, sacrifice) : 0));
    }
    if (weights.specialSynergy) {
        const bonus = specialPoints(api, after.score) - specialPoints(api, before.score);
        const links = potential(ctx, after.city, after.hand) - potential(ctx, before.city, before.hand);
        value += weights.specialSynergy * (bonus + incomeWeight * links * 0.65);
    }
    if (weights.conditionalLinks)
        value += weights.conditionalLinks * (linkedValue(ctx, after) - linkedValue(ctx, before));
    return value;
}

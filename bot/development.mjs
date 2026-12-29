import {canAdd, deckEstimate, usableCards} from "./position.mjs";
import {production} from "./production.mjs";
import {buildLimit, characterRules, income} from "./characters.mjs";
export {production, isResourceDistrict} from "./production.mjs";

// If the build empties the purse, the next ordinary gold resource pays
// the activation fee. deckEstimate adds that resource once for future draws.
export function forgeDraw(ctx, {city, hand, gold}, role = ctx.room.currentCharacter, limit) {
    const {room, api, me} = ctx;
    const left = room.citySize - api.getCityDistrictCount(city);
    if (ctx.final || left <= 0 || api.countDistricts(city, "imperial_treasury") ||
        (!hand.length && api.countDistricts(city, "park"))) return;
    const deferred = gold < 2;
    const drawn = Math.min(3, room.districtDeckCount + room.districtDiscardCount);
    const count = !deferred && room.banditShareSlot === me.slot ? Math.ceil(drawn / 2) : drawn;
    if (count < 2) return;
    const next = {...ctx, player: {...ctx.player, hand}, me: {...me, city, left, gold, cards: hand.length}};
    const estimate = deckEstimate(next, {role, limit, count, budget: gold - 2, future: deferred});
    const net = count * estimate.value - 2;
    if (net > 0) return {count, deferred, net};
}

// Only the owner can inspect the hand left after this build. The Court's
// possible payment never finances the turn that would trigger it.
export function handIncome(ctx, {city, hand, gold}, card) {
    if (!["forgery", "artisans_court", "laboratory"].includes(card.type)) return;
    const {api, room} = ctx;
    const size = api.getCityDistrictCount(city);
    const left = room.citySize - size;
    if (left <= 0 || ctx.final) return 0;
    if (card.type === "laboratory") {
        // Reserve a card per remaining city space. Surplus cards can
        // finance repeated activations, at most one per turn.
        const spare = hand.filter(c => c.type !== "secret_vault").length - left;
        if (spare < 2 || api.countDistricts(city, "map_room")) return;
        const turns = Math.min(ctx.closest, left, Math.floor(spare / api.countDistricts(city, "laboratory")));
        return Math.max(1, turns) * production(ctx, city, card, hand.length);
    }
    if (card.type === "forgery") {
        const draw = forgeDraw(ctx, {city, hand, gold});
        if (!draw) return 0;
        const discount = draw.deferred && hand.length > 1 ? 0.5 : 1;
        return Math.min(production(ctx, city, card, hand.length), draw.net) * discount;
    }
    const next = {...ctx, player: {...ctx.player, hand}, me: {...ctx.me, city, left, gold, cards: hand.length}};
    if (room.nextRoundBuildingBan) return 1;
    const budget = gold + api.getResourceGold(city, ctx.setup.rules) +
        (gold === 0 ? api.getPoorHouseIncome(city) : 0);
    const choices = usableCards(next, null).filter(c => api.getCityDistrictCount([...city, c]) > size);
    if (!choices.length) return 0.5;
    const affordable = choices.filter(c => api.getBuildCost(city, c) <= budget).length;
    // A single cheap fallback leaves room for a saving turn. Several
    // affordable alternatives make a turn without growth less attractive.
    return (1 - affordable / choices.length) / Math.max(1, affordable);
}

// After the opening, count only one realistic follow-up for the Well.
export function wellTargets(ctx, city, hand, gold) {
    const {api, room} = ctx;
    const left = room.citySize - api.getCityDistrictCount(city);
    if (ctx.final || left <= 0 || room.nextRoundBuildingBan) return 0;
    const early = room.roundNumber <= 3;
    const nextBudget = gold + api.getResourceGold(city, ctx.setup.rules);
    const possible = hand.filter(c => api.getDistrictType(c) === 9 && c.type !== "mirror_hall" &&
        canAdd(ctx, c, null, city) && (early || api.getBuildCost(city, c) <= nextBudget));
    return Math.min(early ? left : 1, possible.length);
}

// Exchanging one color bonus for another can reopen the first bonus.
// With one space left, compare actual legal completions after the trade
function lastColorGain(ctx, city, cards, gold) {
    const {api, setup, room} = ctx;
    if (room.nextRoundBuildingBan || !cards.length) return 0;
    const base = gold + api.getResourceGold(city, ctx.setup.rules);
    const colors = districts => api.calculateDistrictScoreDetails(districts, {
        allColorsBonus: setup.rules.bonuses.allColors
    }).bonuses.reduce((sum, b) => sum + (["capitol", "all_colors"].includes(b.id) ? b.points : 0), 0);
    const before = colors(city);
    let best = 0;
    for (const card of cards) {
        if (card.type === "mirror_hall") continue;
        const next = [...city, card];
        if (api.getCityDistrictCount(next) < room.citySize) continue;
        const payment = api.getBuildCost(city, card);
        const fits = setup.characters.some(role => buildLimit(role) > 0 &&
            !api.getCharacterBuildRestriction(role, card) &&
            payment <= base + income(ctx, role, city) + (characterRules(role).startGold ?? 0));
        if (!fits) continue;
        // A line requiring a particular income role can be blocked
        best = Math.max(best, (colors(next) - before) * (payment <= base ? 1 : 0.75));
    }
    return best;
}

// Only evaluate links to cards actually held or already built.
export function potential(ctx, city, hand, {includeFactory = true, gold = ctx.me.gold} = {}) {
    const {api, room} = ctx;
    const slots = Math.max(0, room.citySize - api.getCityDistrictCount(city));
    if (!slots) return 0;
    const count = type => api.countDistricts(city, type);
    const rest = hand.filter(c => c.type !== "secret_vault" &&
        (count("quarry") || api.canAddDistrict(city, c.type, ctx.setup.rules)));
    const special = rest.filter(c => api.getDistrictType(c) === 9);
    const upcoming = Math.min(slots, special.length);
    const wells = count("well_of_wishes");
    let value = wells && wells * wellTargets(ctx, city, hand, gold);
    if (includeFactory) value += count("factory") * upcoming * 0.55;
    value += count("basilica") * Math.min(slots, rest.filter(c => c.cost % 2).length);
    if (count("capitol") && slots === 1) {
        value += lastColorGain(ctx, city, rest, gold);
    } else if (count("capitol")) {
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
    const budget = gold + api.getResourceGold(city, setup.rules);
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
            // Early on, the Fountain keeps paying beyond the current hand
            // The discount on this turn is priced once for the entire plan
            if (district.type === "masons_guild" && room.roundNumber > 3) return 0;
            const weight = ["catacombs", "money_changers"].includes(district.type) ||
                district.type === "poor_house" && district.poorHouseGold != null
                ? Math.max(weights.futureIncome, weights.cityIncome) : weights.cityIncome;
            return weight * production(ctx, state.city, district, state.hand.length);
        };
        value += incomeWeight * (output(after, card) - (sacrifice ? output(before, sacrifice) : 0));
    }
    if (weights.specialSynergy) {
        const bonus = specialPoints(api, after.score) - specialPoints(api, before.score);
        const links = potential(ctx, after.city, after.hand, {gold: after.gold}) -
            potential(ctx, before.city, before.hand, {gold: before.gold});
        value += weights.specialSynergy * (bonus + incomeWeight * links * 0.65);
    }
    if (weights.conditionalLinks)
        value += weights.conditionalLinks * (linkedValue(ctx, after) - linkedValue(ctx, before));
    return value;
}

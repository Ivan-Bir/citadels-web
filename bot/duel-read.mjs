import {siegeTargets} from "./warlord.mjs";
import {buildLimit, characterRules, income, rivalCanAct} from "./characters.mjs";
import {districtCard, hitChance} from "./draw.mjs";
import {changedStanding} from "./standings.mjs";

// Pairwise log odds fitted on 190,632 choices. Intercepts for each
// stage, chooser and opponent resources, first round, scores and
// empty hands. All features refer to the start of this draft
const weights = {
    "1_1": [1.24, 0.96, 1.27, 0.2, 0.11, 0.45, 0, 0.12, 0.7, 0, 0.08, 0.06, 0.13],
    "1_2": [1.36, 0.16, 0, 0, 0.16, 0.22, 0.15, 0.06, 0.19, 0.18, 0.24, 0, 0.06],
    "1_3": [1.21, 0.34, 0.3, 0.37, 0.25, 0.21, -0.14, 0.03, 0.55, 0.09, 0.05, -0.06, 0.09],
    "2_2": [-0.09, -0.44, -0.67, -0.29, 0.12, 0.25, 1.11, -0.02, 0.78, 0.29, 0.02, -0.12, 0.12],
    "2_3": [0.35, -0.34, 0.22, 1.15, 0.02, 0.29, 0.29, 0.73, 1.3, 0.01, -0.57, -0.02, -0.3],
    "3_2": [-0.58, -0.59, 0.92, 1.05, 0.15, -0.2, -0.28, 0, 0.33, 0.31, 0.04, 0.39, -1.57],
    "3_4": [-1.98, -0.88, -0.56, 0.87, -0.21, -0.5, 0.06, 0.36, -0.01, -0.45, -0.57, 0.19, -0.35],
    "4_1": [-0.41, 2.15, 0.05, 1.49, -0.29, 0.29, -0.06, 0.1, 0.56, -0.16, -0.34, -0.04, 0.17],
    "4_4": [-1.74, -1.82, -0.98, -1.08, -0.31, -0.12, -0.02, -0.25, -0.48, 0.48, 0.27, -0.29, 0.25],
    "5_1": [-1.58, -1.28, -1.38, -0.66, -0.33, -0.22, -0.06, -0.24, -0.95, 0.78, 0.21, -0.2, 0.19],
    "5_4": [-1.4, -0.89, -0.84, -1.47, -0.69, -0.21, 0, -0.21, -0.64, 0.44, 0.24, -0.21, 0.16],
    "6_2": [-0.73, 0.05, 0.08, 0.27, 1.55, 0.63, -0.29, -0.04, 0.5, -0.98, -0.14, -0.68, 0.71],
    "7_1": [0.73, 0.84, 0.97, 1.47, 0.6, -0.55, -0.45, -0.23, 0.1, -0.3, -0.01, 0.27, 0.06],
    "7_2": [0.86, 1.81, 1.02, 0.31, -1.16, -0.38, 0.06, 0.14, 0.13, -1.03, -0.91, 0.41, 0.12],
    "7_4": [-0.24, 1.2, -0.08, 0.78, 0.27, -0.57, -0.06, -0.13, -0.32, -0.22, -0.22, 0.31, 0.15],
    "8_1": [-0.31, -0.39, 0.14, 1.13, -0.12, 0.29, -0.07, -0.14, -1.44, 0.02, 0.84, 0.03, -0.13],
    "8_2": [-0.4, -0.1, -0.71, 0.32, -0.28, -0.18, -0.17, -0.38, -1.32, 0.34, 0.5, -0.04, 0.13],
};

export function contestedDraft(ctx) {
    const roles = ctx.room.characterInGame;
    return ctx.players === 2 && ctx.duel?.first && roles.length === 8 &&
        roles.some(r => r === "8_1" || r === "2_3") && !ctx.setup.districts.unique.theater &&
        !roles.includes("1_4") && !ctx.room.buildingBan;
}

export function pickOdds(ctx, role, stage) {
    const {duel, room} = ctx;
    const w = weights[role];
    if (!w || ![duel.gold, duel.cards, duel.rivalGold, duel.rivalCards].every(Number.isFinite)) return 1;
    const scaled = n => (Math.min(n, 6) - 2) / 3;
    const score = w[stage] + w[4] * scaled(duel.rivalGold) + w[5] * scaled(duel.rivalCards)
        + w[6] * scaled(duel.gold) + w[7] * scaled(duel.cards) + w[8] * Number(room.roundNumber === 1)
        + w[9] * Math.min(1.5, (duel.rivalPoints ?? 0) / 20) + w[10] * Math.min(1.5, (duel.points ?? 0) / 20)
        + w[11] * Number(!duel.rivalCards) + w[12] * Number(!duel.cards);
    const repeats = Math.min(3, duel.frequency?.[role] ?? 0);
    // A past decoy loses much of its significance when one district
    // can now close the city, especially after the rival ran out of cards
    const pressure = ctx.rivals[0].ready ? 0.35 : 0.95;
    const bans = stage === 1 ? Math.min(2, duel.decoys?.[role] ?? 0) : 0;
    // A player can deliberately ban the card we keep calling. The
    // hidden discard and the very last choice have no such decoy
    const calls = stage === 1 || stage === 2 ? Math.min(3, duel.ownCalls?.[role] ?? 0) : 0;
    return Math.exp(score + repeats * 0.3 - bans * pressure - 0.65 * calls);
}

// A Wizard can close from an empty hand by stealing one of our actual
// cards. If it needs both resources, the later turn cannot use the
// Wizard's duplicate exception. Score bonuses in the rival's city
export function wizardExposure(ctx, p) {
    if (!p.ready || ctx.room.buildingBan) return 0;
    const {api, player, setup} = ctx;
    const coins = api.getResourceGold(p.city, ctx.setup.rules);
    let best = 0;
    for (const c of player.hand) {
        if (c.type === "secret_vault" || c.type === "mirror_hall") continue;
        const price = api.getBuildCost(p.city, c);
        const later = price > p.gold + coins;
        if (later && (price > p.gold + coins * 2 || !api.canAddDistrict(p.city, c.type, setup.rules))) continue;
        const city = [...p.city, c];
        if (api.getCityDistrictCount(city) < ctx.room.citySize) continue;
        const budget = p.gold + coins * (later ? 2 : 1);
        const gain = changedStanding(ctx, p, city, budget - price).total - p.points;
        const bonus = ctx.setup.rules.bonuses[ctx.final ? "otherCities" : "firstCity"];
        best = Math.max(best, (gain + bonus) * (later ? 0.75 : 1));
    }
    return best;
}

// If the Wizard steals our cheapest district, how often can the
// opponent also afford one of their own? A card seen through an
// inspection has already been removed from the unseen population
export function wizardDouble(ctx, p, cash, closing = false) {
    if (!p.cards || !ctx.me.cards || ctx.room.buildingBan) return 0;
    const {api, unseen, player} = ctx;
    const price = c => api.getBuildCost(p.city, c);
    const ordinary = c => c.type !== "secret_vault" && c.type !== "mirror_hall";
    const cheapest = Math.min(...player.hand.filter(ordinary).map(price));
    if (cheapest > cash) return 0;
    // The Wizard's duplicate permission applies to both builds
    const fits = type => {
        const card = districtCard(api, type);
        return ordinary(card) && price(card) <= cash - cheapest && (!closing ||
            player.hand.some(stolen => ordinary(stolen) && price(stolen) + price(card) <= cash &&
                (api.getCityDistrictCount([...p.city, stolen, card]) >= ctx.room.citySize ||
                    api.getCityDistrictCount([...p.city, card, stolen]) >= ctx.room.citySize)));
    };
    if (p.known.some(fits)) return 1;
    let hits = 0;
    for (const [type, n] of Object.entries(unseen.counts)) if (n && fits(type)) hits += n;
    return hitChance(unseen.total, hits, p.cards - p.known.length);
}

// The Magistrate may know the last district, including its color bonus
// A hand observation retains types, so assume no unobserved discounts
export function closingPrize(ctx, p, role) {
    if (!p.ready || !p.known.length || buildLimit(role) < 1 || ctx.room.buildingBan) return 0;
    const {api, me, setup, room} = ctx;
    const budget = p.gold + api.getResourceGold(p.city, ctx.setup.rules) +
        income({...ctx, me: p}, role) + (characterRules(role).startGold ?? 0);
    let best = 0;
    for (const type of p.known) {
        if (type === "secret_vault" || type === "mirror_hall") continue;
        const card = districtCard(api, type);
        const price = api.getBuildCost(p.city, card);
        if (price > budget || api.getCharacterBuildRestriction(role, card) ||
            !api.canAddDistrict(p.city, type, setup.rules, {ignoreLimit: characterRules(role).duplicates ||
                api.countDistricts(p.city, "quarry") > 0}) ||
            !api.canAddDistrict(me.city, type, setup.rules, {ignoreLimit: setup.rules.magistrateOverLimit})) continue;
        const city = [...p.city, card];
        if (api.getCityDistrictCount(city) < room.citySize) continue;
        const points = changedStanding(ctx, p, city, budget - price, p.cards - 1).total - p.points;
        best = Math.max(best, points + setup.rules.bonuses.firstCity);
    }
    return best;
}

// A warrant only sees the first construction. Model the pool of cards
// the suspect can actually pay for, including any seen through inspection
// A multi-builder can test the warrant with a cheap card and keep building
export function warrantYield(ctx, p, role) {
    const direct = firstWarrant(ctx, p, role);
    const {api, me, setup, duel, player} = ctx;
    if (role <= "2_3" || !me.ready || !p.known.length || duel?.first?.length !== 7 ||
        !duel.second || !duel.first.includes("2_3") || duel.ban === "2_3" ||
        player.character.includes("2_3") || duel.second.includes(role) === duel.second.includes("2_3")) return direct;
    // The other pick may be the Spy. If a cheap, known district is
    // legal for the Spy but a duplicate for us, he can safely play
    // it first and fund his second role with the remaining coins
    const resource = api.getResourceGold(p.city, ctx.setup.rules);
    const safe = p.known.map(type => districtCard(api, type)).filter(c =>
        c.type !== "mirror_hall" && c.type !== "secret_vault" && api.getBuildCost(p.city, c) <= p.gold + resource &&
        api.canAddDistrict(p.city, c.type, setup.rules) &&
        !api.canAddDistrict(me.city, c.type, setup.rules, {ignoreLimit: setup.rules.magistrateOverLimit}));
    if (!safe.length) return direct;
    const card = safe.sort((a, b) => api.getBuildCost(p.city, a) - api.getBuildCost(p.city, b))[0];
    const hits = Math.ceil(me.cards / 3);
    const after = {...p, city: [...p.city, card], known: p.known.toSpliced(p.known.indexOf(card.type), 1),
        cards: p.cards - 1 + hits, gold: p.gold + resource + Math.min(me.gold, hits) - api.getBuildCost(p.city, card)};
    // Average both continuations without assuming the Spy was selected
    return (direct + firstWarrant(ctx, after, role)) / 2;
}

function firstWarrant(ctx, p, role) {
    const {api, me, setup, unseen, room} = ctx;
    if (room.buildingBan || buildLimit(role) < 1) return 0;
    const spy = role === "2_3" ? Math.min(me.gold, Math.ceil(me.cards / 3)) : 0;
    const cash = p.gold + api.getResourceGold(p.city, ctx.setup.rules) +
        income({...ctx, me: p}, role) + (characterRules(role).startGold ?? 0) + spy;
    const multi = buildLimit(role) > 1 || characterRules(role).extraStolenBuild;
    const extra = role === "7_1" ? 2 : role === "3_4" || role === "7_4" ? 1 : spy;
    const cards = p.cards + extra;
    const known = new Map();
    for (const type of p.known) known.set(type, (known.get(type) ?? 0) + 1);
    const total = unseen.total;
    let available = 0, payoff = 0, seen = 0, observed = 0;
    for (const type of new Set([...Object.keys(unseen.counts), ...known.keys()])) {
        const held = known.get(type) ?? 0;
        const n = unseen.counts[type] ?? 0;
        if (!n && !held || type === "secret_vault" || type === "mirror_hall") continue;
        const card = districtCard(api, type);
        if (api.getBuildCost(p.city, card) > cash || api.getCharacterBuildRestriction(role, card) ||
            !api.canAddDistrict(p.city, type, setup.rules, {ignoreLimit: characterRules(role).duplicates ||
                api.countDistricts(p.city, "quarry") > 0})) continue;
        available += n;
        seen += held;
        if (!api.canAddDistrict(me.city, type, setup.rules, {ignoreLimit: setup.rules.magistrateOverLimit})) continue;
        const prize = changedStanding(ctx, me, [...me.city, card], me.gold).total - me.points;
        payoff += n * prize;
        observed += held * prize;
    }
    const draws = Math.max(0, cards - p.known.length);
    const chance = seen ? 1 : hitChance(total, available, draws);
    const sample = draws / Math.max(1, total);
    const gain = (observed + payoff * sample) / Math.max(0.01, seen + available * sample);
    const exposed = multi && cards > 1 ? 0.7 : 1;
    // A late role can use both resource actions, and cannot bank a
    // winning construction for another turn if the round is about to end
    const pressure = ctx.closest <= 2 && role[0] >= "6" && gain ? 1.5 : 0;
    let value = chance * (exposed * gain + pressure);
    if (role === "2_3" && gain && !(seen && !observed)) value += Math.min(3, me.cards);
    // A Shaman can steal a specific card from this hand. That branch
    // is worth nothing if we already own the same district in our city
    if (role === "3_4") {
        // The crown knows its own face-down discard. A discarded Spy
        // cannot give the Shaman another resource action
        const spyInPlay = rivalCanAct(ctx, "2_3");
        // The Spy can save the ordinary resource and steal coins
        // before acting as Shaman. One missing pair cannot be both roles
        const offer = ctx.duel?.first?.length === 6 ? ctx.duel.first : ctx.duel?.second;
        const split = !offer || offer.includes("2_3") !== offer.includes(role);
        const saved = api.getResourceGold(p.city, setup.rules) + Math.min(me.gold, Math.ceil(me.cards / 3));
        const budget = cash + (spyInPlay && split ? saved : 0);
        for (const card of ctx.player.hand) {
            if (card.type === "secret_vault" || card.type === "mirror_hall" ||
                api.getBuildCost(p.city, card) > budget ||
                !api.canAddDistrict(p.city, card.type, setup.rules) ||
                !api.canAddDistrict(me.city, card.type, setup.rules, {ignoreLimit: setup.rules.magistrateOverLimit})) continue;
            const prize = changedStanding(ctx, me, [...me.city, card], me.gold).total - me.points;
            value = Math.max(value, prize + 0.5 * card.cost);
        }
    }
    return value;
}

// Estimate how much the rival stands to lose. The crown survives a
// possession, and the Bishop's protection goes to the Witch
export function disruption(ctx, p, role) {
    const {me, player, room} = ctx;
    const wizard = role === "3_2" && me.cards;
    const spy = role === "2_3" && me.cards;
    let impact = income({...ctx, me: p}, role);
    if (wizard) {
        // The Wizard takes one card. With several substitutes, count
        // the lost build only if the stolen district can be played
        const cash = p.gold + ctx.api.getResourceGold(p.city, ctx.setup.rules);
        const playable = player.hand.some(card => !["secret_vault", "mirror_hall"].includes(card.type) &&
            ctx.api.getBuildCost(p.city, card) <= cash);
        const transfer = me.cards < 3 ? 2 + me.cards : 1 + Number(playable);
        impact += transfer + wizardExposure(ctx, p);
    }
    if (spy) impact += Math.min(5, me.cards * 0.75 + Math.min(me.gold, 2));
    if (role === "7_1" || role === "7_4") impact += p.cards ? 1.5 : 3;
    if (role === "7_2") impact += ctx.closest <= 1 ? -2 : 1;
    if (role === "8_1" && !player.character.includes("5_1")) {
        const budget = p.gold + 4 + impact;
        const threat = Math.max(0, ...siegeTargets(ctx, me, true)
            .map(t => t.payment <= budget ? t.damage - t.payment * 0.4 : 0));
        impact += Math.max(threat, player.hand.length ? 2 : 0);
    }
    if (role === "5_1" && player.character.includes("8_1") && p.city.length) impact += 3;
    if (role === "4_1" && room.currentCharacter === "1_2" && !impact && !me.gold) impact -= 1;
    return impact;
}

import {buildLimit, cardExposure, characterRules, possibleRoles, rivalCanAct} from "./characters.mjs";
import {availableCatacombs, production} from "./production.mjs";
import {growthOdds} from "./finish-odds.mjs";
import {districtCard, hitChance, initialCounts, unseenDistricts} from "./draw.mjs";
export {buildLimit} from "./characters.mjs";

// Only the public board, the bot's own cards and the shared rules API enter this module.
const ordinary = [4, 5, 6, 8];
const allColors = [...ordinary, 9];

// Printed cost breaks a tie on the final score. Keep it a small preference
// in planning, separate from the actual points awarded by the game.
export const nominalPreference = 0.01;
export const spareGoldValue = 0.15;

// Spending the reserve changes the Treasury bonus. Only the part likely
// to survive until scoring belongs in a comparison of district values.
export function lastingPoints(ctx, details) {
    const bonus = details.bonuses.find(b => b.id === "imperial_treasury")?.points ?? 0;
    return details.total - bonus * ctx.incomeWeight;
}

export function colorProfile(api, city) {
    const counts = Object.fromEntries(allColors.map(color => [color, 0]));
    for (const card of city) {
        const color = api.getDistrictType(card);
        if (color in counts) counts[color]++;
    }
    const max = Math.max(...ordinary.map(color => counts[color]));
    return {counts, dominant: ordinary.filter(color => max > 0 && counts[color] === max)};
}

export function isHighIncome(role, blue, players) {
    switch (role) {
        case "6_2": case "7_2": case "9_4": return true;
        case "5_2": return blue >= 2;
        case "9_3": return players >= 6;
        case "9_2": return players === 5;
        default: return false;
    }
}

// Removing a card may leave the size unchanged if a Monument expands.
export function setupLoss(ctx, seat, sizeAfter) {
    if (ctx.final || !seat.ready || sizeAfter >= ctx.room.citySize - 1) return 0;
    return ctx.weights.setupLoss + (seat === ctx.me ? ctx.weights.citySetup : 0);
}

export function competitiveColors(profile, previous, expected = []) {
    return profile.dominant.filter(color => expected.includes(color) || previous.some(({dominant, counts}) =>
        dominant.includes(color) || counts[color] === profile.counts[color]));
}

// Project one affordable build per color, without adding hypothetical
// districts to the board or changing the actual income of a role
export function knownCompetition(api, setup, seats) {
    const colors = new Set();
    for (const p of seats) {
        if (!p.known.length || !p.left) continue;
        const budget = p.gold + api.getResourceGold(p.city, setup.rules);
        const ignoreLimit = !!api.countDistricts(p.city, "quarry");
        for (const type of p.known) {
            const card = districtCard(api, type);
            const color = card.kind;
            if (!api.hasColorIncome(setup.characters[color - 1]) || !api.getDistrictIncome(card, color) ||
                api.getBuildCost(p.city, card) > budget || !api.canAddDistrict(p.city, type, setup.rules, {ignoreLimit})) continue;
            if (colorProfile(api, [...p.city, card]).dominant.includes(color)) colors.add(color);
        }
    }
    return [...colors];
}

// Compare a real replacement, including changes in rainbow and other bonuses.
// A Framework trades one building for another, so it cannot fill a city slot.
function frameworkGain(api, room, setup, slot, known) {
    const city = room.playerDistricts[slot];
    const index = city.findIndex(c => c.type === "framework");
    if (index < 0 || !known.length) return 0;
    const options = {gold: room.playerGold[slot], handCount: room.playerHand[slot], crowned: slot === room.king,
        allColorsBonus: setup.rules.bonuses.allColors};
    const before = api.calculateDistrictScore(city, options);
    const rest = city.filter((_, i) => i !== index);
    let best = 0;
    for (const type of known) {
        if (type === "secret_vault" || !api.canAddDistrict(rest, type, setup.rules,
            {ignoreLimit: api.countDistricts(city, "quarry") > 0})) continue;
        const district = api.districts[type];
        const total = api.calculateDistrictScore([...rest, {type, cost: district.cost, kind: district.type}],
            {...options, handCount: options.handCount - 1});
        best = Math.max(best, total - before);
    }
    return best;
}

function describeSeat(api, room, setup, slot, availableColors, known) {
    const city = room.playerDistricts[slot];
    const gold = room.playerGold[slot];
    const {counts, dominant} = colorProfile(api, city);
    const left = Math.max(0, room.citySize - api.getCityDistrictCount(city));
    const details = room.playerScoreDetails?.[slot];
    const bonuses = details?.bonuses ?? [];
    // A crown can move before the server refreshes its former owner's
    // score. Only correct the actual published breakdown, never a forecast
    const published = bonuses.find(b => b.id === "memorial")?.points ?? 0;
    const crown = details?.total === room.playerScore[slot]
        ? (room.king === slot ? 5 * api.countDistricts(city, "memorial") : 0) : published;
    const points = room.playerScore[slot] + crown - published;
    const missing = allColors.filter(color => !counts[color]);
    // Potential is for comparing positions only. Never add an already scored bonus again.
    const canCompleteRainbow = missing.length > 0 && missing.length <= left &&
        missing.every(color => availableColors.has(color)) && !bonuses.some(b => b.id === "all_colors");
    const rainbow = canCompleteRainbow
        ? setup.rules.bonuses.allColors / (missing.length + 1) : 0;
    const sets = left > 0 ? api.countDistricts(city, "well_of_wishes")
        + (Math.max(...Object.values(counts)) === 2 ? api.countDistricts(city, "capitol") : 0) : 0;
    const upgrade = frameworkGain(api, room, setup, slot, known);
    const potential = Math.max(rainbow, upgrade) + sets;
    // The crown can move before scoring. An early Memorial should not by
    // itself make every other seat switch to delaying the game.
    const temporary = room.ender == null && left > 1 ? crown : 0;
    const treasury = api.countDistricts(city, "imperial_treasury");
    const strength = points - temporary + potential;
    return {slot, city, gold, cards: room.playerHand[slot], points, counts, dominant, left,
        missing, canCompleteRainbow, potential, frameworkGain: upgrade, known, strength, treasury, ready: left === 1};
}

// The hand identities behind this estimate are unknown. Score one plausible
// turn, discounting a finish that needs several unusually cheap cards.
function raceForecast(ctx, seats) {
    const {room, setup, me, player, rivals, final} = ctx;
    const roles = possibleRoles(ctx).filter(id => id !== room.assassined);
    const drafting = room.phase < 2;
    for (const p of seats) {
        const own = p === me;
        let choices = drafting || own ? roles : roles.filter(id => rivalCanAct(ctx, id, p, roles));
        const done = !drafting && !own && !choices.length;
        if (drafting && !own && ctx.unusedRole && player.choose) choices = roles.filter(id => !player.choose.includes(id));
        if (own && drafting && player.choose?.length) choices = player.choose.filter(id => roles.includes(id));
        const limits = choices.map(id => ["4_4", "6_3"].includes(id) || characterRules(id).extraStolenBuild ? 2 : buildLimit(id));
        let capacity = Math.max(0, ...limits);
        if (own && !drafting) capacity = Math.max(0, room.buildDistricts ?? 1);
        if (done || (!drafting && room.buildingBan)) capacity = 0;
        const active = own && !drafting;
        const reserve = done || active && room.currentCharacter === "1_2" ? 0 :
            availableCatacombs(ctx.api, p.city, active ? room.turnId : null).length;
        const coins = p.gold + reserve + (active && room.tookResource ? 0 : ctx.api.getResourceGold(p.city, setup.rules));
        const stock = own ? player.hand.map(c => c.type) : p.known;
        const spaces = p.cards - stock.filter(type => type === "catacombs").length;
        const n = Math.min(capacity, p.cards, p.left);
        const tax = setup.characters.includes("9_3") ? Math.max(0, n - 1) : 0;
        const spend = Math.max(0, Math.min(6 * n, coins - tax));
        p.canFinish = p.left > 0 && n === p.left && spaces >= p.left && spend >= n;
        const bonus = p.canFinish ? setup.rules.bonuses[final ? "otherCities" : "firstCity"] : 0;
        p.projected = p.points + spend + bonus - p.treasury * Math.min(p.gold, spend);
        p.projectedNominal = p.city.reduce((sum, card) => sum + card.cost, 0) + spend;
        p.projectedGold = Math.max(0, coins - spend - tax);
        // Having eight gold for two builds is safer than having six for three.
        p.finishValue = p.canFinish ? p.projected * Math.min(1, spend / (4 * n)) : 0;
    }
    const [finisher] = seats.filter(p => p.canFinish).sort((a, b) => b.finishValue - a.finishValue);
    const byScore = (a, b) => b.projected - a.projected || b.points - a.points;
    const favorite = final ? [...seats].sort(byScore)[0] : finisher ?? (ctx.gap > 0 ? rivals[0] : me);
    // A player able to end the game cares who can outscore them. Other
    // players may need to stop the race before they can turn gold into points.
    const threat = favorite !== me ? favorite :
        (finisher || final ? [...rivals].sort(byScore)[0] : rivals[0]);
    return {favoriteSlot: favorite.slot, threatSlot: threat.slot};
}

export function analyze(api, {room, setup, slot, player, knownHands = {}, unusedRole, hiddenDiscards, duel, trio, singlePick}) {
    const seats = Object.keys(room.playerCharacter).map(Number);
    const start = seats.indexOf(room.king);
    const order = seats.slice(start).concat(seats.slice(0, start));
    const pool = {...setup.districts.basic, ...setup.districts.unique};
    const availableColors = new Set(Object.keys(pool).filter(id => pool[id] && id !== "secret_vault")
        .map(id => api.districts[id].type));
    const players = order.map(id => describeSeat(api, room, setup, id, availableColors, knownHands[id] ?? []));
    const position = order.indexOf(slot);
    const me = players[position];
    const closest = Math.min(...players.map(p => p.left));
    const final = room.ender != null;
    const incomeWeight = final ? 0 : Math.min(1, closest / 3);
    for (const seat of players) {
        const {city, cards, gold, left, treasury} = seat;
        // Six coins fund even a large district. Excess cash is slower to
        // convert into points, especially with a short hand.
        const reserve = Math.min(6, gold) + Math.max(0, gold - 6) * 0.25;
        const sources = city.reduce((sum, card) => sum +
            production({api, setup, competitive: []}, city, card, cards) *
                (api.getDistrictType(card) === 9 ? 0.3 : 0.1), 0);
        const growth = 0.2 * (room.citySize - left) + sources;
        seat.strength += incomeWeight * (reserve + growth - treasury * gold) +
            (1 - incomeWeight) * (treasury ? 0 : gold);
    }
    const rivals = players.filter(p => p !== me).sort((a, b) => b.strength - a.strength);
    const gap = rivals[0].strength - me.strength;
    const roles = setup.characters;
    const highIncome = roles.filter(id => isHighIncome(id, me.counts[5], seats.length));
    const multiBuild = roles.filter(id => buildLimit(id) > 1 || ["4_4", "6_3"].includes(id) || characterRules(id).extraStolenBuild);
    const secondPass = room.phase === 1 && player.character.length > 0;
    const previous = (secondPass ? players.slice(position + 1) : []).concat(players.slice(0, position)).slice(-2);
    // The current crown can pick first now. When investing in future income,
    // also consider the seats before us around the table after a crown change
    const neighbors = players.slice(position + 1).concat(players.slice(0, position)).slice(-2);
    const expectedColors = final ? [] : knownCompetition(api, setup, neighbors);
    const competitive = competitiveColors(me, previous, final ? [] : knownCompetition(api, setup, previous));
    const lastPickSlot = seats.length >= 4 ? order.at(-1) : null;
    const positionInfo = {me, rivals, previous, competitive, gap, closest, final, highIncome, multiBuild, incomeWeight,
        pickOrder: order, neighbors, expectedColors,
        lastPickSlot, unusedRole, hiddenDiscards, duel, trio, singlePick, draftPosition: position,
        delay: gap > 4 && !final, firstPick: !secondPass && position === 0, players: seats.length};
    return {...positionInfo, ...raceForecast({...positionInfo, api, room, setup, player, slot}, players)};
}

export function canAdd(ctx, card, role = ctx.room.currentCharacter, city = ctx.me.city) {
    const {api, setup} = ctx;
    return card.type !== "secret_vault" && api.canAddDistrict(city, card.type, setup.rules, {
        ignoreLimit: characterRules(role).duplicates || api.countDistricts(city, "quarry") > 0
    });
}

// Count distinct future builds, consuming a duplicate allowance at most once.
export function usableCards(ctx, role) {
    const city = [...ctx.me.city];
    return ctx.player.hand.filter(card => {
        if (!canAdd(ctx, card, role, city)) return false;
        city.push(card);
        return true;
    });
}

// Inventory value only. Known cards and transfers from another hand never
// use the distribution of the district deck.
export function cardValue(ctx, source = "random", role = ctx.room.currentCharacter, count = 1) {
    if (source === "scholar") return 2;
    const {me, player, api, closest, final} = ctx;
    const useful = usableCards(ctx, role).filter(card => card.type !== "catacombs");
    const surplus = useful.length - me.left;
    let value = 1.2;
    if (surplus >= 0) value *= surplus > 0 ? 0.2 : 0.4;
    else if (!useful.length || me.gold >= 6 && useful.length === 1) value *= 1.6;
    else if (useful.length >= 4) value *= 0.7;
    if (player.hand.some(c => c.type !== "secret_vault" && !canAdd(ctx, c, role))) value *= 0.4;
    if (closest <= 1 && useful.length) value *= 0.6;
    if (me.missing.length && !me.canCompleteRainbow) value *= 0.75;
    if (source === "resource") value += 0.2 * api.countDistricts(me.city, "observatory");
    // A card retained until scoring has a separate marginal value with Map Room.
    value += api.countDistricts(me.city, "map_room") * (final || closest <= 1 ? 1 : 0.7);
    const risk = cardExposure(ctx, role, count);
    return value * (1 - (source === "hand" ? risk.held : risk.drawn));
}

// Price one opportunity to build across the entire draw. The remainder
// keeps its inventory value. A tactical search can replace this adjustment
// with its own expected build, without paying for the same hit twice.
export function deckEstimate(ctx, {source = "random", role = ctx.room.currentCharacter, count = 1,
    seen = source === "resource" ? ctx.api.getResourceCardCount(ctx.me.city, ctx.setup.rules) : count,
    budget = ctx.me.gold, limit = ctx.room.phase === 1 ? buildLimit(role) : ctx.room.buildDistricts,
    future = false, finishOdds} = {}) {
    const {api, room, me, final} = ctx;
    const base = cardValue(ctx, source, role, count);
    const reserve = !final && (future || limit <= 0 || room.buildingBan);
    // A Park draw or Navigator action supplies the next turn. Do not
    // project the current Wizard's privilege or a temporary ban forward.
    if (reserve) budget += api.getResourceGold(me.city, ctx.setup.rules);
    const next = reserve ? {...ctx, room: {...room, buildingBan: room.nextRoundBuildingBan},
        player: {...ctx.player, shamanForbiddenKind: null}} : ctx;
    const odds = !reserve && finishOdds ? {chance: finishOdds.finishChance, seen: finishOdds.seen} :
        growthOdds(next, {role: reserve ? null : role, budget, limit: reserve ? 1 : limit, seen,
            keepAll: source === "random", kept: source === "random" ? Math.min(count, seen) : undefined});
    const {chance} = odds;
    // Compare against a normal draw with two coins in the original setup.
    // Near the end a miss costs more, as fewer turns remain to use it.
    const neutral = source === "resource" ? ctx.reference.pair : ctx.reference.single;
    const urgency = 1 / Math.max(1, ctx.closest);
    const inventory = Math.max(0, base - api.countDistricts(me.city, "map_room") * (final || ctx.closest <= 1 ? 1 : 0.7));
    const adjustment = (chance - neutral) * urgency * Math.min(1, inventory) / Math.max(1, count);
    const value = !odds.seen ? 0 : base + adjustment;
    return {base, value, budget, seen: odds.seen, chance, reserve};
}

export function context(api, view) {
    const counts = view.startingCounts ?? initialCounts(view.setup);
    let total = 0, cheap = 0;
    for (const type in counts) {
        total += counts[type];
        if (api.districts[type].cost <= 2 && type !== "secret_vault" && type !== "catacombs") cheap += counts[type];
    }
    const reference = {single: hitChance(total, cheap, 1), pair: hitChance(total, cheap, 2)};
    return {...view, api, reference, unseen: unseenDistricts(view), ...analyze(api, view)};
}

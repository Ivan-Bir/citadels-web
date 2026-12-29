import {changedStanding} from "./standings.mjs";
import {buildLimit, characterRules, income, incomeKind} from "./characters.mjs";
import {hitChance, unseenDistricts} from "./draw.mjs";
import {canAdd, knownCompetition} from "./position.mjs";
import {openingValue} from "./opening.mjs";
import {keepValue, plan} from "./plans.mjs";

// Expected value of a specific card for the recipient. Income is only
// available on the branches where that player actually takes the role
export function rivalCard(ctx, rival, card) {
    const {api, room, scenario} = ctx;
    if (!rival || room.buildingBan || !room.playerCharacter[rival.slot].includes(0)) return 0;
    if (card.type === "secret_vault") return 3;
    const price = api.getBuildCost(rival.city, card);
    const cash = rival.gold + api.getResourceGold(rival.city, ctx.setup.rules);
    const city = [...rival.city, card];
    const gain = changedStanding(ctx, rival, city, Math.max(0, cash - price), Math.max(0, rival.cards - 1));
    const finish = api.getCityDistrictCount(city) >= room.citySize;
    const value = (openingValue(ctx, card, card) ?? Math.max(0, gain.total - rival.points))
        + (finish ? ctx.setup.rules.bonuses[ctx.final ? "otherCities" : "firstCity"] : 0);
    if (!scenario) return price <= cash && canAdd(ctx, card, null, rival.city) ? value : 0;
    let chance = 0;
    for (const [role, owners] of Object.entries(scenario.holders)) {
        const share = owners[rival.slot];
        if (!share || role === room.assassined || role === room.witched || buildLimit(role) < 1 ||
            !canAdd(ctx, card, role, rival.city) || api.getCharacterBuildRestriction(role, card)) continue;
        const extra = income({...ctx, me: rival}, role) + (characterRules(role).startGold ?? 0)
            + (role === "9_3" ? room.tax : 0);
        if (cash + extra >= price) chance += share;
    }
    return value * chance;
}

// The previous seat sees the offer immediately before us whenever we
// don't lead the draft. Only cards new to this observer add information
export function wizardTargets(ctx) {
    const {rivals, room, weights, pickOrder, draftPosition, players} = ctx;
    const options = rivals.filter(p => p.cards).map(p => {
        const distance = (draftPosition - pickOrder.indexOf(p.slot) + players) % players;
        const unknown = Math.max(0, p.cards - p.known.length);
        const remaining = Math.min(unknown, p.cards - 1);
        const information = weights.wizardInformation * ctx.incomeWeight *
            Math.min(1, remaining / 3) / distance;
        // A revealed victim of possession already lost the build
        const pending = room.playerCharacter[p.slot].includes(0);
        const disruption = pending && !room.buildingBan && p.left ?
            1 + (!p.city.length ? weights.firstDistrict : 0) +
            (p.ready && p.cards === 1 && !p.known.includes("catacombs") ? ctx.setup.rules.bonuses.firstCity : 0) : 0;
        const done = ctx.final && !pending && !p.known.includes("secret_vault") &&
            !ctx.api.countDistricts(p.city, "map_room");
        return {slot: p.slot, strength: p.strength, unknown, distance, information, disruption,
            score: (done ? 0 : p.strength) + information + disruption};
    });
    return options.sort((a, b) => b.score - a.score);
}

// Only the stolen card is exempt from the build limit. It still costs
// gold. In a possession the ordinary resource has already been taken.
function funding(ctx) {
    const {room, me, api} = ctx;
    const draft = room.phase === 1;
    const limit = draft ? buildLimit("3_2") : room.buildDistricts;
    const coins = draft || !room.tookResource ? api.getResourceGold(me.city, ctx.setup.rules) : 0;
    return {limit, coins, budget: me.gold + coins};
}

export function wizardBuild(ctx, original, {limit, coins, budget} = funding(ctx)) {
    const card = {...original, wizard: true};
    const hand = [...ctx.player.hand, card];
    const next = {...ctx, player: {...ctx.player, hand}, me: {...ctx.me, cards: hand.length}};
    const build = plan(next, budget, "3_2", limit, coins);
    return build && !build.hand.includes(card) ? build : null;
}

// Before paying a bribe we have not seen a hand yet. Price the option
// to build its best affordable card in addition to our own construction
export function wizardOpportunity(ctx, build) {
    if (ctx.final || ctx.room.buildingBan || build?.closing) return 0;
    const budget = build?.gold ?? ctx.me.gold;
    if (!budget) return 0;
    const {api, unseen} = ctx;
    const counts = Array(budget + 1).fill(0);
    function price(type) {
        const card = api.districts[type];
        return type === "secret_vault" || type === "mirror_hall" ? 0 :
            api.getBuildCost(ctx.me.city, {type, kind: card.type, cost: card.cost});
    }
    for (const [type, count] of Object.entries(unseen.counts)) {
        const cost = price(type);
        if (cost <= budget) counts[cost] += count;
    }
    let best = 0;
    for (const rival of ctx.rivals) {
        const known = Math.max(0, ...rival.known.map(price).filter(n => n <= budget));
        let value = known, hits = 0;
        for (let i = budget; i > known; i--) {
            hits += counts[i];
            value += hitChance(unseen.total, hits, rival.cards - rival.known.length);
        }
        best = Math.max(best, value);
    }
    return best * 0.55;
}

// A crown holder who has already acted can still lead the next round
// Discount a build requiring a particular role or extra income
export function nextFinish(ctx, rival, card, balance = rival?.gold) {
    const {room, api, setup} = ctx;
    if (!rival?.ready || ctx.final || room.nextRoundBuildingBan || card.type === "mirror_hall" ||
        !canAdd(ctx, card, null, rival.city)) return 0;
    const city = [...rival.city, card];
    if (api.getCityDistrictCount(city) < room.citySize) return 0;
    const ordinary = balance + api.getResourceGold(rival.city, setup.rules) - api.getBuildCost(rival.city, card);
    const first = room.characterInGame.includes("4_4") ? ctx.pickOrder.at(-1) : room.king;
    const scheduled = setup.rules.predictableDiscard && room.characterInGame[room.roundNumber % room.characterInGame.length];
    let best = 0;
    for (const role of room.characterInGame) {
        if (scheduled === role || buildLimit(role) < 1 || api.getCharacterBuildRestriction(role, card)) continue;
        const extra = ["cards", "points"].includes(incomeKind(ctx, role, rival.city))
            ? 0 : api.getCharacterIncome(rival.city, role);
        const gold = ordinary + extra + (characterRules(role).startGold ?? 0);
        if (gold < 0) continue;
        const after = changedStanding(ctx, rival, city, gold, rival.cards - 1);
        const value = after.total - rival.points + setup.rules.bonuses.firstCity;
        best = Math.max(best, value * (ordinary >= 0 ? 1 : first === rival.slot ? 0.6 : 0.35));
    }
    return best;
}

// Only the Wizard sees this offer. Try each actual card as an extra build
// in the normal planner. The server grants the real flag on transfer
export function wizardCard(ctx, catalog) {
    const {api, player, room, neighbors} = ctx;
    const rival = ctx.rivals.find(p => p.slot === room.targetSlot);
    const pending = rival && !room.buildingBan && room.playerCharacter[rival.slot].includes(0);
    // Denying a district matters only to the extent that the victim
    // cannot replace it with another affordable card from this hand
    const offered = catalog ?? player.choose;
    const threats = offered.map(card => pending ? rivalCard(ctx, rival, card) : nextFinish(ctx, rival, card));
    const fallback = ctx.me.ready && !ctx.final && !pending && rival?.ready ?
        Math.max(0, ...player.hand.map(card => nextFinish(ctx, ctx.me, card))) : null;
    const choices = offered.map((card, index) => {
        let next = ctx;
        if (!catalog && neighbors.includes(rival) && !ctx.final) {
            const known = player.choose.filter((_, i) => i !== index).map(c => c.type);
            const seats = neighbors.map(p => p === rival ? {...p, known} : p);
            next = {...ctx, expectedColors: knownCompetition(api, ctx.setup, seats)};
        }
        const build = wizardBuild(next, card);
        const replacement = catalog ? 0 : Math.max(0, ...threats.filter((_, i) => i !== index));
        const denial = Math.max(0, threats[index] - replacement) *
            (rival?.ready || ctx.final ? 1 : 1 / ctx.rivals.length);
        // A duplicate is legal during the theft only. When the budget
        // cannot cover it, evaluate keeping it under ordinary rules
        const duplicate = !build && !canAdd(ctx, card, null);
        // A saved card that will still be unaffordable next turn is
        // worth little against an immediate finish from the crown
        const stranded = !build && !pending && threats.some(Boolean) &&
            api.getBuildCost(ctx.me.city, card) > ctx.me.gold + api.getResourceGold(ctx.me.city, ctx.setup.rules);
        const backup = fallback != null && !build ? Math.max(0, nextFinish(ctx, ctx.me, card) - fallback) : 0;
        const keep = duplicate ? 0 : keepValue(next, card) * (stranded ? ctx.incomeWeight : 1) + backup;
        return {index, builds: !!build, wins: !!build?.wins, keep, denial, value: (build?.priority ?? keep) + denial};
    });
    if (catalog) return [
        choices.map(o => o.value - o.denial),
        choices.map(o => Number(o.wins) * 2 + Number(!rival?.ready && !ctx.final && o.builds)),
        choices.map(o => o.denial)
    ];
    return choices.sort((a, b) => b.wins - a.wins ||
        (!rival?.ready && !ctx.final ? b.builds - a.builds : 0) ||
        b.value - a.value || b.keep - a.keep || b.denial - a.denial || b.index - a.index)[0];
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

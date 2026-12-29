import {buildLimit, characterRules, income, possibleRoles, rivalCanAct} from "./characters.mjs";
import {districtCard, hitChance} from "./draw.mjs";
import {openingAdjustment, openingValue, priorityUpgrade} from "./opening.mjs";
import {colorProfile, competitiveColors, knownCompetition, lastingPoints, nominalPreference, setupLoss} from "./position.mjs";
import {afterRelief, endTurnIncome, plan, projectedScore} from "./plans.mjs";
import {handIncome, potential} from "./development.mjs";
import {isResourceDistrict, production, theaterValue} from "./production.mjs";
import {buildProspect} from "./prospects.mjs";
import {lastReply, margin} from "./standings.mjs";

const transferred = card => card.type === "winery" ? {...card, wineAge: 0} : card;

// The recipient's payment matters for the Treasury. Unknown cards never
// enter the calculation, and unchanged personal bonuses cancel in the delta.
function rivalScore(ctx, p, city, gold, ender) {
    const {api, room, setup} = ctx;
    const {firstCity, otherCities, allColors} = setup.rules.bonuses;
    return api.calculateDistrictScoreDetails(city, {
        handCount: p.cards, gold, crowned: room.king === p.slot, allColorsBonus: allColors,
        firstCityBonus: ender === p.slot ? firstCity : 0,
        completedCityBonus: ender !== p.slot && api.getCityDistrictCount(city) >= room.citySize ? otherCities : 0
    });
}

function bonusChanges(before, after) {
    const changes = {};
    for (const b of before.bonuses) changes[b.id] = -b.points;
    for (const b of after.bonuses) changes[b.id] = (changes[b.id] ?? 0) + b.points;
    return Object.fromEntries(Object.entries(changes).filter(([, points]) => points));
}

// Count only discounts that can still be spent, after the proposed build.
// A second copy in hand must also fit the duplicate limit.
function factorySavings(ctx, city, hand) {
    const {api, setup, room} = ctx;
    const without = city.filter(c => c.type !== "factory");
    if (without.length === city.length) return 0;
    const planned = [...city];
    const ignoreLimit = api.countDistricts(city, "quarry") > 0;
    let savings = 0;
    const specials = hand.filter(c => api.getDistrictType(c) === 9 && c.type !== "secret_vault");
    const discount = card => api.getBuildCost(without, card) - api.getBuildCost(city, card);
    for (const card of specials.sort((a, b) => discount(b) - discount(a))) {
        if (api.getCityDistrictCount(planned) >= room.citySize) break;
        if (!discount(card) || !api.canAddDistrict(planned, card.type, setup.rules, {ignoreLimit})) continue;
        savings += discount(card);
        planned.push(card);
    }
    return savings;
}

function wallProtection(ctx, city) {
    const {api, room, setup} = ctx;
    const walls = api.getGreatWallCount(city);
    if (!walls) return 0;
    const ready = api.getCityDistrictCount(city) === room.citySize - 1;
    const exposed = city.some((card, i) => {
        if (card.type === "great_wall" || api.getKeepProtection(city, i)) return false;
        const cost = card.cost + Number(card.decoration || 0);
        if (setup.characters[7] === "8_3" && cost > 3) return false;
        return ready || cost >= 4 || isResourceDistrict(card.type) || card.type === "framework";
    });
    return exposed ? walls * 0.5 : 0;
}

function productivity(ctx, city, card, remaining, competitive) {
    if (card.type === "gold_mine") return Math.min(3, ctx.closest + 0.5);
    if (card.type === "theater") return theaterValue(ctx, city);
    const left = ctx.room.citySize - ctx.api.getCityDistrictCount(city);
    if (card.type === "library" && left <= 2 && remaining >= left &&
        !ctx.api.countDistricts(city, "map_room") && !ctx.api.countDistricts(city, "laboratory")) return 0;
    const color = ctx.api.getDistrictType(card);
    const role = ctx.setup.characters[color - 1];
    const multiplier = characterRules(role).incomeMultiplier ?? 1;
    return production({...ctx, competitive}, city, card, remaining) * multiplier;
}

// A trade already credits the printed points and future production.
// Apply only the remaining opening premium, on both sides of the trade.
function openingPremium(ctx, card, output) {
    if (ctx.api.getDistrictType(card) !== 9) return 0;
    const preferred = openingValue(ctx, card, card);
    if (!priorityUpgrade(ctx, preferred)) return 0;
    return Math.max(0, openingAdjustment(ctx, preferred, card.cost + output));
}

function exchangePoints(ctx, details) {
    const rainbow = details.bonuses.some(b => b.id === "all_colors");
    const bridge = details.bonuses.find(b => b.id === "stone_bridge")?.points ?? 0;
    return lastingPoints(ctx, details) - (rainbow ? 0 : bridge * ctx.incomeWeight);
}

// Compare the best follow-up on both sides of a trade, including a
// Factory acquired now and a Gold Mine still in hand
function unlockedBuild(ctx, city, hand, gold) {
    const {api} = ctx;
    const mines = api.countDistricts(city, "gold_mine");
    const factory = api.countDistricts(city, "factory");
    if ((!mines && !factory) || !hand.length || ctx.room.nextRoundBuildingBan) return 0;
    const budget = gold + ctx.setup.rules.resourceGold;
    const ignoreLimit = api.countDistricts(city, "quarry") > 0;
    let best = 0, ordinary = 0;
    for (const card of hand) {
        if (["secret_vault", "mirror_hall"].includes(card.type) || api.getBuildCost(city, card) > budget + mines ||
            !api.canAddDistrict(city, card.type, ctx.setup.rules, {ignoreLimit})) continue;
        best = Math.max(best, card.cost);
        if (api.getBuildCost([], card) <= budget) ordinary = Math.max(ordinary, card.cost);
    }
    return (best - ordinary) * 0.35;
}

function exchangePrice({api, setup}, own, i, other, j) {
    if (api.getKeepProtection(own, i) || api.getKeepProtection(other, j) ||
        !api.canAddDistrict(own, other[j].type, setup.rules, {removeIndex: i}) ||
        !api.canAddDistrict(other, own[i].type, setup.rules, {removeIndex: j})) return Infinity;
    return Math.max(0, other[j].cost + Number(other[j].decoration || 0) + api.getGreatWallCount(other)
        - own[i].cost - Number(own[i].decoration || 0));
}

// Public alternative for the draft tree. No guessed hand can be passed to
// the full planner as if it belonged to the acting seat
export function publicTrade(ctx, actor) {
    const {api, room, setup} = ctx;
    const military = api.getColorIncome(actor.city, 8);
    const cash = actor.gold + api.getResourceGold(actor.city, ctx.setup.rules);
    const base = rivalScore(ctx, actor, actor.city, cash + military, null).total;
    let best;
    for (const p of [ctx.me, ...ctx.rivals]) {
        if (p === actor || (!p.left && !setup.rules.diplomatCompleteCity) || api.getRankEightProtection(room, p.slot)) continue;
        const before = rivalScore(ctx, p, p.city, p.gold, null).total;
        for (const [i, own] of actor.city.entries()) for (const [j, other] of p.city.entries()) {
            const cost = exchangePrice(ctx, actor.city, i, p.city, j);
            if (cost > cash + military) continue;
            const city = actor.city.with(i, transferred(other));
            const theirs = p.city.with(j, transferred(own));
            const gain = rivalScore(ctx, actor, city, cash + military - cost, null).total - base;
            const damage = before - rivalScore(ctx, p, theirs, p.gold + cost, null).total;
            const score = gain + damage / ctx.rivals.length - cost * 0.5;
            if (score > (best?.score ?? 0))
                best = {slot: p.slot, give: own.type, receive: other.type, cost, gain, damage, score};
        }
    }
    return best;
}

// After rank eight only a still-pending rank nine can spend the payment
// this round. Compare the very same received city with and without cash
function fundedReply(ctx, p, cost, ender) {
    const {room, api} = ctx;
    const ninth = room.characterInGame[8];
    if (!cost || !ninth || !p.left || room.buildingBan || buildLimit(ninth) < 1 ||
        room.witched === ninth || room.robbed === ninth || !rivalCanAct(ctx, ninth, p)) return;
    const draft = ctx.scenario?.ninth?.[p.slot];
    const visible = Object.values(room.playerCharacter);
    const pending = room.playerCharacter[p.slot].includes(0) && visible.some(ids => ids.includes("8_2")) &&
        !visible.some(ids => ids.includes(ninth));
    const chance = !ctx.drafting ? Number(pending) : draft?.chance ?? 0;
    if (!chance) return;
    const fourth = room.characterInGame[3];
    const index = ctx.pickOrder.indexOf(p.slot);
    const adjacent = [ctx.pickOrder.at(index - 1), ctx.pickOrder[(index + 1) % ctx.players]];
    const queen = ninth === "9_2" && room.assassined !== fourth ?
        draft?.neighbor ?? Number(adjacent.some(slot => room.playerCharacter[slot].includes(fourth))) : 0;
    const bonus = ninth === "9_3" ? room.tax : 0;
    const coins = api.getResourceGold(p.city, ctx.setup.rules);
    const draw = api.getResourceCardCount(p.city, ctx.setup.rules);
    const best = balance => {
        const cash = buildProspect(ctx, p, ninth, balance + coins);
        const cards = room.districtDeckCount + room.districtDiscardCount ?
            buildProspect(ctx, p, ninth, balance, draw) : cash;
        return {value: Math.max(cash.value, cards.value), finish: Math.max(cash.finish, cards.finish)};
    };
    let gain = 0, finish = 0;
    for (const [extra, prob] of [[0, 1 - queen], [3, queen]]) {
        if (!prob) continue;
        const before = best(p.gold - cost + bonus + extra);
        const after = best(p.gold + bonus + extra);
        gain += prob * (after.value - before.value);
        finish += prob * (after.finish - before.finish);
    }
    const {firstCity, otherCities} = ctx.setup.rules.bonuses;
    return {chance, gain, finish, loss: chance * (gain + finish * (ender == null ? firstCity : otherCities))};
}

// A city still open at draft time may close before the Diplomat is called
function closedBeforeEight(ctx, rival) {
    if (!ctx.drafting || !rival.ready || ctx.room.buildingBan || ctx.setup.rules.diplomatCompleteCity) return 0;
    const {room, player, scenario, api} = ctx;
    const roles = possibleRoles(ctx).filter(id => id < "8" && !player.character.includes(id) &&
        id !== ctx.draftRole && id !== room.witched && id !== room.assassined);
    if (!scenario && ctx.players !== 2) return 0;
    let prob = 0;
    for (const role of roles) {
        if (buildLimit(role) < 1) continue;
        if (scenario) {
            const chance = scenario.holders[role]?.[rival.slot] ?? 0;
            prob += chance * ctx.outlook[rival.slot][role].finish;
        } else {
            const incomeGold = income({...ctx, me: rival}, role) + (characterRules(role).startGold ?? 0);
            const coins = buildProspect(ctx, rival, role, rival.gold + incomeGold + api.getResourceGold(rival.city, ctx.setup.rules));
            const draw = buildProspect(ctx, rival, role, rival.gold + incomeGold,
                Math.min(api.getResourceCardCount(rival.city, ctx.setup.rules), room.districtDeckCount + room.districtDiscardCount));
            prob += Math.max(coins.finish, draw.finish) / roles.length;
        }
    }
    return Math.min(1, prob);
}

// A pending Diplomat can collect military income before an exchange.
// This estimates access to a Framework, not a promise to take it.
export function frameworkExposure(ctx, pending) {
    const {api, me, room, setup} = ctx;
    if (api.getRankEightProtection(room, me.slot) || (!me.left && !setup.rules.diplomatCompleteCity)) return 0;
    let chance = 0;
    for (const {p, role, share} of pending) {
        if (role !== "8_2") continue;
        const budget = p.gold + api.getResourceGold(p.city, ctx.setup.rules) + income({...ctx, me: p}, role, p.city);
        if (me.city.some((card, j) => card.type === "framework" &&
            p.city.some((_, i) => exchangePrice(ctx, p.city, i, me.city, j) <= budget))) chance += share;
    }
    return Math.min(1, chance);
}

// Compare against passing on the exchange with the same opportunity to
// build. The budget already includes one military payout.
function continuation(ctx, city, gold, rival, ender, productionWeight) {
    const {room, player, me, api} = ctx;
    const left = Math.max(0, room.citySize - api.getCityDistrictCount(city));
    const profile = colorProfile(api, city);
    const missing = Object.keys(profile.counts).map(Number).filter(c => !profile.counts[c]);
    const owner = {...me, ...profile, city, gold, left, ready: left === 1, missing};
    const previous = rival ? ctx.previous.map(p => p.slot === rival.slot ? rival : p) : ctx.previous;
    const expectedColors = rival?.known.length && ctx.neighbors.some(p => p.slot === rival.slot)
        ? knownCompetition(api, ctx.setup, ctx.neighbors.map(p => p.slot === rival.slot ? rival : p))
        : ctx.expectedColors;
    const next = {...ctx, me: owner, previous, expectedColors, competitive: competitiveColors(profile, previous, expectedColors),
        final: ender != null, room: {...room, ender, incomeAction: false},
        rivals: rival ? ctx.rivals.map(p => p.slot === rival.slot ? rival : p) : ctx.rivals};
    const current = projectedScore(next, city, player.hand, gold);
    owner.points = current.total;
    const build = player.hand.length && !room.buildingBan ? plan(next) : null;
    const result = build?.city ?? city;
    const hand = build?.hand ?? player.hand;
    const remainingGold = build?.gold ?? gold;
    // The Poor House pays only after the exchange, income and construction.
    // It can affect the Treasury but cannot finance any of these commands.
    const {relief, court} = endTurnIncome(ctx, result, remainingGold);
    const endGold = remainingGold + relief + court;
    const score = endGold !== remainingGold ? projectedScore(next, result, hand, endGold) : build?.score ?? current;
    const closing = next.final || score.citySize >= room.citySize;
    const competitive = competitiveColors(colorProfile(api, result), previous, expectedColors);
    const usable = () => hand.filter(c => c.type !== "secret_vault" && api.canAddDistrict(result, c.type, ctx.setup.rules,
        {ignoreLimit: api.countDistricts(result, "quarry") > 0})).length;
    const carried = card => relief ? afterRelief(api, card) : card;
    const output = card => card.type === "factory" ? 0 :
        handIncome(ctx, {city: result, hand, gold: remainingGold}, card) ??
        productivity(ctx, result, carried(card), card.type === "library" ? usable() : hand.length, competitive);
    // Compare the cities after construction. A Framework may already
    // have been spent, or the same special built without the exchange.
    const opening = closing || room.roundNumber > 3 ? 0 : result.reduce((total, card) =>
        total + openingPremium(ctx, carried(card), output(card) * productionWeight), 0);
    return {score, build, output, competitive, endGold, relief, court, opening,
        followup: closing ? 0 : unlockedBuild(ctx, result, hand, endGold),
        protection: closing ? 0 : wallProtection(ctx, result),
        savings: closing ? 0 : factorySavings(ctx, result, hand),
        links: closing ? 0 : potential(next, result, hand, {includeFactory: false, gold: endGold})};
}

function exchangesNow(ctx) {
    const {api, setup, room, me, rivals} = ctx;
    if (!me.city.length) return;
    const productionWeight = Math.max(0.5, (ctx.weights.futureIncome + ctx.weights.cityIncome) / 2);
    const weight = ctx.incomeWeight * productionWeight;
    const before = room.incomeAction ? income(ctx, "8_2") : 0;
    const baseline = continuation(ctx, me.city, me.gold + before, null, room.ender, productionWeight);
    const covered = new Set([...me.city, ...ctx.player.hand].map(card => api.getDistrictType(card)));
    const options = [];
    const rivalsBest = Math.max(...rivals.map(p => p.points));
    for (const p of rivals) {
        if ((!p.left && !setup.rules.diplomatCompleteCity) || api.getRankEightProtection(room, p.slot)) continue;
        const closesFirst = closedBeforeEight(ctx, p);
        if (closesFirst === 1) continue;
        const oldScore = rivalScore(ctx, p, p.city, p.gold, room.ender);
        for (const [i, own] of me.city.entries()) {
            for (const [j, other] of p.city.entries()) {
                const cost = exchangePrice(ctx, me.city, i, p.city, j);
                if (cost > me.gold + before) continue;
                const city = me.city.with(i, transferred(other));
                const theirs = p.city.with(j, transferred(own));
                const after = room.incomeAction ? income(ctx, "8_2", city) : 0;
                // The new district cannot finance its own acquisition.
                const collectFirst = cost > me.gold || before > after;
                const payout = collectFirst ? before : after;
                const net = payout - cost;
                const ender = room.ender ?? (api.getCityDistrictCount(city) >= room.citySize ? me.slot
                    : api.getCityDistrictCount(theirs) >= room.citySize ? p.slot : null);
                const theirScore = rivalScore(ctx, p, theirs, p.gold + cost, ender);
                const damage = oldScore.total - theirScore.total;
                const left = Math.max(0, room.citySize - theirScore.citySize);
                const rival = {...p, ...colorProfile(api, theirs), city: theirs, gold: p.gold + cost,
                    points: p.points - damage, left, ready: left === 1};
                const next = continuation(ctx, city, me.gold + net, rival, ender, productionWeight);
                const points = next.score.total - baseline.score.total;
                const nominal = next.score.nominal - baseline.score.nominal;
                const highest = Math.max(...rivals.map(q => q === p ? rival.points : q.points));
                const closing = ender != null || next.score.citySize >= room.citySize;
                if (room.ender == null && closing && next.score.total < highest) continue;
                const links = closing ? 0 : next.links - baseline.links;
                const setupDamage = closing ? 0 : setupLoss(ctx, p, theirScore.citySize) - setupLoss(ctx, rival, oldScore.citySize);
                const threshold = room.citySize - 1;
                const ownSetup = closing ? 0 : (Number(next.score.citySize === threshold) -
                    Number(baseline.score.citySize === threshold)) * (ctx.weights.setupLoss + ctx.weights.citySetup);
                const ownGain = closing ? points : exchangePoints(ctx, next.score) - exchangePoints(ctx, baseline.score);
                const rivalLoss = closing ? damage : exchangePoints(ctx, oldScore) - exchangePoints(ctx, theirScore);
                const growth = closing ? 0 : (next.score.citySize - baseline.score.citySize) * (0.5 + ctx.weights.cityGrowth);
                const pressure = p.slot === ctx.threatSlot || p.ready ? 1 : 1 / rivals.length;
                const savings = closing ? 0 : next.savings - baseline.savings;
                const futureIncome = closing ? 0 : next.output(other) - baseline.output(own) + savings;
                // When buying into competition lowers future income, value the
                // transferred coins in full on both sides. The paid nominal
                // difference alone should not justify losing a free color.
                const color = api.getDistrictType(other);
                const newSource = futureIncome > 0 && !covered.has(color) && api.hasColorIncome(setup.characters[color - 1]);
                const newCompetition = next.competitive.includes(color) && !baseline.competitive.includes(color);
                const extraCost = newCompetition && futureIncome < 0 ? 0.5 * cost * ctx.incomeWeight : 0;
                const reserve = closing ? 0 : 0.5 * (next.endGold - baseline.endGold) *
                    (api.countDistricts(city, "imperial_treasury") ? ctx.incomeWeight : 1);
                const compensation = 0.5 * cost * ctx.incomeWeight + extraCost;
                const protection = closing ? 0 : next.protection - baseline.protection;
                const rivalIncomeLoss = closing ? 0 : productivity(ctx, p.city, other, p.cards, []) -
                    productivity(ctx, theirs, own, p.cards, []);
                const rivalProtectionLoss = closing ? 0 : wallProtection(ctx, p.city) - wallProtection(ctx, theirs);
                const opening = closing ? 0 : next.opening - baseline.opening;
                const followup = closing ? 0 : (next.followup - baseline.followup) * ctx.incomeWeight;
                const reply = fundedReply(ctx, rival, cost, ender);
                const incomeValue = net + next.relief + next.court - baseline.relief - baseline.court + weight * futureIncome;
                // Before the race to finish, denying a temporary leader
                // points helps every other player. An income gain lasts.
                const attackOnly = rivalLoss > 0 && ownGain <= 0 && futureIncome <= 0;
                const denial = attackOnly && p.slot === ctx.threatSlot && !p.canFinish && ctx.closest > 2
                    ? Math.max(1 / rivals.length, 1 / (ctx.closest - 1)) : pressure;
                // At scoring, only a change in the strongest opponent's
                // score affects the margin.
                const impact = closing ? rivalsBest - highest : denial * rivalLoss + pressure * (setupDamage - compensation +
                    weight * (rivalIncomeLoss + rivalProtectionLoss));
                const tradeValue = ownGain + nominalPreference * nominal + impact + reserve - extraCost + growth + ownSetup + links * ctx.incomeWeight +
                    weight * (futureIncome + protection) + followup + opening - (reply?.loss ?? 0);
                const score = (1 - closesFirst) * tradeValue;
                options.push({args: [i, p.slot, j], give: own.type, receive: other.type, cost, before, after,
                    collectFirst, payout, net, points, nominal, damage, links, score, newSource, builds: next.build?.builds ?? [],
                    opening, relief: next.relief, court: next.court, endGold: next.endGold,
                    futureIncome, newCompetition, factorySavings: savings, protection, rivalIncomeLoss, rivalProtectionLoss, incomeValue,
                    total: next.score.total, rivalTotal: rival.points, setupDamage, ownGain, rivalLoss, followup, reply, closesFirst,
                    fundsBuild: !baseline.build && !!next.build, bonuses: bonusChanges(baseline.score, next.score),
                    rivalBonuses: bonusChanges(oldScore, theirScore)});
            }
        }
    }
    if (!options.length) return;
    options.sort((a, b) => b.score - a.score || b.points - a.points || b.net - a.net ||
        Number(b.newSource) - Number(a.newSource));
    const best = options[0];
    if (best.score <= 0) return;
    // Only the selected trade needs a full tie-break and rank-nine reply
    if (ctx.final) {
        const [i, slot, j] = best.args;
        const p = rivals.find(q => q.slot === slot);
        const theirs = p.city.with(j, transferred(me.city[i]));
        const own = {total: best.total, nominal: baseline.score.nominal + best.nominal, gold: best.endGold};
        best.standing = margin(ctx, own, p, lastReply(ctx, p, theirs, p.gold + best.cost));
    }
    const max = field => options.reduce((a, b) => b[field] > a[field] ? b : a);
    return {...best, passPriority: baseline.build?.priority ?? 0, evaluated: options.length, alternatives: {
        income: max("incomeValue"), points: max("points"), damage: max("damage"),
        nextBuild: max("followup"), factory: options.find(o => o.receive === "factory"),
        fundedReply: options.find(o => o.reply?.loss > 0)
    }};
}

// With an empty city, a cheap card with no future income can be a better
// offer than the first district we would choose to keep.
function* offers(ctx, build, cash = 0) {
    if (build?.first.event !== "build" || build.builds.length !== 1 || build.closing || !build.canCollect) return;
    yield build;
    if (ctx.me.city.length || ctx.room.roundNumber !== 1) return;
    const tried = new Set(build.builds);
    for (const [firstIndex, card] of ctx.player.hand.entries()) {
        if (tried.has(card.type) || card.cost > 2 || production(ctx, [card], card, ctx.me.cards - 1)) continue;
        tried.add(card.type);
        const other = plan(ctx, ctx.me.gold + cash, "8_2", 1, cash, {firstIndex});
        if (other?.first.event === "build" && other.builds.length === 1 && !other.closing) yield other;
    }
}

// At draft time there are no actual targets. Estimate whether an earlier
// builder can put an affordable, productive district on the table. Keep
// this separate from exchangesNow, which alone can name a target.
export function openingExchange(ctx, build, cash) {
    const {api, unseen, rivals} = ctx;
    let best;
    for (const offer of offers(ctx, build, cash)) {
        const own = offer.city[0];
        if (api.getKeepProtection(offer.city, 0)) continue;
        // Compare the district we would receive with the one we'd keep
        // without a trade. Only the opponent keeps the offered district.
        const keep = build.city[0];
        const baseline = production(ctx, build.city, keep, build.hand.length);
        const keepPremium = openingPremium(ctx, keep, baseline);
        const retained = build.gold + build.extraIncome;
        const keepGold = retained + Number(retained === 0 && api.getPoorHouseGold(keep) > 0);
        const donated = production(ctx, offer.city, own, offer.hand.length);
        const options = [];
        for (const [type, count] of Object.entries(unseen.counts)) {
            if (!count || type === "mirror_hall" || type === "secret_vault") continue;
            const card = districtCard(api, type);
            const price = Math.max(0, card.cost - own.cost + api.getGreatWallCount([card]));
            const available = price <= offer.gold + offer.extraIncome && !api.getKeepProtection([card], 0);
            const output = production(ctx, [card], card, offer.hand.length);
            const military = price > offer.gold ? offer.extraIncome : Math.max(offer.extraIncome, api.getDistrictIncome(card, 8));
            const left = offer.gold + military - price;
            const reserve = left + Number(left === 0 && api.getPoorHouseGold(card) > 0) - keepGold;
            const rivalLoss = card.cost - own.cost - price / 2 + (output - donated) * ctx.incomeWeight;
            const value = card.cost - keep.cost + reserve / 2 + (output - baseline) * ctx.incomeWeight +
                rivalLoss / rivals.length + openingPremium(ctx, card, output) - keepPremium;
            options.push({card, count, value: available ? Math.max(0, value) : 0});
        }
        let miss = 1, mass = 0, total = 0;
        for (const p of rivals) {
            if (!p.cards) continue;
            let chance = 0;
            for (const {p: actor, target: {role}, share} of ctx.openingBuilders) {
                if (actor !== p || !share || role >= "8" || role === "5_1" || buildLimit(role) < 1) continue;
                const budget = p.gold + api.getResourceGold(p.city, ctx.setup.rules) + (characterRules(role).startGold ?? 0);
                let affordable = 0, hits = 0, sum = 0;
                for (const {card, count, value} of options) {
                    if (card.cost > budget || api.getCharacterBuildRestriction(role, card)) continue;
                    affordable += count;
                    if (!value) continue;
                    hits += count;
                    sum += count * value;
                }
                if (!hits) continue;
                // The rival chooses one of their affordable cards, not
                // necessarily the one that would suit the Diplomat.
                const rate = share * hitChance(unseen.total, affordable, p.cards) / affordable;
                chance += rate * hits;
                total += rate * sum;
            }
            mass += chance;
            miss *= 1 - Math.min(1, chance);
        }
        if (!mass) continue;
        const score = (1 - miss) * total / mass;
        if (score > (best?.score ?? 0)) best = {give: own.type, chance: 1 - miss, score};
    }
    return best;
}

function exchangeAfterBuild(ctx, build) {
    const {api, room, me, player} = ctx;
    const left = room.citySize - build.score.citySize;
    const after = exchangesNow({...ctx, startCitySize: ctx.startCitySize ?? api.getCityDistrictCount(me.city),
        room: {...room, buildDistricts: build.limit},
        player: {...player, hand: build.hand},
        me: {...me, ...colorProfile(api, build.city), city: build.city, gold: build.gold,
            cards: build.hand.length, points: build.score.total, left, ready: left === 1}});
    if (!after) return;
    return {...after, buildFirst: build.first, builds: [...build.builds, ...after.builds]};
}

export function diplomatOptions(ctx, build = plan(ctx)) {
    let best = exchangesNow(ctx);
    if (!ctx.rivals.some(p => p.city.length)) return best;
    let value = best ? best.passPriority + best.score : build?.priority ?? 0;
    for (const offer of offers(ctx, build)) {
        const after = exchangeAfterBuild(ctx, offer);
        if (!after || offer.priority + after.score <= value) continue;
        value = offer.priority + after.score;
        best = {...after, score: value - build.priority};
    }
    return best;
}

// The turn executor prioritizes an immediately winning build, then
// revisits exchanges with the districts and gold actually left
export function finishingExchange(ctx) {
    const build = plan(ctx);
    return build?.wins ? exchangeAfterBuild(ctx, build) : diplomatOptions(ctx, build);
}

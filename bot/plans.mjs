import {canAdd, deckEstimate, colorProfile, competitiveColors, lastingPoints} from "./position.mjs";
import {characterRules, income, nextMagicianRisk, possibleRoles} from "./characters.mjs";
import {cheapReplacement, openingAdjustment, openingValue, priorityUpgrade, weakCards} from "./opening.mjs";
import {developmentValue} from "./development.mjs";

import {districtOptions} from "./finish-odds.mjs";
export {districtOptions} from "./finish-odds.mjs";

export function projectedScore(ctx, city, hand, gold) {
    const {api, me, room, setup, player} = ctx;
    const complete = api.getCityDistrictCount(city) >= room.citySize;
    const first = room.ender ?? (complete ? me.slot : null);
    const {firstCity, otherCities, allColors} = setup.rules.bonuses;
    return api.calculateDistrictScoreDetails(city, {
        handCount: hand.length, gold, crowned: room.king === me.slot,
        secretVaultCount: api.countDistricts(hand, "secret_vault"),
        moneylenderPoints: player.moneylenderPoints,
        firstCityBonus: first === me.slot ? firstCity : 0,
        completedCityBonus: complete && first !== me.slot ? otherCities : 0,
        allColorsBonus: allColors
    });
}

export function leadsOnBoard(ctx, score, gold) {
    return ctx.rivals.every(p => {
        // A rival with a choice of cards may still play an expensive district.
        // Require a margin for uncertainty; once the round is final we cannot delay it.
        if (!ctx.final && p.slot === ctx.threatSlot && p.cards >= 2 &&
            p.points + Math.min(6, p.gold) > score.total && p.projected >= score.total + 2)
            return false;
        const nominal = p.city.reduce((n, card) => n + card.cost, 0);
        return score.total > p.points || score.total === p.points &&
            (score.nominal > nominal || score.nominal === nominal && gold >= p.gold);
    });
}

// Keep the rules score intact. Only a closing plan can cash in the current
// crown bonus, and building another district must not lose an existing bonus.
function temporaryBonus(score, card, city) {
    if (card.type !== "memorial") return 0;
    const bonus = score.bonuses.find(b => b.id === "memorial");
    return bonus ? bonus.points / city.filter(c => c.type === "memorial").length : 0;
}

// Compare future income and bonuses still within reach. Actual points come from the rules.
function futureValue(ctx, city, card, rest, earnsGold = false) {
    const {api, previous, incomeWeight, setup, me} = ctx;
    const color = api.getDistrictType(card);
    const profile = colorProfile(api, city);
    const {counts, dominant} = profile;
    const contested = competitiveColors(profile, previous).includes(color);
    let value = 0;
    if ([4, 5, 6, 8].includes(color) && setup.characters[color - 1] !== "6_2") {
        const focus = dominant.includes(color) && counts[color] > 1;
        // Rank four is exempt from the random face-up discard. Scale the
        // advantage by how many of the other ranks can be discarded.
        const availability = color === 4 && !contested && !ctx.rivals.some(p => p.dominant.includes(color))
            ? 1 + ctx.room.characterFace.length / (setup.characters.length - 1) : 1;
        value += (contested ? 0.2 : focus ? 1.4 : 0.6) * api.getDistrictIncome(card, color) * availability *
            ctx.weights.futureIncome;
    }
    if (card.type === "tavern" && !earnsGold) value -= 0.2;
    const missing = Object.keys(counts).map(Number).filter(c => !counts[c]);
    if (me.canCompleteRainbow && !me.counts[color] && counts[color] === 1 &&
        missing.length && missing.length < me.missing.length && missing.length < me.left) {
        const covered = missing.every(c => rest.some(other => api.getDistrictType(other) === c));
        value += setup.rules.bonuses.allColors * (covered ? 0.6 : 0.2);
    }
    if (card.type === "well_of_wishes")
        value += Math.min(Math.max(0, me.left - 1), rest.filter(c => api.getDistrictType(c) === 9).length) * 0.7;
    if (card.type === "factory") {
        // Use the setup's share of special districts, not the hidden draw pile.
        const total = pool => Object.values(pool).reduce((n, copies) => n + copies, 0);
        const unique = total(setup.districts.unique);
        const share = unique / Math.max(1, unique + total(setup.districts.basic));
        const spaces = Math.max(0, me.left - 1);
        const known = rest.filter(c => api.getDistrictType(c) === 9 && c.type !== "secret_vault").length;
        value += Math.min(spaces, Math.max(known * 0.7, spaces * share));
    }
    if (card.type === "capitol" && Math.max(...Object.values(counts)) === 2 &&
        rest.some(c => counts[api.getDistrictType(c)] === 2)) value += 1.5;
    if (card.type === "museum" && rest.length > 1) value += 1;
    if (card.type === "quarry" && rest.some(c => !canAdd(ctx, c))) value += 1;
    if (["library", "gold_mine", "laboratory", "flea_market"].includes(card.type)) value += ctx.weights.futureIncome;
    if (card.type === "park" && rest.length <= 1) value += ctx.weights.futureIncome;
    if (ctx.weights.crown && color === 4) value += ctx.weights.crown * 0.12;
    return value * incomeWeight;
}

function keepOption(ctx, original, card) {
    const {me, api, player, room} = ctx;
    if (card.type === "secret_vault") return 6;
    if (!canAdd(ctx, card)) return 0;
    const price = api.getBuildCost(me.city, original);
    const rest = player.hand.filter(c => c !== original);
    const city = [...me.city, card];
    const sacrifice = card.type === "necropolis" && me.city.find(cheapReplacement);
    const weakCount = card.type === "den_of_thieves" ? weakCards(ctx, rest, me.city, room.currentCharacter).size : 0;
    const affordable = (sacrifice || price <= me.gold + weakCount) && room.buildDistricts !== -1 &&
        !api.getCharacterBuildRestriction(room.currentCharacter, card, player.shamanForbiddenKind);
    const urgency = affordable && (ctx.final || me.ready) ? 5 : 0;
    const score = projectedScore(ctx, city, rest, Math.max(0, me.gold - price));
    const gain = score.total - me.points - (ctx.final || score.citySize >= room.citySize ? 0 :
        temporaryBonus(score, card, city) + (card.type === "imperial_treasury" ? Math.max(0, me.gold - price) * ctx.incomeWeight : 0));
    const earnsGold = affordable && room.incomeAction && income(ctx, room.currentCharacter, city) > income(ctx, room.currentCharacter);
    const future = futureValue(ctx, city, card, rest, earnsGold) + (earnsGold ? ctx.incomeWeight : 0);
    const base = openingValue(ctx, original, card, {sacrifice, weakCount});
    const adjustment = score.citySize >= room.citySize ? 0 :
        openingAdjustment(ctx, base == null ? null : base * 0.6, card.cost * 0.35 + future);
    const preference = ctx.weights.cityGrowth || ctx.weights.cityIncome || ctx.weights.specialSynergy ||
        ctx.weights.citySetup || ctx.weights.conditionalLinks
        ? developmentValue(ctx, {city: me.city, hand: player.hand, gold: me.gold,
            score: projectedScore(ctx, me.city, player.hand, me.gold)},
            {city, hand: rest, gold: Math.max(0, me.gold - price), score}, card) : 0;
    return 1 + Math.max(0, gain * 0.6 - price * 0.25) + future + adjustment + preference
        + (affordable ? 1 + ctx.weights.immediatePoints * gain : 0) + urgency;
}

export function keepValue(ctx, original) {
    if (original.type !== "mirror_hall") return keepOption(ctx, original, original);
    let value = 0;
    for (const {card} of districtOptions(ctx, [original]))
        value = Math.max(value, keepOption(ctx, original, card));
    return value;
}

export function handOrder(ctx, cards = ctx.player.hand) {
    return cards.map((card, index) => ({index, value: keepValue(ctx, card)}))
        .sort((a, b) => a.value - b.value);
}

function payments(ctx, node, index, role) {
    const {hand, city, gold} = node;
    const card = hand[index];
    const price = ctx.api.getBuildCost(city, card);
    const options = price <= gold ? [{payment: price, discard: []}] : [];
    for (const [source, outgoing] of city.entries()) {
        if (card.type === "necropolis" && cheapReplacement(outgoing))
            options.push({payment: 0, discard: [], source, event: "build-necropolis"});
        if (outgoing.type === "framework" && price > 0 && card.type !== "framework")
            options.push({payment: 0, discard: [], source, event: "framework-action"});
    }
    const deficit = price - gold;
    const buyer = role === "5_3" && !node.sold && deficit > 0 &&
        (ctx.room.phase === 1 || ctx.player.action === "cardinal-action") &&
        ctx.rivals.find(p => p.gold >= deficit);
    if (card.type === "den_of_thieves" || buyer) {
        // Even with enough gold, the Treasury may make a card cheaper than a coin.
        const order = handOrder(ctx, hand).map(item => item.index)
            .filter(i => i !== index && hand[i].type !== "secret_vault");
        if (card.type === "den_of_thieves") {
            const weak = weakCards(ctx, hand, city, role);
            order.sort((a, b) => Number(weak.has(b)) - Number(weak.has(a)));
            for (let n = Math.max(1, deficit); n <= Math.min(price, order.length); n++) {
                const discard = order.slice(0, n);
                options.push({payment: price - n, discard, weakCount: discard.filter(i => weak.has(i)).length});
            }
        } else if (order.length >= deficit) {
            options.push({payment: gold, discard: order.slice(0, deficit), buyer: buyer.slot});
        }
    }
    return options;
}

// At the front of the race, a free target can undo a whole build. The
// Chest instead pays three coins if destroyed, often deterring the attack.
function freeTargetRisk(ctx, role, city, size) {
    const {room, api, rivals, player, me} = ctx;
    if (role >= "8_1" || role === "5_1" || player.character.includes("8_1") ||
        room.assassined === "8_1" || !possibleRoles(ctx).includes("8_1") ||
        api.getRankEightProtection(room, me.slot) || api.getGreatWallCount(city) ||
        api.getKeepProtection(city, city.length - 1)) return 0;
    const left = room.citySize - size;
    if (size < Math.ceil(room.citySize / 2) || rivals.some(p => p.left < left)) return 0;
    return ctx.incomeWeight;
}

// The actual score delta already includes the lost Framework. What remains
// is the opportunity to trade it later for a five with useful income.
function frameworkAdjustment(ctx, node, sacrifice, card, opening, remaining, coins, role) {
    const {api, room, weights, incomeWeight} = ctx;
    const premium = node.framePremium?.get(sacrifice) ?? 0;
    const available = room.districtDeckCount + room.districtDiscardCount;
    const canWait = available > 0 && !room.nextRoundBuildingBan;
    const early = room.roundNumber <= 3 && weights.openingPriority > 0;
    const roomToImprove = early || card.type === "mirror_hall" ? 2 : Math.min(2, 6 - card.cost);
    const hold = priorityUpgrade(ctx, opening) || !canWait ? 0 :
        incomeWeight * (roomToImprove / 2) * (2 + 0.75 * weights.cityIncome);
    // A Framework placed earlier in this plan already earned its opening
    // premium for the future exchange. Do not keep that premium twice.
    let value = -Math.max(hold, premium);
    if (opening != null) return value;
    const usable = card.actionsUsed?.[card.type] !== room.turnId;
    if (card.type === "laboratory") {
        const expendable = remaining.some(c => c.type !== "secret_vault" &&
            (c.cost <= 2 || !canAdd(ctx, c, role, node.city)));
        const canDraw = available && (room.phase === 1 || !room.tookResource);
        if ((!remaining.length && !canDraw) || !usable) value -= incomeWeight * weights.futureIncome;
        else if (expendable && !api.countDistricts(node.city, "map_room")) value += 1;
    }
    if (card.type === "forgery" && usable && coins >= 2 && available && !api.countDistricts(node.city, "imperial_treasury")) {
        const drawn = Math.min(3, available);
        value += Math.max(0, drawn * deckEstimate(ctx, {role, count: drawn, budget: coins - 2}).value - 2) * incomeWeight;
    }
    if (card.type === "factory") {
        const discounts = remaining.filter(c => api.getDistrictType(c) === 9 && c.type !== "secret_vault" &&
            canAdd(ctx, c, role, node.city) && api.getBuildCost(node.city, c) > 0).length;
        value += Math.min(discounts, Math.max(0, ctx.closest - 1)) * incomeWeight;
    }
    return value;
}

function buildSteps(ctx, root, node, role, frameworkIndex) {
    const {api, player, room, setup} = ctx;
    const {city, hand, gold, limit} = node;
    const rules = characterRules(role);
    const steps = [];
    for (const {index, card, copy} of districtOptions(ctx, hand)) {
        if (frameworkIndex != null && index !== frameworkIndex) continue;
        const extra = hand[index].wizard || card.type === "stable" || api.hasUnlimitedColorBuild(role, card);
        if ((!limit && !extra) || !canAdd(ctx, card, role, city) ||
            api.getCharacterBuildRestriction(role, card, player.shamanForbiddenKind)) continue;
        for (const {payment, discard, buyer, source, event, weakCount} of payments(ctx, node, index, role)) {
            if (frameworkIndex != null && event !== "framework-action") continue;
            const nextCity = [...city, card];
            const sacrifice = source == null ? null : nextCity.splice(source, 1)[0];
            const canCollect = node.canCollect && payment <= gold - node.budgetedIncome;
            const incomeGain = canCollect ? income(ctx, role, nextCity) - income(ctx, role, city) : 0;
            const chest = sacrifice?.type === "old_chest" ? (room.banditShareSlot === ctx.slot ? 2 : 3) : 0;
            const remaining = hand.filter((_, i) => i !== index && !discard.includes(i));
            // When the remaining budget is exactly the unclaimed resource,
            // spend down first. The coins are then available for later builds.
            const taxable = setup.characters.includes("9_3") && role !== "9_3" && gold + chest > payment;
            const spendFirst = taxable && !chest && gold - payment === node.deferredCoins;
            const tax = taxable && !spendFirst ? 1 : 0;
            const coins = gold + chest - payment - tax;
            const refund = node.refund + (rules.refund ? payment : 0);
            const score = projectedScore(ctx, nextCity, remaining, coins + refund);
            const ends = score.citySize >= room.citySize;
            const closing = ctx.final || ends;
            const wins = closing && leadsOnBoard(ctx, score, coins + refund);
            // Relief is tested before the refund. With cash left over and
            // the payment coming back, this opening engine has no immediate
            // payout and is unlikely to help fund the next build either.
            const idleRelief = card.type === "poor_house" && coins > 0 && refund > 0;
            const base = idleRelief ? undefined : openingValue(ctx, hand[index], card, {sacrifice, weakCount});
            let framePremium = node.framePremium;
            let value = score.total - root.score.total;
            if (!closing) {
                const pace = ctx.delay ? -0.6 : 0.4 + 0.35 * ctx.multiBuild.length - 0.2 * ctx.highIncome.length;
                const future = futureValue(ctx, nextCity, card, remaining, incomeGain > 0);
                const treasury = api.countDistricts(nextCity, "imperial_treasury");
                const treasuryBefore = api.countDistricts(city, "imperial_treasury");
                const goldCost = rules.refund ? 0 : 0.45;
                // Replace the generic estimate for a full-price build, keeping
                // discounts, lost districts and real changes in scoring bonuses.
                const ordinary = event === "build-necropolis" ? card.cost - 1 : card.cost * (1 - goldCost);
                const adjustment = openingAdjustment(ctx, base, ordinary + future);
                if (card.type === "framework" && adjustment)
                    framePremium = new Map(framePremium).set(card, adjustment);
                const permanent = lastingPoints(ctx, score) - lastingPoints(ctx, node.score) - temporaryBonus(score, card, nextCity);
                value = node.value + permanent
                    + future + adjustment - goldCost * payment - 0.5 * discard.length;
                if (event === "framework-action")
                    value += frameworkAdjustment(ctx, node, sacrifice, card, base, remaining, coins, role);
                value += incomeGain * ctx.incomeWeight;
                // Spending and reliability preferences only affect utility.
                // The rules score, tax and coins available remain unchanged.
                value += ctx.weights.resourceDrive * (0.28 * payment + 0.5 * incomeGain);
                value += ctx.weights.economy * ((score.citySize > node.score.citySize ? 0.85 : 0)
                    - (rules.refund ? 0 : 0.16 * payment));
                value += developmentValue(ctx, node, {city: nextCity, hand: remaining, gold: coins + refund, score}, card, sacrifice);
                if (ctx.weights.immediatePoints) value += ctx.weights.immediatePoints * permanent;
                if (card.cost === 1 && !card.decoration && score.citySize > node.score.citySize) {
                    const risk = freeTargetRisk(ctx, role, nextCity, score.citySize);
                    // Risk the printed point, offset by the Chest's three coins.
                    // Keep an otherwise useful build ahead of simply passing.
                    const loss = risk * (card.type === "old_chest" ? 1 - 3 * 0.45 : 1);
                    value -= Math.min(loss, Math.max(0, value - node.value) * 0.75);
                }
                // The score delta already debits coins in the Treasury. Before
                // the last round price spending just once, like any other city.
                const spent = Math.max(0, gold + node.refund - coins - refund);
                value += spent * treasuryBefore * (1 - ctx.incomeWeight);
                if (treasuryBefore && setup.characters.includes("2_1"))
                    value += Math.min(spent, payment) * 0.2 * ctx.incomeWeight;
                if (chest && !treasury) value += chest * 0.45;
                value += nextMagicianRisk(ctx, hand.length) - nextMagicianRisk(ctx, remaining.length);
                // The tax consumes a coin without improving the district, and funds the Collector.
                if (tax) value -= ctx.weights.taxCost;
                // Poverty relief is checked after tax, before any Alchemist refund.
                if (!coins) value += api.countDistricts(nextCity, "poor_house");
                if (!gold) value -= api.countDistricts(city, "poor_house");
                if (score.citySize > node.score.citySize) {
                    if (score.citySize > node.score.citySize + 1 && !ctx.delay) value += 1;
                    if (card.cost <= 2 && (ctx.delay || root.limit > 1 || extra)) value += pace;
                    if (score.citySize === room.citySize - 1) value += ctx.delay ? -1 : 1.5;
                }
            }
            // Once the end is certain, compare against passing on the same score scale.
            // Do not voluntarily end behind, but keep searching for a winning second build.
            let priority = value;
            if (ctx.final && !value && score.nominal > root.score.nominal) priority = 0.01;
            if (!ctx.final && ends) priority = wins ? value + 10 : -Infinity;
            const step = event === "build-necropolis" ? {event, args: [source, index]}
                : event === "framework-action" ? {event, args: [index, source, room.stateRevision, ...copy]}
                : buyer != null ? {event: "cardinal-sell", args: [buyer, index, discard, ...copy]}
                : copy.length ? {event: "build-mirror", args: [index, ...copy]}
                : discard.length ? {event: "build-den-of-thieves", args: [discard, index]}
                : {event: "build", args: [index]};
            steps.push({city: nextCity, hand: remaining, gold: coins, refund, score, taxes: node.taxes + tax,
                canCollect, budgetedIncome: canCollect ? node.budgetedIncome : 0, extraIncome: node.extraIncome + incomeGain,
                spentCard: hand[index], closing, sacrifice, opening: base, framePremium,
                deferredCoins: spendFirst || coins < node.deferredCoins ? 0 : node.deferredCoins,
                buildBeforeGold: node.buildBeforeGold || spendFirst, sold: node.sold || buyer != null,
                limit: limit - (extra ? 0 : 1),
                value, first: node.first || step, builds: [...node.builds, card.type], priority, wins});
        }
    }
    // Keep a flexible card when another profitable build can grow the city.
    // A valuable six-cost copy or an actual finish is worth using immediately.
    for (const step of steps) {
        if (step.closing || step.opening != null) continue;
        const mirror = step.spentCard.type === "mirror_hall";
        const paidNecropolis = step.spentCard.type === "necropolis" && !step.sacrifice;
        if (!mirror && !paidNecropolis) continue;
        if (!steps.some(other => other.hand.includes(step.spentCard) && other.score.citySize > node.score.citySize &&
            other.priority > node.value && other.gold > step.gold)) continue;
        const option = (mirror ? 2 : 0.6) * ctx.incomeWeight;
        step.value -= option;
        step.priority -= option;
    }
    return steps;
}

// Reserve the difference only if spending now would delay a known upgrade
// by a full round. It remains playable in two turns without a multi-builder.
function frameworkReserve(ctx, root) {
    if (ctx.final || ctx.closest <= 2 || !ctx.multiBuild.length || ctx.room.nextRoundBuildingBan ||
        ctx.api.countDistricts(root.city, "imperial_treasury")) return 0;
    const frame = root.hand.find(c => c.type === "framework");
    if (!frame || !canAdd(ctx, frame, null, root.city)) return 0;
    const cost = ctx.api.getBuildCost(root.city, frame);
    const reserve = cost - 2 - ctx.api.countDistricts(root.city, "gold_mine");
    if (root.gold >= cost || root.gold < reserve || reserve <= 0) return 0;
    const upgrade = root.hand.some(c => ["gold_mine", "laboratory", "library"].includes(c.type) &&
        canAdd(ctx, c, null, root.city) && ctx.api.getBuildCost(root.city, c) > cost);
    return upgrade ? reserve : 0;
}

// A crown lets us choose early next round. Price a concrete upgrade only
// when saving this turn puts it within the ordinary resource budget.
export function crownInvestment(ctx, role, gold) {
    if (role !== "4_1" || ctx.final || ctx.closest <= 2 || ctx.room.nextRoundBuildingBan ||
        ctx.rivals.some(p => p.canFinish)) return;
    const {me, api} = ctx;
    const next = 2 + api.countDistricts(me.city, "gold_mine");
    for (const card of ctx.player.hand) {
        if (!["factory", "gold_mine", "laboratory", "library", "forgery"].includes(card.type) ||
            !canAdd(ctx, card, role)) continue;
        const price = api.getBuildCost(me.city, card);
        if (gold < price && gold + next >= price)
            return {type: card.type, reserve: price - next, value: ctx.incomeWeight * price * 0.35};
    }
}

// Project only a balance. Expected transfers never modify the legal budget.
export function turnForecast(ctx, role, node, budget, extraCards = 0) {
    if (!ctx.forecast) return;
    const {api, me} = ctx;
    const city = node?.city ?? me.city;
    const cards = (node?.hand ?? ctx.player.hand).length + extraCards;
    const pending = node?.canCollect ? Math.max(0, income(ctx, role, city) - node.budgetedIncome) : 0;
    let gold = (node?.gold ?? budget) + pending;
    if (role !== "1_2") {
        if (!gold) gold += api.countDistricts(city, "poor_house");
        if (api.getCityDistrictCount(city) <= (ctx.startCitySize ?? api.getCityDistrictCount(me.city)))
            gold += api.countDistricts(city, "artisans_court");
    }
    return ctx.forecast(role, {city, cards, gold: gold + (node?.refund ?? 0)});
}

// Bounded lookahead. Only the first command survives, then the actual board is evaluated again.
export function plan(ctx, gold = ctx.me.gold, role = ctx.room.currentCharacter, limit = ctx.room.buildDistricts,
    deferredCoins = 0, {budgetedIncome = 0, incomeTaken = false, frameworkIndex} = {}) {
    if (limit < 0 || ctx.room.buildingBan) return null;
    const {city} = ctx.me;
    const {hand} = ctx.player;
    const root = {city, hand, gold, limit, deferredCoins, refund: 0, taxes: 0, value: 0, builds: [],
        canCollect: !incomeTaken && (ctx.room.phase === 1 || !!ctx.room.incomeAction), budgetedIncome, extraIncome: 0,
        score: projectedScore(ctx, city, hand, gold)};
    const reserve = Math.max(frameworkReserve(ctx, root), crownInvestment(ctx, role, gold)?.reserve ?? 0);
    const pass = turnForecast(ctx, role, root, gold);
    let frontier = [root], best = null;
    for (let depth = 0; depth < 3 && frontier.length; depth++) {
        const next = frontier.flatMap(node => buildSteps(ctx, root, node, role, depth === 0 ? frameworkIndex : undefined));
        // Compare each whole line with passing once. Do not accumulate
        // the same expected theft or crown on every construction step.
        if (pass) for (const node of next) {
            node.forecast = turnForecast(ctx, role, node, gold);
            node.transferDelta = node.forecast.value - pass.value;
            node.priority += node.transferDelta;
        }
        next.sort((a, b) => b.priority - a.priority || a.taxes - b.taxes || b.score.nominal - a.score.nominal || b.gold - a.gold);
        const candidate = next.find(node => !reserve || node.gold + node.refund >= reserve || node.wins ||
            node.score.total - root.score.total > 2 || node.score.citySize >= ctx.room.citySize - 1);
        if (candidate && candidate.priority > (best?.priority ?? 0)) best = candidate;
        frontier = next.slice(0, 3).filter(node => node.limit || node.hand.some(card =>
            card.wizard || card.type === "stable" || card.type === "mirror_hall" || ctx.api.hasUnlimitedColorBuild(role, card)));
    }
    return best;
}

import {canAdd, context, deckEstimate, colorProfile, competitiveColors, lastingPoints, nominalPreference, spareGoldValue} from "./position.mjs";
import {compareStanding, endRoundResult, endRoundStanding, withBanditGain} from "./standings.mjs";
import {characterRules, retained, grossIncome, income, nextBlackmailRisk, nextMagicianRisk, rivalCanAct} from "./characters.mjs";
import {cheapReplacement, openingAdjustment, openingValue, priorityUpgrade, weakCards} from "./opening.mjs";
import {developmentValue, wellTargets} from "./development.mjs";
import {fountainSavings, theaterValue} from "./production.mjs";
import {pendingWarrant, priceWarrant, warrantRisk} from "./warrants.mjs";

import {districtOptions} from "./finish-odds.mjs";
export {districtOptions} from "./finish-odds.mjs";

const goldCost = 0.45;
const economyCost = 0.16;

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

// A final exhibit uses a real leftover card, once per unused Museum
// With a Map Room the exhibit would just move the same point
export function exhibitPoints(ctx, city, hand) {
    if (!ctx.final || !hand.length || !city.some(c => c.type === "museum") ||
        ctx.api.countDistricts(city, "map_room")) return 0;
    const places = city.filter(c => c.type === "museum" && c.actionsUsed?.museum !== ctx.room.turnId).length;
    return Math.min(places, hand.filter(c => c.type !== "secret_vault").length);
}

export function leadsOnBoard(ctx, score, gold) {
    return ctx.rivals.every(p => {
        // A rival with a choice of cards may still play an expensive district.
        // Require a margin for uncertainty; once the round is final we cannot delay it.
        if (!ctx.final && p.slot === ctx.threatSlot && p.cards >= 2 &&
            p.points + Math.min(6, p.gold) > score.total && p.projected >= score.total + 2)
            return false;
        return compareStanding({...score, gold}, endRoundStanding(ctx, p)) >= 0;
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
    const contested = competitiveColors(profile, previous, ctx.expectedColors).includes(color);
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
    if (card.type === "theater") value += theaterValue(ctx, city);
    if (card.type === "park" && rest.length <= 1) value += ctx.weights.futureIncome;
    if (ctx.weights.crown && color === 4) value += ctx.weights.crown * 0.12;
    return value * incomeWeight;
}

// Score the cards still in hand at the end of a line. Specials already
// built in this turn have contributed their actual Well points.
function wellOutlook(ctx, city, hand, gold) {
    return 0.7 * ctx.incomeWeight * wellTargets(ctx, city, hand, gold);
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
    const urgency = affordable && (ctx.final || api.getCityDistrictCount(city) >= room.citySize) ? 5 : 0;
    const score = projectedScore(ctx, city, rest, Math.max(0, me.gold - price));
    const gain = score.total - me.points - (ctx.final || score.citySize >= room.citySize ? 0 :
        temporaryBonus(score, card, city) + (card.type === "imperial_treasury" ? Math.max(0, me.gold - price) * ctx.incomeWeight : 0));
    const earnsGold = affordable && room.incomeAction && income(ctx, room.currentCharacter, city) > income(ctx, room.currentCharacter);
    const future = futureValue(ctx, city, card, rest, earnsGold) + (earnsGold ? ctx.incomeWeight : 0) +
        (card.type === "well_of_wishes" ? wellOutlook(ctx, city, rest, Math.max(0, me.gold - price)) : 0);
    const base = openingValue(ctx, original, card, {sacrifice, weakCount});
    const adjustment = score.citySize >= room.citySize ? 0 :
        openingAdjustment(ctx, base == null ? null : base * 0.6, card.cost * 0.35 + future);
    const preference = ctx.weights.cityGrowth || ctx.weights.cityIncome || ctx.weights.specialSynergy ||
        ctx.weights.citySetup || ctx.weights.conditionalLinks
        ? developmentValue(ctx, {city: me.city, hand: player.hand, gold: me.gold,
            score: projectedScore(ctx, me.city, player.hand, me.gold)},
            {city, hand: rest, gold: Math.max(0, me.gold - price), score}, card) : 0;
    const fountain = card.type === "masons_guild" ? fountainValue(ctx, city, rest, Math.max(0, me.gold - price)) : 0;
    return 1 + Math.max(0, gain * 0.6 - price * 0.25) + future + adjustment + preference + fountain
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
    const {room, api, rivals, me} = ctx;
    if (role >= "8_1" || role === "5_1" || !rivalCanAct(ctx, "8_1") ||
        api.getRankEightProtection(room, me.slot) || api.getGreatWallCount(city) ||
        api.getKeepProtection(city, city.length - 1)) return 0;
    const left = room.citySize - size;
    if (size < Math.ceil(room.citySize / 2) || rivals.some(p => p.left < left)) return 0;
    return ctx.incomeWeight;
}

export function frameworkOptionValue(ctx) {
    return ctx.incomeWeight * (2 + 0.75 * ctx.weights.cityIncome);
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
    const hold = priorityUpgrade(ctx, opening) || !canWait ? 0 : (roomToImprove / 2) * frameworkOptionValue(ctx);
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

function fountainValue(ctx, city, hand, gold) {
    const {api, setup} = ctx;
    const saving = fountainSavings(ctx, city, hand);
    if (!saving) return 0;
    const budget = gold + api.getResourceGold(city, setup.rules);
    // A one-coin discount can save an entire turn of waiting
    const outs = ctx.room.nextRoundBuildingBan ? 0 : hand.filter(c => canAdd(ctx, c, null, city) &&
        api.getBuildCost(city, c) === budget + 1).length;
    const tempo = 1 - (1 - outs / hand.length) ** api.countDistricts(city, "masons_guild");
    return ctx.incomeWeight * ctx.weights.futureIncome * (saving + tempo);
}

function buildSteps(ctx, root, node, role, frameworkIndex, firstIndex = frameworkIndex) {
    const {api, player, room, setup} = ctx;
    const {city, hand, gold, limit} = node;
    const rules = characterRules(role);
    const steps = [];
    for (const {index, card, copy} of districtOptions(ctx, hand)) {
        if (firstIndex != null && index !== firstIndex) continue;
        const extra = hand[index].wizard || card.type === "stable" || api.hasUnlimitedColorBuild(role, card);
        if ((!limit && !extra) || !canAdd(ctx, card, role, city) ||
            api.getCharacterBuildRestriction(role, card, player.shamanForbiddenKind)) continue;
        for (const {payment, discard, buyer, source, event, weakCount} of payments(ctx, node, index, role)) {
            if (frameworkIndex != null && event !== "framework-action") continue;
            const nextCity = [...city, card.type === "winery" && !copy.length ? {...card, wineAge: 0} : card];
            const sacrifice = source == null ? null : nextCity.splice(source, 1)[0];
            const canCollect = node.canCollect && payment <= gold - node.budgetedIncome;
            const incomeGain = canCollect ? income(ctx, role, nextCity) - income(ctx, role, city) : 0;
            const payout = sacrifice?.type === "old_chest" ? 3 : 0;
            const chest = retained(ctx, payout);
            // Freeze color income only when a build needs the coins up front
            const gross = node.canCollect && room.banditShareSlot === ctx.me.slot
                ? grossIncome(ctx, role, canCollect ? nextCity : city) : 0;
            const shared = gross - retained(ctx, gross);
            const transferred = node.transferred + payout - chest + (canCollect ? 0 : shared);
            const remaining = hand.filter((_, i) => i !== index && !discard.includes(i));
            // When the remaining budget is exactly the unclaimed resource,
            // spend down first. The coins are then available for later builds.
            const taxable = setup.characters.includes("9_3") && role !== "9_3" && gold + chest > payment;
            const spendFirst = taxable && !chest && gold - payment === node.deferredCoins;
            const tax = taxable && !spendFirst ? 1 : 0;
            const coins = gold + chest - payment - tax;
            // The Alchemist receives one payment for the entire turn
            const paid = node.paid + (rules.refund ? payment : 0);
            const refund = retained(ctx, paid);
            const ends = api.getCityDistrictCount(nextCity) >= room.citySize;
            const closing = ctx.final || ends;
            const budgetedIncome = canCollect ? node.budgetedIncome : 0;
            const banditGold = transferred + (canCollect ? shared : 0) + paid - refund;
            const projection = closing && closingPosition(withBanditGain(ctx, banditGold), role, {
                city: nextCity, hand: remaining, gold: coins, refund, canCollect, budgetedIncome
            });
            const score = closing ? projection.score : projectedScore(ctx, nextCity, remaining, coins + refund);
            const wins = closing && projection.wins;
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
                const cost = rules.refund ? 0 : goldCost;
                // Replace the generic estimate for a full-price build, keeping
                // discounts, lost districts and real changes in scoring bonuses.
                const ordinary = event === "build-necropolis" ? card.cost - 1 : card.cost * (1 - cost);
                const adjustment = openingAdjustment(ctx, base, ordinary + future);
                if (card.type === "framework" && adjustment)
                    framePremium = new Map(framePremium).set(card, adjustment);
                const permanent = lastingPoints(ctx, score) - lastingPoints(ctx, node.score) - temporaryBonus(score, card, nextCity);
                value = node.value + permanent
                    + future + adjustment - cost * payment - 0.5 * discard.length;
                if (event === "framework-action")
                    value += frameworkAdjustment(ctx, node, sacrifice, card, base, remaining, coins, role);
                value += incomeGain * ctx.incomeWeight;
                // Spending and reliability preferences only affect utility.
                // The rules score, tax and coins available remain unchanged.
                value += ctx.weights.resourceDrive * (0.28 * payment + 0.5 * incomeGain);
                value += ctx.weights.economy * ((score.citySize > node.score.citySize ? 0.85 : 0)
                    - (rules.refund ? 0 : economyCost * payment));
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
                if (!coins) value += api.getPoorHouseIncome(nextCity);
                if (!gold) value -= api.getPoorHouseIncome(city);
                if (score.citySize > node.score.citySize) {
                    if (score.citySize > node.score.citySize + 1 && !ctx.delay) value += 1;
                    if (card.cost <= 2 && (ctx.delay || root.limit > 1 || extra)) value += pace;
                    if (score.citySize === room.citySize - 1) value += ctx.delay ? -1 : 1.5;
                }
                // Once per plan, including when the first district occupies no city space.
                if (!city.length) value += ctx.weights.firstDistrict;
            }
            // Once the end is certain, compare against passing on the same score scale.
            // Do not voluntarily end behind, but keep searching for a winning second build.
            let priority = value;
            // One roll per Fountain at the end of the whole sequence
            if (!closing && (nextCity.some(c => c.type === "masons_guild") || root.city.some(c => c.type === "masons_guild")))
                priority += fountainValue(ctx, nextCity, remaining, coins + refund) -
                    fountainValue(ctx, root.city, root.hand, root.gold);
            if (!closing && (card.type === "well_of_wishes" || node.builds.includes("well_of_wishes"))) {
                const added = api.countDistricts(nextCity, "well_of_wishes") - api.countDistricts(root.city, "well_of_wishes");
                if (added > 0) priority += added * wellOutlook(ctx, nextCity, remaining, coins + refund);
            }
            if (ctx.final) {
                priority = projection.standing.total - root.standing.total;
                if (!priority && compareStanding(projection.standing, root.standing) > 0) priority = nominalPreference;
            }
            if (!ctx.final && ends) priority = wins ? value + 10 : -Infinity;
            const step = event === "build-necropolis" ? {event, args: [source, index]}
                : event === "framework-action" ? {event, args: [index, source, room.stateRevision, ...copy]}
                : buyer != null ? {event: "cardinal-sell", args: [buyer, index, discard, ...copy]}
                : copy.length ? {event: "build-mirror", args: [index, ...copy]}
                : discard.length ? {event: "build-den-of-thieves", args: [discard, index]}
                : {event: "build", args: [index]};
            const warrant = node.warrant ?? (root.threat && !sacrifice
                ? warrantRisk(ctx, root.threat, node, card, priority, payment, discard) : undefined);
            const built = {city: nextCity, hand: remaining, gold: coins, paid, refund, transferred, score, warrant, taxes: node.taxes + tax,
                canCollect, budgetedIncome, extraIncome: node.extraIncome + incomeGain,
                spentCard: hand[index], closing, relief: projection?.relief ?? 0, sacrifice, opening: base, framePremium,
                standing: projection?.standing, result: projection?.result,
                deferredCoins: spendFirst || coins < node.deferredCoins ? 0 : node.deferredCoins,
                buildBeforeGold: node.buildBeforeGold || spendFirst, sold: node.sold || buyer != null,
                limit: limit - (extra ? 0 : 1),
                value, first: node.first || step, builds: [...node.builds, card.type], priority, wins};
            if (warrant?.chance && !node.warrant && remaining.length && canBuildAgain(ctx, built, role))
                warrant.recovery = afterConfiscation(ctx, role, root.threat.holder, node, built, buyer);
            steps.push(built);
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

// A newly built Laboratory can pay for the next building. Keep the
// first command unchanged and re-evaluate the discard on the real board.
function laboratorySteps(ctx, root, node, role) {
    if (node.builds.at(-1) !== "laboratory" || node.hand.length < 2 || node.closing) return [];
    const gain = retained(ctx, 2);
    const steps = [];
    for (const [index, card] of node.hand.entries()) {
        if (card.type === "secret_vault" || card.wizard) continue;
        const hand = node.hand.toSpliced(index, 1);
        const funded = {...node, hand, gold: node.gold + gain, transferred: node.transferred + 2 - gain, value: node.value - 0.5};
        for (const step of buildSteps(ctx, root, funded, role)) {
            if (step.gold >= gain) continue;
            steps.push({...step, laboratoryDiscard: card.type});
        }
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
    const reserve = cost - ctx.api.getResourceGold(root.city, ctx.setup.rules);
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
    const next = api.getResourceGold(me.city, ctx.setup.rules);
    for (const card of ctx.player.hand) {
        if (!["factory", "gold_mine", "laboratory", "library", "forgery"].includes(card.type) ||
            !canAdd(ctx, card, role)) continue;
        const price = api.getBuildCost(me.city, card);
        if (gold < price && gold + next >= price)
            return {type: card.type, reserve: price - next, value: ctx.incomeWeight * price * 0.35};
    }
}

// Both conditions are checked before either payment and before any refund.
export function endTurnIncome(ctx, city, gold) {
    const {api, me} = ctx;
    const start = ctx.startCitySize ?? api.getCityDistrictCount(me.city);
    const relief = gold === 0 ? api.getPoorHouseIncome(city) : 0;
    const court = api.getCityDistrictCount(city) <= start ? api.countDistricts(city, "artisans_court") : 0;
    return {relief, court};
}

export function afterRelief(api, card) {
    const remaining = api.getPoorHouseGold(card);
    return remaining ? {...card, poorHouseGold: remaining - 1} : card;
}

// Keep the real city untouched when looking ahead to a second character
function endPosition(ctx, role, node, budget) {
    const city = node?.city ?? ctx.me.city;
    const pending = pendingIncome(ctx, role, city, node?.canCollect, node?.budgetedIncome);
    const gold = (node?.gold ?? budget) + pending;
    const {relief, court} = role === "1_2" ? {relief: 0, court: 0} : endTurnIncome(ctx, city, gold);
    return {
        gold: gold + relief + court + (node?.refund ?? 0), relief,
        city: relief ? city.map(card => afterRelief(ctx.api, card)) : city
    };
}

// The same end-of-turn payments apply to passing, building and a
// replacement after confiscation. Keep predicted points out of the
// uncollected income and the cash available for the next construction
function closingPosition(ctx, role, node) {
    const {city, hand, canCollect} = node;
    const {gold, relief} = endPosition(ctx, role, node);
    const score = projectedScore(ctx, ctx.api.endRoundCity(city), hand, gold);
    const income = role === "6_4" && canCollect ? ctx.api.getColorIncome(city, 6) : 0;
    const total = score.total + income + exhibitPoints(ctx, city, hand);
    const standing = {total, nominal: score.nominal, gold};
    const result = endRoundResult(ctx, standing);
    const wins = ctx.final ? result > 0 : leadsOnBoard(ctx, standing, gold);
    return {score, standing, result, relief, wins};
}

function endGold(ctx, role, node, budget) {
    return endPosition(ctx, role, node, budget).gold;
}

// For equivalent builds, a saving exposed to blackmail has less value
// if the next ordinary resource already covers the remaining hand.
function compareReserves(ctx, role, steps) {
    const {api, weights} = ctx;
    const options = steps.filter(s => !s.closing && !s.limit && s.first.event === "build" && !s.refund);
    if (options.length < 2) return;
    for (const step of options) {
        const cheaper = options.filter(other => other.gold > step.gold && other.taxes === step.taxes &&
            other.score.total === step.score.total && other.score.nominal < step.score.nominal &&
            other.score.citySize === step.score.citySize && other.extraIncome === step.extraIncome &&
            api.getDistrictType(other.spentCard) === api.getDistrictType(step.spentCard));
        if (!cheaper.length) continue;
        step.priority += nominalPreference * (step.score.nominal - Math.min(...cheaper.map(s => s.score.nominal)));
        if (step.blackmailSaved == null) continue;
        const exposed = cheaper.filter(other => other.blackmailSaved < step.blackmailSaved);
        if (!exposed.length || ctx.room.nextRoundBuildingBan || api.countDistricts(step.city, "imperial_treasury") ||
            api.countDistricts(step.city, "forgery") || api.countDistricts(step.city, "architects_workshop")) continue;
        const budget = endGold(ctx, role, step) + api.getResourceGold(step.city, ctx.setup.rules);
        if (step.hand.some(c => canAdd(ctx, c, null, step.city) && api.getBuildCost(step.city, c) > budget)) continue;
        const saved = Math.max(...exposed.map(s => s.gold)) - step.gold;
        step.priority += saved * (goldCost + weights.economy * economyCost - spareGoldValue * ctx.incomeWeight);
    }
}

export function turnForecast(ctx, role, node, budget, extraCards = 0) {
    if (!ctx.forecast) return;
    const cards = (node?.hand ?? ctx.player.hand).length + extraCards;
    return ctx.forecast(role, {...endPosition(ctx, role, node, budget), cards});
}

// A free replacement can score more now but leave the final city
// one short. Price the other character with the refunded purse and
// the remaining cards, including when comparing coins against a draw
function alchemistFinish(ctx, role, root, best, options) {
    const {room, me, player, api} = ctx;
    if (!ctx.final || ctx.players !== 2 || role !== "6_2" || room.phase !== 2 || room.currentCharacter !== role ||
        root.limit !== 1 || root.threat || !best || best.wins || !player.character.includes(role) ||
        room.witched === role || room.characterInGame.length !== 8) return best;
    const next = player.character.find(id => id > role);
    if (!["7_4", "8_1"].includes(next) || [room.witched, room.assassined, room.robbed].includes(next) ||
        room.blackmailed?.includes(next) || room.magistrated?.includes(next) ||
        room.banditShareSlot === ctx.slot || Object.values(room.banditMarks ?? {}).includes(next)) return best;
    let result = best;
    for (const first of options) {
        if (!first.hand.length || first.limit || first.priority <= 0) continue;
        const {hand, score} = first;
        const {city, gold: balance} = endPosition(ctx, role, first);
        const gold = balance + api.getResourceGold(city, ctx.setup.rules);
        const future = {...ctx, forecast: undefined, startCitySize: score.citySize,
            room: {...room, currentCharacter: next, turnId: room.turnId + 1, tookResource: true,
                incomeAction: next === "8_1", buildDistricts: 1},
            player: {...player, hand, action: null},
            me: {...me, city, gold, cards: hand.length, points: score.total,
                left: room.citySize - score.citySize, ready: score.citySize === room.citySize - 1}};
        const second = plan(future);
        if (!second) continue;
        const priority = first.priority + second.score.total - score.total;
        if (priority > result.priority) result = {...first, priority, followUp: {
            role: next, builds: second.builds, score: second.score.total}};
    }
    return result;
}

// Compare the same two districts in both orders. The second payment must
// be affordable before the Alchemist refunds it, even with no lucky draw
function alchemistOrder(ctx, role, root, best, options) {
    const {room, me, player, api} = ctx;
    const next = "6_2";
    if (role?.[0] !== "5" || !player.character.includes(next) || root.limit !== 1 ||
        !best || best.closing || best.first.event !== "build" || best.builds.length !== 1 ||
        (room.phase === 1 ? player.action !== "choose" : !player.character.includes(role)) ||
        [room.assassined, room.witched, room.robbed].includes(next) || room.witched === role ||
        room.blackmailed?.includes(next) || room.magistrated?.some(id => id === next || id === role) ||
        room.banditShareSlot === ctx.slot || Object.values(room.banditMarks ?? {}).includes(next)) return best;

    function follow(first) {
        const {hand} = first;
        const alms = role === "5_2" && (room.phase === 1 || player.action === "abbat-action") &&
            ctx.rivals.some(p => p.gold > first.gold);
        const {city, gold: balance} = endPosition(ctx, role, alms ? {...first, gold: first.gold + 1} : first);
        const gold = balance + api.getResourceGold(city, ctx.setup.rules);
        const future = {...ctx, forecast: undefined, startCitySize: first.score.citySize,
            room: {...room, phase: 2, currentCharacter: next, turnId: room.turnId + 1,
                tookResource: true, incomeAction: false, buildDistricts: 1},
            player: {...player, hand, action: null},
            me: {...me, city, gold, cards: hand.length, points: first.score.total,
                left: room.citySize - first.score.citySize, ready: first.score.citySize === room.citySize - 1}};
        const second = plan(future);
        if (second?.first.event !== "build" || second.builds.length !== 1) return;
        const remaining = endGold(future, next, second);
        return {card: second.spentCard, gold: remaining, refund: second.refund,
            score: projectedScore(future, second.city, second.hand, remaining)};
    }

    const original = follow(best);
    if (!original) return best;
    const alternative = options.find(s => s.spentCard === original.card && s.first.event === "build" && !s.closing);
    if (!alternative) return best;
    const reversed = follow(alternative);
    if (!reversed || reversed.card !== best.spentCard || reversed.gold <= original.gold ||
        reversed.score.total < original.score.total || reversed.score.citySize < original.score.citySize ||
        reversed.score.nominal < original.score.nominal) return best;
    const saved = reversed.gold - original.gold;
    return {...alternative, priority: best.priority + saved * spareGoldValue * ctx.incomeWeight,
        followUp: {role: next, build: reversed.card.type, refund: reversed.refund, gold: reversed.gold, saved}};
}

function canBuildAgain(ctx, node, role) {
    return node.limit > 0 || node.hand.some(card => card.wizard || card.type === "stable" ||
        card.type === "mirror_hall" || ctx.api.hasUnlimitedColorBuild(role, card));
}

// A confiscation restores coins but consumes the card and the build.
// Search once per exposed card, independently of the line where we keep it
function afterConfiscation(ctx, role, holder, before, built, buyer) {
    const {api, room, slot} = ctx;
    const {warrant, hand, limit} = built;
    const {card, payment, result} = warrant;
    const price = buyer == null ? payment : api.getBuildCost(before.city, built.spentCard);
    const returned = room.banditShareSlot === slot ? Math.ceil(price / 2) : price;
    const gold = before.gold - payment + returned;
    const city = before.city;
    const recipient = [...holder.city, card];
    const ender = room.ender ?? (api.getCityDistrictCount(recipient) >= room.citySize ? holder.slot : null);
    const board = {...room, magistrated: [], buildDistricts: limit, ender,
        playerDistricts: {...room.playerDistricts, [holder.slot]: recipient, [slot]: city},
        playerGold: {...room.playerGold, [holder.slot]: result.gold, [slot]: gold},
        playerHand: {...room.playerHand, [slot]: hand.length},
        playerScore: {...room.playerScore, [holder.slot]: result.total}};
    const player = {...ctx.player, hand};
    const score = projectedScore({...ctx, room: board}, city, hand, gold + before.refund);
    board.playerScore[slot] = score.total;
    const next = context(api, {...ctx, player, room: board, forecast: undefined});
    // The recipient pays the tax. No Factory discount, Laboratory use or
    // additional Alchemist refund can come from the confiscated district
    const root = {...before, hand, gold, score, limit, sold: built.sold, threat: undefined,
        value: 0, first: undefined, builds: []};
    if (next.final) Object.assign(root, closingPosition(next, role, root));
    const best = searchBuilds(next, root, role, 2);
    const outcome = best ?? root;
    // A replacement costs us another build. The Magistrate grows for
    // free, which matters most when already level with us or ahead
    const tempo = card.cost * 0.5 + 1 + Number(holder.left <= ctx.me.left);
    return {builds: outcome.builds, city: outcome.city, score: outcome.score, standing: outcome.standing,
        gold: outcome.standing?.gold ?? (outcome.gold + outcome.refund + (best?.relief ?? 0)),
        priority: before.value + (best?.priority ?? 0) - warrant.penalty - tempo};
}

// Passing and building must value the same outstanding income. A resource
// comparison already included some or all of that income in its budget
function pendingIncome(ctx, role, city, canCollect, budgeted) {
    return canCollect ? Math.max(0, income(ctx, role, city) - budgeted) : 0;
}

function buildRoot(ctx, gold, role, limit, deferredCoins, budgetedIncome, incomeTaken) {
    const {city} = ctx.me;
    const {hand} = ctx.player;
    const {room} = ctx;
    const history = room.roleHistory?.[room.witchedstate === 1 && room.witched === role ? "1_2" : role];
    const paid = role === "6_2" && room.phase >= 2 && room.currentCharacter === role &&
        history?.round === room.roundNumber && history?.actorSlot === ctx.me.slot
        ? (history.builds ?? []).reduce((n, b) => n + (b.refund == null ? b.paid || 0 : 0), 0) : 0;
    const refund = retained(ctx, paid);
    const canCollect = !incomeTaken && (room.phase === 1 || !!room.incomeAction);
    const root = {city, hand, gold, limit, deferredCoins, paid, refund, transferred: 0, taxes: 0, value: 0, builds: [],
        threat: pendingWarrant(ctx, role), canCollect, budgetedIncome, extraIncome: 0};
    if (ctx.final) {
        const gross = canCollect && room.banditShareSlot === ctx.me.slot ? grossIncome(ctx, role) : 0;
        const forecast = withBanditGain(ctx, gross - retained(ctx, gross) + paid - refund);
        Object.assign(root, closingPosition(forecast, role, root));
    } else root.score = projectedScore(ctx, city, hand, gold + refund);
    return root;
}

// A build that would lose on its own can still win together with a
// capture. Let the caller compare those lines before dropping any card
export function firstBuilds(ctx, gold, role, limit) {
    if (limit < 0 || ctx.room.buildingBan || !ctx.player.hand.length) return [];
    const root = buildRoot(ctx, gold, role, limit, 0, 0, true);
    return buildSteps(ctx, root, root, role);
}

// Bounded lookahead. Only the first command survives, then the actual board is evaluated again.
export function plan(ctx, gold = ctx.me.gold, role = ctx.room.currentCharacter, limit = ctx.room.buildDistricts,
    deferredCoins = 0, {budgetedIncome = 0, incomeTaken = false, frameworkIndex, firstIndex, includePass = false} = {}) {
    const blocked = limit < 0 || ctx.room.buildingBan;
    if (blocked && !includePass) return null;
    const root = buildRoot(ctx, gold, role, limit, deferredCoins, budgetedIncome, incomeTaken);
    const build = blocked ? null : searchBuilds(ctx, root, role, 3, frameworkIndex, firstIndex);
    return build ?? (includePass ? root : null);
}

// Compare alternatives the same way within one depth and across depths
function comparePlans(a, b) {
    return (b.resultGain ?? 0) - (a.resultGain ?? 0) || b.priority - a.priority ||
        (a.standing && b.standing && compareStanding(b.standing, a.standing)) ||
        a.taxes - b.taxes || b.score.nominal - a.score.nominal || b.gold - a.gold;
}

function searchBuilds(ctx, root, role, depthLimit, frameworkIndex, firstIndex) {
    const {gold} = root;
    const reserve = Math.max(frameworkReserve(ctx, root), crownInvestment(ctx, role, gold)?.reserve ?? 0);
    const pass = turnForecast(ctx, role, root, gold);
    // Before the ordinary resource, resourcePlan already compares the two
    // balances. Afterwards compare actual construction lines against passing.
    const atRisk = ctx.room.phase === 2 && ctx.room.tookResource && ctx.setup.characters.includes("2_2")
        ? nextBlackmailRisk(ctx, endGold(ctx, role, root, gold)) : null;
    let frontier = [root], best = null, options;
    for (let depth = 0; depth < depthLimit && frontier.length; depth++) {
        const next = frontier.flatMap(node => buildSteps(ctx, root, node, role,
            depth === 0 ? frameworkIndex : undefined, depth === 0 ? firstIndex : undefined));
        if (depth) for (const node of frontier) {
            next.push(...laboratorySteps(ctx, root, node, role));
            const card = node.city.at(-1);
            if (card?.type !== "catacombs" || !ctx.api.getCatacombsGold(card) ||
                card.actionsUsed?.catacombs === ctx.room.turnId) continue;
            // The new district can pay towards the next build only after
            // the original payment, tax and any confiscation have resolved
            const paid = {...card, catacombsGold: ctx.api.getCatacombsGold(card) - 1,
                actionsUsed: {...card.actionsUsed, catacombs: ctx.room.turnId}};
            const funded = {...node, city: node.city.with(-1, paid), gold: node.gold + 1};
            next.push(...buildSteps(ctx, root, funded, role).filter(step => step.gold === 0 && step.taxes === node.taxes));
        }
        // Compare each whole line with passing once. Do not accumulate
        // the same expected theft or crown on every construction step.
        if (pass) for (const node of next) {
            node.forecast = turnForecast(ctx, role, node, gold);
            node.transferDelta = node.forecast.value - pass.value;
            node.priority += node.transferDelta;
        }
        if (atRisk != null) for (const node of next) {
            if (node.closing) continue;
            node.blackmailSaved = atRisk - nextBlackmailRisk(ctx, endGold(ctx, role, node, gold));
            node.priority += node.blackmailSaved;
        }
        if (!depth && !ctx.final) compareReserves(ctx, role, next);
        if (ctx.final || root.threat) for (const node of next) priceWarrant(ctx, root, node, projectedScore);
        if (!depth) options = next;
        next.sort(comparePlans);
        const candidate = next.find(node => !reserve || node.gold + node.refund >= reserve || node.wins ||
            node.score.total - root.score.total > 2 || node.score.citySize >= ctx.room.citySize - 1);
        if (candidate && candidate.priority > 0 && (!best || comparePlans(candidate, best) < 0)) best = candidate;
        // In the last round the highest-scoring first buildings can
        // all spend the coins needed for a winning second or third one
        if (ctx.final && root.limit > 1) {
            frontier = next.filter(node => node.hand.length && canBuildAgain(ctx, node, role)).slice(0, 64);
        } else if (root.threat && (ctx.final || ctx.closest <= 1)) {
            // Keep alternatives for each first payment. A low-scoring
            // protected opener can be the only way to win in three builds
            const counts = new Map();
            frontier = next.filter(node => {
                if (!canBuildAgain(ctx, node, role)) return false;
                const used = counts.get(node.first) ?? 0;
                counts.set(node.first, used + 1);
                return used < 3;
            });
        } else {
            // Several payments for the same Den can crowd out a legal
            // opening build. The stolen Den can still use the other cards
            // as payment after spending the ordinary construction slot
            const stolenDen = !depth && role === "3_2" &&
                root.hand.some(c => c.type === "den_of_thieves" && c.wizard);
            frontier = next.filter((node, i) => (i < 3 || stolenDen && node.first.event === "build" &&
                node.hand.some(c => c.type === "den_of_thieves" && c.wizard)) && canBuildAgain(ctx, node, role));
        }
    }
    if (role === "6_2" && ctx.final) return alchemistFinish(ctx, role, root, best, options);
    return alchemistOrder(ctx, role, root, best, options);
}

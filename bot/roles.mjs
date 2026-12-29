import {witchRead} from "./duel-round.mjs";
import {closingPrize, contestedDraft, pickOdds, disruption, warrantYield, wizardDouble} from "./duel-read.mjs";
import {buildLimit, canAdd, cardValue, context, deckEstimate, setupLoss, usableCards} from "./position.mjs";
import {crownInvestment, districtOptions, plan, projectedScore} from "./plans.mjs";
import {characterProfile, characterRules, incomeKind, matchesPick, nextBlackmailRisk, possibleRoles, rivalCanAct, tableFactors, threatsToPlan, unused} from "./characters.mjs";
import {effectiveDraw, goldUtility, income, magicianExchange, resourcePlan, roleDraw} from "./economy.mjs";
import {diplomatOptions, openingExchange} from "./diplomat.mjs";
import {emperorChoice} from "./emperor.mjs";
import {createForecast} from "./forecast.mjs";
import {districtCard, drawSample, hitChance} from "./draw.mjs";
import {roundReplies} from "./replies.mjs";
import {wizardOpening} from "./prospects.mjs";
import {wizardFinish} from "./wizard.mjs";
import {siegeTargets} from "./warlord.mjs";
import {witchDraft, pairPressure, savedFinish} from "./duel.mjs";
import {placeWarrants} from "./warrants.mjs";
import {privateDraw, varyThreat} from "./bluff.mjs";
import {marshalFinish, captureSwing} from "./marshal.mjs";
import {strategistValue} from "./strategist.mjs";
import {spyTarget} from "./spy.mjs";
import {compareStanding, decorations} from "./standings.mjs";
import {availableCatacombs} from "./production.mjs";
import {moneylenderFinish} from "./philharmonic.mjs";

export function restoration(ctx) {
    const {api, setup, me, player, room} = ctx;
    const before = me.points + 3 * api.countDistricts(player.hand, "secret_vault");
    let best;
    for (const {index: handIndex, card, copy} of districtOptions(ctx, player.hand)) {
        me.city.forEach((out, index) => {
            if (api.getRestorationReason(me.city, index, player.hand[handIndex], setup.rules,
                room.buildingBan, player.shamanForbiddenKind, card)) return;
            const hand = player.hand.with(handIndex, out);
            if (out.exposition) hand.push(...out.exposition);
            const score = projectedScore(ctx, me.city.with(index, card), hand, me.gold);
            const gain = score.total - before;
            if (gain > (best?.gain ?? 0)) best = {gain, args: [index, handIndex, room.stateRevision, ...copy]};
        });
    }
    return best;
}

function warlordValue(ctx, build, resource) {
    const {api, me, rivals} = ctx;
    const military = city => api.getColorIncome(city, 8);
    const income = military(me.city);
    const extra = build?.extraIncome ?? 0;
    const budget = (build?.gold ?? me.gold + income + (resource === "coins" ? ctx.api.getResourceGold(me.city, ctx.setup.rules) : 0)) + extra;
    const exposed = (p, gold, urgent) => p.city.flatMap((card, index) => {
        if (!p.left || api.getKeepProtection(p.city, index)) return [];
        const cost = card.cost + Number(card.decoration || 0) - 1 + api.getGreatWallCount(p.city);
        return cost <= gold && (urgent || card.type !== "old_chest") ? [index] : [];
    });
    // Taking the only Warlord also keeps rivals from breaking our engine.
    const richest = Math.max(...rivals.map(p => p.gold + ctx.api.getResourceGold(p.city, ctx.setup.rules) + military(p.city)));
    const defense = exposed(me, richest, me.ready).length ? (me.ready ? 1.5 : ctx.delay ? 0.1 : 0.5) : 0;
    const attack = Math.max(0, ...rivals.map(p => {
        const targets = exposed(p, budget, p.canFinish);
        if (!targets.length) return 0;
        if (!p.ready) return p.canFinish ? 3 : 0.5;
        return 0.5 + Math.max(...targets.map(index =>
            setupLoss(ctx, p, api.getCityDistrictCount(p.city.filter((_, i) => i !== index)))));
    }));
    return defense + attack;
}

function windfall(ctx, build, amount) {
    // If Framework already lets us play the last card for free, extra
    // coins are mostly a reserve even when paying is also possible.
    return ctx.me.cards === 1 && build && ctx.api.countDistricts(ctx.me.city, "framework") &&
        !ctx.api.countDistricts(ctx.me.city, "imperial_treasury") ? amount * 0.15 * ctx.incomeWeight : amount;
}

function blackmailValue(richest) {
    return Math.min(3, richest * 0.4);
}

export function canBuildForAlms({me, api, player, rivals}, build) {
    if (build?.first.event !== "build" || build.builds.length !== 1) return false;
    const cost = api.getBuildCost(me.city, player.hand[build.first.args[0]]);
    const richest = Math.max(...rivals.map(p => p.gold));
    return cost <= me.gold && richest <= me.gold && me.gold - cost < richest;
}

function abilityValue(ctx, role, build, draw, drawCount, resource) {
    const {me, rivals, players, room, highIncome, multiBuild, delay} = ctx;
    const rich = highIncome.includes(role);
    const richest = Math.max(...rivals.map(p => p.gold));
    const longest = Math.max(...rivals.map(p => p.cards));
    const danger = rivals.some(p => p.canFinish);
    // A single hit is of limited help when several rivals are well ahead.
    const ahead = rivals.filter(p => p.strength > me.strength + 4).length;
    const disrupt = danger ? 3 : delay ? 1.8 / Math.max(1, ahead) : 0.5;
    switch (role) {
        case "1_1": return disrupt * (players === 2 ? 1.5 : 1);
        case "1_3": {
            if (room.buildingBan) return 0;
            // Only the genuine warrant can yield a free district. An
            // unfunded victim or a non-builder has nothing to confiscate
            const targets = ctx.scenario?.holders;
            if (!targets) return disrupt;
            const transfer = Math.max(0, ...Object.entries(targets).map(([id, owners]) =>
                rivals.reduce((sum, p) => sum + (owners[p.slot] ?? 0) * (ctx.outlook[p.slot][id]?.build ?? 0), 0)));
            return transfer * (1 + 1 / rivals.length);
        }
        case "1_4": return disrupt;
        case "2_1": return windfall(ctx, build, Math.min(4, richest * 0.55));
        case "2_2": {
            if (ctx.awaitingPossession && ctx.scenario?.capturedBribes != null)
                return ctx.scenario.capturedBribes * (1 + 1 / rivals.length);
            if (room.phase !== 1 || !ctx.player.choose?.includes(role)) return blackmailValue(richest);
            const draft = {offers: ctx.player.choose, before: ctx.pickOrder.slice(0, ctx.draftPosition),
                lastPickSlot: ctx.lastPickSlot};
            const [real, bluff] = targets({...ctx, player: {...ctx.player, action: "blackmailer-action"}}, draft, true);
            // The first victim may pay or lose their purse. Only a payment
            // earns anything from the second token.
            const receipts = ((real?.goldAtRisk ?? 0) + (real?.fee ?? 0) + (bluff?.fee ?? 0)) / 2;
            return receipts * (1 + 1 / rivals.length);
        }
        case "2_3": {
            const target = spyTarget(ctx);
            return target ? Math.max(Math.min(3, longest * 0.25), target.known) * draw +
                target.coins / rivals.length : 0;
        }
        case "2_4": return Math.min(2, richest * 0.5 + longest * 0.35) + Number(rivals.length >= 2);
        case "3_1": return magicianExchange(ctx, build?.hand)?.value ?? 0;
        case "3_2": return longest ? draw + (me.gold >= 4 ? 1 : 0) : 0;
        case "3_3": {
            // Every acquired card has to be replaced. With an empty
            // hand the Seer cannot keep any of them
            const trades = Math.min(me.cards, rivals.filter(p => p.cards).length);
            return Math.min(1, trades * 0.35) - (build?.builds.length > 1 ? 0 : ctx.incomeWeight);
        }
        // The crown grants access to a safer pick. It has no fixed gold price.
        case "4_1": case "4_3": return ctx.incomeWeight * (me.ready || delay ? 1.4 : 0.6);
        case "5_1": return rivalCanAct(ctx, room.characterInGame[7]) ? (me.ready ? 1.5 : 0.4) : 0;
        case "5_2": {
            // Alms can follow a payment, before collecting the blue income.
            // The coin cannot finance the very building that unlocks it.
            const after = build?.gold ?? me.gold;
            const early = resource === "coins" && canBuildForAlms(ctx, build);
            return Number(early || richest > Math.min(me.gold, after)) + (rich ? 0.6 : 0);
        }
        case "5_3": return build?.first.event === "cardinal-sell" ? 1 : 0;
        case "6_1": case "6_4": return 0; // Automatic gold is included with income.
        case "6_2": {
            const refund = !build && !room.buildingBan && !me.cards && resource === "card" ?
                expectedRefund(ctx, me) : build?.refund ?? 0;
            return refund * ctx.incomeWeight;
        }
        case "7_1": case "7_4": {
            const spare = usableCards(ctx, role).length - (build?.builds.length ?? 0);
            const cashPoor = me.gold < 2 && (build?.builds.length ?? 0) < 2;
            return drawCount * draw / (1 + (cashPoor ? Math.max(0, spare - 1) * 0.5 : 0));
        }
        case "7_2": return Math.max(4, drawCount * draw) * ctx.incomeWeight -
            (me.gold >= 5 ? nextBlackmailRisk(ctx, me.gold) : 0);
        case "7_3": return drawCount * draw;
        case "8_1": return warlordValue(ctx, build, resource);
        case "8_3": {
            const cash = me.gold + income(ctx, role) + (resource === "coins" ? ctx.api.getResourceGold(me.city, ctx.setup.rules) : 0);
            let gain = 0;
            for (const p of rivals) {
                if (!p.left || ctx.api.getRankEightProtection(room, p.slot)) continue;
                for (const [i, c] of p.city.entries()) {
                    const price = c.cost + Number(c.decoration || 0);
                    const cost = price + ctx.api.getGreatWallCount(p.city);
                    const city = build?.city ?? me.city;
                    if (price > 3 || cost > cash || ctx.api.getKeepProtection(p.city, i) ||
                        !ctx.api.canAddDistrict(city, c.type, ctx.setup.rules)) continue;
                    const spare = cost <= (build?.gold ?? cash);
                    gain = Math.max(gain, (spare ? 1 : 0.5) * (price + Number(p.ready) + Number(me.left <= 2)));
                }
            }
            return gain;
        }
        case "9_2": {
            const adjacent = ctx.scenario?.ninth[me.slot];
            if (adjacent) return 3 * adjacent.neighbor;
            const forecast = ctx.forecast?.(role, me);
            return forecast && ctx.setup.characters[3] === "4_2" ? 3 * forecast.emperor.neighborChance :
                rich ? 1.5 : 6 / players;
        }
        case "9_4": return (restoration(ctx)?.gain ?? 0) / (1 + 0.25 * multiBuild.length);
        default: return 0;
    }
}

// A second district also denies the same play to a rival. Discount
// that draft advantage when the visible opportunities are poor
function initiative(ctx, role, ability) {
    const {room, player, me, closest, setup} = ctx;
    if (ctx.players < 4 || room.phase !== 1 || player.action !== "choose") return 0;
    if (role === "1_3" && ability > 0) return 8 * Math.min(1, ability / 2.5);
    if (role === "8_3" && ability > 0 && me.left > 1 && closest <= 3)
        return 10 * Math.min(1, ability / 3);
    // The crown can bring a later chooser to the front of the next
    // draft. A scheduled discard can remove the prize before that pick
    const scheduled = setup.rules.predictableDiscard && room.characterInGame[room.roundNumber % room.characterInGame.length];
    if (["4_1", "4_3"].includes(role) && !ctx.firstPick && closest >= 3 && !room.nextRoundBuildingBan &&
        room.characterInGame.includes("1_3") && scheduled !== "1_3") return 6;
    return 0;
}

function strategyValue(ctx, role, resources, drawCount, ability, build, possessed) {
    const {weights, me, api} = ctx;
    let value = possessed ? 0 : initiative(ctx, role, ability);
    if (weights.resourceDrive) {
        const transfer = ["2_1", "3_1"].includes(role) ? ability : 0;
        const gross = resources + 1.2 * drawCount + transfer + (build?.extraIncome ?? 0);
        value += weights.resourceDrive * (gross + (build ? 0.6 : 0));
    }
    if (weights.economy) {
        const advances = build && build.score.citySize > ctx.room.citySize - me.left;
        const steady = role === "9_3" ? ctx.room.tax : resources;
        value += weights.economy * ((advances ? 1.4 : 0) + Math.min(steady, 3) * 0.35 +
            Math.min(drawCount, Math.max(0, me.left - me.cards)) * 0.35 - (build?.taxes ?? 0) * 0.25);
    }
    if (ctx.players >= 6 && !ctx.final && !ctx.room.characterInGame.includes("1_2")) {
        // Premium for first access, income and a second district in a
        // crowded draft. A possession never transfers the crown
        const crowd = Math.min(1, (ctx.players - 5) / 2) * ctx.incomeWeight;
        if (!possessed && ["4_1", "4_3"].includes(role)) value += crowd * 1.5;
        if (role === "4_2" && ability > 0) value += crowd * Math.min(1.5, ability);
        if (role === "8_3" && ability > 0) value += crowd * 1.5;
        if (["6_1", "6_4"].includes(role)) value += crowd * Math.min(resources, 1);
    }
    if (!possessed && weights.crown && ["4_1", "4_3"].includes(role)) {
        // Taking the crown brings a later seat all the way to first pick.
        value += weights.crown * (1 + ctx.draftPosition / ctx.players) *
            (api.countDistricts(me.city, "memorial") ? 1.25 : 1);
    }
    if (weights.cityIncome) {
        const earned = income(ctx, role) + (build?.extraIncome ?? 0);
        value += weights.cityIncome * 0.5 * goldUtility(ctx, earned, role, build);
    }
    if (weights.leaderPressure && !build?.wins) {
        const leader = ctx.rivals.find(p => p.slot === ctx.threatSlot);
        if (role === "1_1" || (role === "8_1" && ability > 0)) value += weights.leaderPressure;
        if (role === "2_1" && leader?.gold > 2) value += weights.leaderPressure * 0.6;
    }
    return value;
}

// Compare a normal turn and a possession on the same scale. The victim
// keeps the resource and any automatic crown, the Witch uses her own city.
function turnValue(ctx, role, tax, possessed = false) {
    const {api, me} = ctx;
    const draws = effectiveDraw(ctx);
    const profile = characterProfile(role);
    profile.income = incomeKind(ctx, role);
    const factors = tableFactors(ctx, profile);
    // Payers are already counted in the forecast. Don't scale their coins
    // again by the size of the table.
    if (role === "9_3") factors.size = 1;
    const drawCount = roleDraw(ctx, role);
    const color = profile.color ? api.getColorIncome(me.city, profile.color) : 0;
    const coins = income(ctx, role);
    const spy = role === "2_3" ? spyTarget(ctx) : null;
    const reserve = role === "1_2" ? 0 : availableCatacombs(api, me.city).length;
    const resources = reserve + coins + (profile.startGold ?? 0) + tax + (spy?.coins ?? 0);
    const budget = me.gold + resources;
    const flexible = profile.income === "mixed";
    const limit = buildLimit(role);
    const options = possessed ? {
        build: plan(ctx, budget, role, limit, 0, {budgetedIncome: coins}), resourceValue: 0
    } : resourcePlan(ctx, {role, limit, budget, extraCards: flexible ? 0 : drawCount});
    if (possessed && !options.build?.wins)
        options.build = moneylenderFinish(ctx, role, budget, limit) ?? options.build;
    const {build, resource, resourceValue, parkCards} = options;
    const cash = resource === "coins" ? api.getResourceGold(me.city, ctx.setup.rules) : 0;
    // The Wizard takes a card from a hand, and the Collector searches by
    // color. Neither is a uniform draw from the top of the district deck.
    const deck = (drawCount || role === "2_3") && role !== "7_4" ? deckEstimate(ctx, {
        role, limit, count: drawCount || 1, seen: role === "7_3" ? 7 : drawCount || 1,
        source: role === "7_3" ? "scholar" : "random", budget: budget + cash,
        finishOdds: cash && ["7_1", "7_3"].includes(role) ? options.finishOdds : undefined
    }) : null;
    const resourcePrice = deck ? (options.finish ? deck.base : deck.value) : cardValue(ctx, "transfer", role);
    const scarce = draws.length <= 1 && resourcePrice > 1;
    const draw = resourcePrice * (scarce && drawCount > 1 ? 1.15 : 1);
    const saving = !build && resource === "coins" &&
        crownInvestment(ctx, role, budget + api.getResourceGold(me.city, ctx.setup.rules));
    const goldValue = goldUtility(ctx, resources, role, resource === "coins" && !drawCount && !parkCards ? build : null);
    const utility = (role === "9_3" ? windfall(ctx, build, goldValue) : goldValue) +
        (profile.income === "cards" ? drawCount * draw : profile.income === "points" && !build?.spentPoints ? color : 0);
    const keepsCrown = possessed && ["4_1", "4_3"].includes(role);
    const crown = role === "4_2" ? emperorChoice(ctx, {budget: budget + cash, limit}) : undefined;
    let exchange, exchangeForecast;
    if (role === "8_2" && !build?.wins) {
        if (ctx.openingBuilders) exchangeForecast = openingExchange(ctx, build, cash);
        else if (ctx.rivals.some(p => p.city.length))
            exchange = diplomatOptions({...ctx, me: {...me, gold: me.gold + cash},
                room: {...ctx.room, phase: 2, currentCharacter: role, incomeAction: true, tookResource: true, buildDistricts: limit}});
    }
    const artist = role === "9_1" && ctx.closest <= 2
        ? decorationGain(ctx, build, budget + cash) : undefined;
    const ability = keepsCrown ? 0 : role === "8_4" ? strategistValue(ctx, budget + cash) :
        artist ?? crown?.score ?? exchange?.score ?? exchangeForecast?.score ??
        abilityValue(ctx, role, build, draw, drawCount, resource);
    // The table changes the value of access to the role, never the actual budget.
    const benefit = (utility + ability) * factors.size * factors.color;
    const upside = benefit + resourceValue + (build?.priority ?? 0) + (saving?.value ?? 0);
    const strategy = strategyValue(ctx, role, resources, drawCount, ability, build, possessed);
    return {...options, factors, profile, resources, utility, drawCount, ability, saving, upside, strategy, exchange, exchangeForecast, crown, deck};
}

// The same coins cannot finance a build and a pair of decorations
// Score the resulting city including Basilica parity and Treasury losses
function decorationGain(ctx, build, budget) {
    const gold = build?.gold ?? budget;
    const city = build?.city ?? ctx.me.city;
    if (!gold || !city.length) return 0;
    const hand = build?.hand ?? ctx.player.hand;
    const score = (cards, balance) => projectedScore(ctx, cards, hand, balance);
    return decorations(city, gold, 2, score).total - score(city, gold).total;
}

// One neutral observation keeps a single reveal from making a future pick certain
function witchPreference(ctx) {
    const history = ctx.witchHistory;
    return ctx.players === 2 && history ? history.picks / (history.chances + 1) : 0;
}

// The crown is awarded before possession. Its next pick is safe even
// when the Witch takes over the rest of this turn
function duelCrown(ctx, role, build) {
    const {room, player, duel} = ctx;
    if (ctx.players !== 2 || !["4_1", "4_3"].includes(role) || !room.characterInGame.includes("1_2") ||
        ctx.final || !ctx.incomeWeight) return;
    const ban = player.action === "discard";
    const keep = room.king === ctx.slot;
    // The first chooser can preserve the crown by banning the King.
    // The other seat must actually take him to change who picks first
    if (keep !== ban || !ban && build?.closing) return;
    const pool = room.characterInGame.length;
    const first = duel?.first;
    const noRepeat = ctx.setup.rules.preventRepeatedRandomDiscard;
    const available = !noRepeat ? 1 - 1 / pool
        : first?.length === pool - 1 && !first.includes("1_2") ? 1
        : first?.includes("1_2") ? 1 - 1 / (pool - 1) : 1 - 1 / pool;
    const preference = witchPreference(ctx);
    const value = 2 * available * (1 + preference) * ctx.incomeWeight;
    return {keep, available, preference, value};
}

// With an active Witch the district and its income can be lost
// together. Compare the exposed plan with keeping a flexible reserve
// for the next round. Do not prize a refund without a paid building
function reserveAfterSpell(ctx, role, build, exposure, exchange) {
    if (!ctx.scenario || ctx.room.buildingBan || !ctx.scenario.witch.taken || build?.closing) return 0;
    const {me, incomeWeight} = ctx;
    let reserve = 0;
    if (role === "7_2" && !me.ready)
        reserve = Math.min(3, Math.max(0, 5 - me.gold, 2 * (2 - me.cards)));
    if (role === "5_2" && (me.cards <= 1 || ctx.rivals.some(p => p.gold > me.gold))) reserve = 1;
    if (role === "6_2") reserve = Math.min(1, (build?.refund ?? 0) / 3);
    // An exchange forecasts a particular opportunity on the current
    // board. The district may already be gone by the time rank eight acts
    if (role === "8_2" && ctx.closest > 2 && exchange) reserve = -Math.min(1.5, exchange.score * 0.4);
    const risk = Math.min(2, exposure.catchRisk * 0.45) * incomeWeight;
    return ctx.scenario.witch.taken * incomeWeight * (reserve - risk);
}

// In a duel, leaving both of our turns exposed can transfer the
// balance twice. Taking the Blackmailer also removes that option from
// the opponent's draft, even if the Witch then takes over rank two
function protectPair(ctx, role) {
    const {player, me, api} = ctx;
    if (ctx.players !== 2 || role !== "2_2" || player.action !== "choose" ||
        player.choose.length === 2 || player.character.includes("1_2") || ctx.observedWitchPass) return 0;
    // On the second pass the crown can still ban the threat after
    // securing its build. So can the second picker with no purse at risk
    if (player.choose.length === 4 || player.choose.length === 6 &&
        (!me.gold || ctx.duel?.spells?.[role] && !player.choose.includes("1_2"))) return 0;
    const coins = api.getResourceGold(me.city, ctx.setup.rules);
    const first = Math.floor((me.gold + coins) / 2);
    const second = Math.floor(coins / 2);
    return Math.min(5, (first + second) * 1.5);
}

// Project only resources we can fund from our own hand and public
// buildings. The draft may still expose this plan to an earlier attack
function finishingPlan(ctx, role, build, ability) {
    if (ctx.players < 4 || ctx.room.phase !== 1 || ctx.player.action !== "choose" || ctx.me.left > 2) return;
    const {me, api, room} = ctx;
    const raid = role === "8_3" && marshalFinish(ctx, me.gold + api.getResourceGold(me.city, ctx.setup.rules), true);
    if (!build?.wins && !raid?.captured) return;
    const capture = raid?.captured && (!build?.wins || raid.own.total > build.score.total);
    const score = capture ? raid.own : build.score;
    const city = build?.city ?? me.city;
    const royal = ["4_1", "4_3"].includes(role);
    const crown = royal && room.king !== me.slot ? 5 * api.countDistricts(city, "memorial") : 0;
    const exposed = !royal && room.king === me.slot && ctx.unusedRole !== room.characterInGame[3]
        ? score.bonuses.find(b => b.id === "memorial")?.points ?? 0 : 0;
    const points = role === "6_4" && !build?.spentPoints ? api.getColorIncome(city, 6) : role === "9_1" ? ability : 0;
    return {total: score.total + crown + points, nominal: score.nominal,
        gold: capture ? score.gold : build.gold + build.refund + build.relief, crown, exposed, points,
        capture: capture ? raid.captured : undefined, combined: !!capture && !build?.wins};
}

function evaluateRole(ctx, role, index, tax = 0) {
    const {player, me} = ctx;
    const possible = possibleRoles(ctx);
    const rank = Number(role[0]);
    const {build, resource, resourceValue, nextRoundRisk, parkCards, finish, finishOdds, growth, upgrade, factors, profile,
        resources, utility, drawCount, ability, saving, upside, strategy, exchange, exchangeForecast, crown, forecast, estimate, deck} = turnValue(ctx, role, tax);
    let fallback;
    if (forecast?.shortfallChance && me.gold && build && !build.gold) {
        // Replan both resource options with one coin less. The forecast
        // already prices the coin, so only charge the lost build opportunity.
        const reduced = {...ctx, forecast: undefined, me: {...me, gold: me.gold - 1}};
        const backup = resourcePlan(reduced, {role, limit: buildLimit(role), budget: me.gold - 1 + resources,
            extraCards: profile.income === "mixed" ? 0 : drawCount});
        const difference = build.priority - (build.transferDelta ?? 0) - (backup.build?.priority ?? 0);
        fallback = {resource: backup.resource, builds: backup.build?.builds ?? [], wins: !!backup.build?.wins,
            loss: forecast.shortfallChance * Math.max(0, difference)};
    }
    // A possible finish earns the same incentive as an available winning
    // build, discounted by the chance of actually finding it.
    const search = (finish?.chance ?? 0) * 10;
    let pass = witchPass(ctx, role, possible, exchange);
    if (pass && ctx.scenario) pass = {...pass, ...ctx.scenario.witch};
    const priorWitch = earlierWitch(ctx, role, possible, exchange);
    const witch = pass ?? priorWitch;
    const lostTurn = Math.max(0, upside - resourceValue + strategy + search);
    const exposure = threatsToPlan(ctx, role, possible, build, upside, witch && {chance: witch.risk, lostTurn}, resource);
    const urgency = me.ready && build?.closing ? (9 - rank) * 0.2 : 0;
    const secureUpgrade = ctx.firstPick && exposure.safe && build?.first.event === "framework-action" &&
        !ctx.final ? Math.max(0, build.priority) * 0.65 : 0;
    let secureBuild = ctx.firstPick && exposure.safe && me.gold >= 3 && !ctx.final &&
        build?.first.event === "build" && player.hand[build.first.args[0]].cost >= 5
        ? build.priority * 0.5 : 0;
    // If only the Wizard can interfere, one theft leaves all other cards
    // available. Protect the advantage over that fallback, not its full value.
    if (secureBuild && role === "3_2") {
        const hand = player.hand.filter((_, i) => i !== build.first.args[0]);
        const cash = resource === "coins" ? ctx.api.getResourceGold(me.city, ctx.setup.rules) : 0;
        const backup = plan({...ctx, player: {...player, hand}}, me.gold + cash, role, 1, cash);
        secureBuild = Math.max(0, build.priority - (backup?.priority ?? 0)) * 0.5;
    }
    const firstChoice = duelCrown(ctx, role, build);
    // Possession leaves the ordinary resource with its owner. Cap
    // the cost of that threat separately from a possible hand attack
    const witchCost = exposure.threats.find(t => t.attacker === "1_2")?.loss ?? 0;
    // When another player can close with the current lead, a safe
    // low ceiling may still lose. Charge expected loss without an extra
    // safety premium on a last chance to catch up
    const chase = me.ready && ctx.rivals.some(p => p.ready && p.points > me.points);
    const aversion = chase ? Math.min(1, ctx.weights.roleRisk) : ctx.weights.roleRisk;
    const riskCost = exposure.risk * aversion - Math.max(0, witchCost * aversion - lostTurn);
    const continuation = reserveAfterSpell(ctx, role, build, exposure, exchange) + protectPair(ctx, role)
        + (role === "1_2" ? 0 : pairPressure(ctx, role));
    const score = upside + continuation + (firstChoice?.value ?? 0) - riskCost + urgency + secureUpgrade + secureBuild + search +
        strategy + (pass?.help ?? 0) - (fallback?.loss ?? 0);
    const safeFinish = exposure.safe && !!build?.wins && (!fallback || fallback.wins);
    const safeSearch = exposure.safe && !!finish && ctx.firstPick && possible.includes("1_1");
    const race = finishingPlan(ctx, role, build, ability);
    return {role, index, score, race, continuation, safeFinish, safeSearch, finish, finishOdds, growth, resources, utility, resource, drawCount, ability, secureUpgrade, factors, type: profile.type, ...exposure,
        handCard: cardValue(ctx, "hand", role), nextRoundRisk, parkCards, saveFor: saving?.type,
        secureBuild, firstChoice, taxes: build?.taxes ?? 0, extraIncome: build?.extraIncome ?? 0,
        builds: build?.builds ?? [], followUp: build?.followUp, upgrade, witchPass: pass, priorWitch, exchange, exchangeForecast, crown, forecast, fallback, estimate, deck};
}

// A Witch uses her own hand and purse. Estimate the appeal of each role
// from the possible holders' public resources, including seats still to pick.
function witchExposure(ctx, role, possible, slots, taken) {
    const {api, room, rivals} = ctx;
    const targets = possible.filter(id => id !== "1_2");
    let total = 0, exposure = 0;
    const holders = [];
    for (const [index, slot] of slots.entries()) {
        const p = rivals.find(other => other.slot === slot);
        // A hand allows a gold resource. Otherwise drawing the first
        // district and taking two gold are mutually exclusive.
        const budget = p.gold + (p.cards ? api.getResourceGold(p.city, ctx.setup.rules) : 0);
        const refund = room.buildingBan ? 0 : Math.min(6, budget) * Math.min(1, p.cards / 3);
        const richest = Math.max(ctx.me.gold, ...rivals.filter(q => q !== p).map(q => q.gold));
        const interest = id => {
            if (characterRules(id).refund) return 1 + refund;
            if (room.roundNumber === 1 && id === "2_2") return 1 + blackmailValue(richest);
            return 1 + income(ctx, id, p.city);
        };
        const share = interest(role) / targets.reduce((sum, id) => sum + interest(id), 0);
        // Earlier seats have had fewer opportunities to lose the Witch
        // to another chooser. This is a prior, not a revealed assignment.
        const weight = 1 / (index + 1);
        exposure += weight * share;
        total += weight;
        holders.push({slot, budget, share});
    }
    return {taken, risk: taken * exposure / total, holders};
}

// The crown passes six cards. Its first pick and the random discard
// will be the two missing cards from the next chooser's perspective
function exposedPair(ctx, role) {
    const {duel, room, me, rivals: [rival]} = ctx;
    if (duel?.first?.length !== 7 || !duel.first.includes(role)) return;
    const other = room.characterInGame.find(id => !duel.first.includes(id));
    if (!other) return;
    const seat = {...me, known: []};
    const observer = {...ctx, me: rival, rivals: [seat]};
    const picked = targetInterest(observer, seat, role).interest;
    const discarded = targetInterest(observer, seat, other).interest;
    const chance = duel.previousDiscard === role ? 1 : picked / (picked + discarded);
    return {other, chance};
}

function duelExposure(ctx, role, possible, taken, exchange) {
    const {room, rivals: [rival], me} = ctx;
    const estimate = witchExposure(ctx, role, possible, [rival.slot], taken);
    // The rival sees two pairs of possible targets. The value of blocking
    // a threat is visible even if possessing it brings little income
    const candidates = possible.filter(id => id !== "1_2").length;
    let share = estimate.holders[0].share * candidates / 4;
    const visibleThreat = role === "2_2" && rival.gold >= 4 ||
        role === "3_2" && me.cards >= 4 && me.cards > rival.cards ||
        role === "8_2" && !exchange?.buildFirst && exchange?.rivalLoss > 0;
    const last = room.roleHistory?.[role];
    const repeat = last?.round === room.roundNumber - 1 && last.actorSlot === ctx.slot && last.stolen;
    if (repeat || visibleThreat) share = Math.max(share, 0.5);
    const attempts = ctx.duel?.spells?.[role] ?? 0;
    if (attempts) {
        const casts = Object.values(ctx.duel.spells).reduce((s, n) => s + n, 0);
        // One missed prediction is evidence too, but it cannot
        // establish that a player will always call the same rank
        share = Math.max(share, (attempts + 0.5) / (casts + 1.5));
    }
    const pair = exposedPair(ctx, ctx.player.character[0] ?? role);
    // With two equally ambiguous pairs there are four plausible targets.
    // A recognisable choice attracts the spell to its pair as well
    if (pair && ctx.firstPick) share = Math.min(pair.chance, Math.max(share, pair.chance * pair.chance));
    // Even a wrong but convincing read of the first pair draws attention
    // away from the second pick. Retain at least half its own exposure
    if (pair && !ctx.firstPick) share *= 1 - Math.abs(pair.chance - 0.5);
    return {...estimate, pair, attempts, repeat: !!repeat, visibleThreat: !!visibleThreat, risk: taken * Math.min(1, share)};
}

function duelWitchTake(ctx) {
    const {picks = 0, chances = 0} = ctx.witchHistory ?? {};
    return (picks + 0.8) / (chances + 1);
}

function earlierWitch(ctx, role, possible, exchange) {
    const {player, players, draftPosition, pickOrder} = ctx;
    if (player.action !== "choose" || !possible.includes("1_2") || player.character.includes("1_2") ||
        player.choose.includes("1_2") || (!ctx.scenario && ctx.setup.districts.unique.theater)) return;
    if (players === 2 && ctx.duel && (witchPreference(ctx) || ctx.duel.certain)) {
        const {certain, first} = ctx.duel;
        if (certain && certain !== "1_2" && !first.includes("1_2")) return {taken: 0, risk: 0};
        const [holder] = duelAssignments(ctx, [{role: "1_2"}]);
        if (!holder) return;
        const taken = certain === "1_2" ? 1 : holder.share + (1 - holder.share) * witchPreference(ctx);
        return duelExposure(ctx, role, possible, taken, exchange);
    }
    if (ctx.scenario) return ctx.scenario.witch;
    if (players < 4 || !draftPosition) return;
    const missing = possible.filter(id => !player.choose.includes(id));
    return witchExposure(ctx, role, possible, pickOrder.slice(0, draftPosition), Math.min(1, draftPosition / missing.length));
}

function laterWitchChance(ctx) {
    const later = ctx.players - ctx.draftPosition - 1;
    const returns = ctx.room.characterInGame.length === ctx.players + 1;
    const pool = ctx.player.choose.length - 1 + Number(returns);
    return pool > 0 ? Math.min(1, later / pool) : 0;
}

// Passing the Witch only exposes the part of the turn after the resource
function witchPass(ctx, role, possible, exchange) {
    const {me, player, players, draftPosition, pickOrder, room, rivals} = ctx;
    if (role === "1_2" || player.action !== "choose" || !player.choose.includes("1_2") ||
        !possible.includes("1_2")) return;
    if (players === 2 && ctx.firstPick && player.choose.length === 7 && !ctx.observedWitchPass)
        return duelExposure(ctx, role, possible, duelWitchTake(ctx), exchange);
    if (players < 4 || draftPosition === players - 1) return;
    const returns = room.characterInGame.length === players + 1;
    const taken = laterWitchChance(ctx);
    const exposed = me.ready || me.canFinish || ctx.gap < -4;
    if (room.roundNumber === 1 && !exposed && !ctx.delay && !ctx.setup.districts.unique.theater)
        return {...witchExposure(ctx, role, possible, pickOrder.slice(draftPosition + 1), taken), help: 0};
    const risk = exposed ? Math.min(taken, ctx.weights.witchPassRisk)
        : taken / Math.max(2, possible.length - 1) * (ctx.delay ? 0.5 : 1);
    const pass = {taken, risk, help: 0};
    if (!ctx.firstPick || !ctx.delay || exposed || ctx.setup.districts.unique.theater) return pass;
    const next = rivals.find(p => p.slot === pickOrder[1]);
    const leader = rivals.find(p => p.slot === ctx.threatSlot);
    if (!next || !leader || leader === next || leader.strength - next.strength <= 4 || next.gold >= 6 ||
        next.ready || next.canFinish) return pass;

    // If the next chooser takes the Witch, our role is absent from the
    // offer they see. Only value help against a leader still to choose.
    const alternatives = player.choose.filter(id => id !== "1_2");
    const focus = ids => {
        const values = ids.map(id => targetInterest(ctx, leader, id).interest);
        return Math.max(...values) / values.reduce((sum, value) => sum + value, 0);
    };
    const remaining = alternatives.filter(id => id !== role);
    if (!remaining.length || (returns && leader.slot === ctx.lastPickSlot)) return pass;
    const before = focus(alternatives), after = focus(remaining);
    if (after <= before) return pass;
    // We don't know the neighbor's hand or decision. Use a uniform pick
    // for this conditional benefit, never promise a successful attack.
    pass.handoff = {next: next.slot, leader: leader.slot, before, after};
    pass.help = after * (leader.canFinish ? 4 : 1) / alternatives.length;
    return pass;
}

function capturedTurn(ctx, role, alternative) {
    const room = {...ctx.room, currentCharacter: role, tookResource: true,
        incomeAction: !!characterProfile(role).color, buildDistricts: buildLimit(role)};
    const acting = {...ctx, room, awaitingPossession: true, excludedRole: alternative};
    const result = turnValue(acting, role, role === "9_3" ? room.tax : 0, true);
    // Rank two cannot target an enchanted character. A hand attack from
    // rank three can still intervene before a late possession.
    const third = possibleRoles(acting).filter(id => id[0] === "3");
    const risk = threatsToPlan(acting, role, third, result.build, result.upside).risk;
    return {value: Math.max(0, result.upside + result.strategy - ctx.weights.roleRisk * risk),
        builds: result.build?.builds ?? [], wins: !!result.build?.wins, income: result.resources};
}

// A miss still leaves our own Wizard with his ordinary resource and
// one extra build. Compare both budgets before looking at the victim
function wizardFunding(ctx, cash) {
    if (ctx.players !== 2 || ctx.room.phase !== 2 || ctx.me.left !== 2 ||
        !ctx.player.character.includes("3_2") || !ctx.player.hand.length || ctx.room.buildingBan) return 0;
    const room = {...ctx.room, currentCharacter: "3_2", buildDistricts: buildLimit("3_2"),
        tookResource: false, incomeAction: false};
    const chance = state => wizardFinish({...state, room, forecast: undefined})?.chance ?? 0;
    return 10 * Math.max(0, chance(cash) - chance(ctx));
}

export function witchResource(ctx, draft) {
    const {api, me, room} = ctx;
    const ordinary = resourcePlan(ctx, {role: "1_2", limit: -1, budget: me.gold});
    const offers = targets(ctx, draft, false, true);
    const coins = api.getResourceGold(me.city, ctx.setup.rules);
    // Compare the two resource choices before committing to a target.
    // A card's identity becomes available only after the actual draw.
    const cash = {...ctx, me: {...me, gold: me.gold + coins}};
    const funded = possessionOptions(cash, offers)[0];
    const drawn = room.districtDeckCount + room.districtDiscardCount ? possessionOptions(ctx, offers)[0] : null;
    const coinValue = ordinary.coinValue + (funded?.score ?? 0) + wizardFunding(ctx, cash);
    const draw = ordinary.draw + (drawn?.score ?? 0);
    const cards = drawn && draw > coinValue;
    return {resource: cards ? "card" : "coins", draw, coinValue, forecast: ordinary.forecasts?.[cards ? "card" : "coins"],
        possession: cards ? drawn : funded, score: cards ? draw : coinValue};
}

function possessionOptions(ctx, offers) {
    return offers.map(target => {
        if (!target.chance) return target;
        const turn = capturedTurn(ctx, target.role, target.alternative);
        const swing = ctx.players === 3 && target.role === "8_3" && !ctx.room.buildingBan
            ? captureSwing(ctx, ctx.me, ctx.rivals, ctx.me.gold) : 0;
        const score = target.score + target.chance * (turn.value + swing);
        return {...target, turn, score, denial: target.score};
    }).sort((a, b) => b.score - a.score);
}

// With no public lead, choosing the target with our own hand in mind
// is valuable even when the risk to any one role is small. This is a
// draft preference only, never a change to the estimated hit rate
function openingControl(ctx, possession) {
    const {room, me, rivals, players, player} = ctx;
    if (players < 4 || room.roundNumber !== 1 || room.buildingBan || ctx.final || me.city.length ||
        player.action !== "choose" || !possession?.turn?.builds.length ||
        rivals.some(p => p.city.length || p.gold !== me.gold || p.cards !== me.cards)) return 0;
    return laterWitchChance(ctx) * possession.chance * Math.min(ctx.weights.openingWitchControl, possession.turn.value);
}

function rankWitch(ctx, index) {
    const base = evaluateRole(ctx, "1_2", index);
    const draft = {offers: ctx.player.choose, before: ctx.pickOrder.slice(0, ctx.draftPosition),
        lastPickSlot: ctx.lastPickSlot};
    const {resource, possession, score, forecast} = witchResource(ctx, draft);
    const factor = ctx.players === 2 && ctx.player.action === "choose" ? ctx.weights.duelWitchValue ?? 1 : 1;
    // Only these choices send the Witch straight to the opponent. At six
    // or four cards we can still ban her, at two the other card is unused
    const handoff = ctx.players === 2 && (ctx.player.action === "discard" ||
        ctx.firstPick && ctx.player.choose.length === 7);
    // The prevented income already contributes once to the relative balance
    const deniedIncome = (possession?.chance ?? 0) * (possession?.deniedGold ?? 0);
    const denial = handoff ? duelWitchTake(ctx) * ((possession?.score ?? 0) - deniedIncome) : 0;
    // A conditional win belongs to the borrowed turn, not to safeFinish.
    const control = openingControl(ctx, possession);
    const pair = pairPressure(ctx, "1_2");
    return {...base, resource, possession, pair, score: (score + denial + pair) * factor + control,
        control, denial, forecast, ability: possession?.score ?? 0};
}

function rankCollector(ctx, role, index) {
    const pot = ctx.room.tax ?? 0;
    const rich = ctx.rivals.filter(p => p.gold > 2).length;
    const expected = ctx.room.buildingBan ? 0 : Math.min(2, ctx.weights.taxExtra + rich * ctx.weights.taxRichBonus);
    // A bounded estimate for new payments, not a cap on actual taxes.
    // Evaluate each integer budget separately: the next coin can unlock a build.
    const p = expected / 2;
    const chances = [(1 - p) ** 2, 2 * p * (1 - p), p ** 2];
    const base = evaluateRole(ctx, role, index, pot);
    let score = 0;
    const outcomes = chances.map((chance, extra) => {
        const plan = extra ? evaluateRole(ctx, role, index, pot + extra) : base;
        score += chance * plan.score;
        return {extra, chance, resource: plan.resource, builds: plan.builds, score: plan.score};
    });
    // Only the visible pot can support a guaranteed finish. The actual turn
    // is replanned using the balance credited by the game.
    return {...base, score, taxForecast: {pot, rich, expected, outcomes}};
}

function compareFinishes(ctx, ranking) {
    const finishes = ranking.filter(r => r.race);
    if (!finishes.length) return;
    const {me, rivals, setup} = ctx;
    const royal = ranking.find(r => r.role === "4_1" || r.role === "4_3");
    const {firstCity, otherCities} = setup.rules.bonuses;
    const advantage = Math.max(0, firstCity - otherCities);
    for (const option of finishes) {
        const {race, reply} = option;
        const lostCrown = royal ? race.exposed : 0;
        const late = (reply?.finishBefore ?? 0) * advantage;
        race.projected = race.total - lostCrown - late;
        // The ordinary plan already values its build and military income.
        // Only add a closing incentive if the capture unlocks the finish
        const closing = race.combined ? 10 * (1 - 0.5 * (reply?.finishBefore ?? 0)) : 0;
        // A completed target cannot be razed. Do not give up the first
        // finish for an attack that relies on the rival still being open
        const lateRaid = option.role === "8_1" && rivals.some(p => p.ready) ?
            Math.max(0, option.ability) * (reply?.finishBefore ?? 0) : 0;
        race.adjustment = closing + race.crown - lostCrown - lateRaid;
        option.score += race.adjustment;
    }
    const early = finishes.find(r => r.safeFinish);
    if (!early || !me.ready) return;
    // A rival finishing second receives the smaller completion bonus
    const leader = rivals.map(p => ({total: p.projected - (p.canFinish ? advantage : 0),
        nominal: p.projectedNominal, gold: p.projectedGold})).sort((a, b) => compareStanding(b, a))[0];
    const threatened = compareStanding(leader, {...early.race, total: early.race.projected}) >= 0;
    // A fast finish can still lose the crown or be overtaken on points.
    // Require a funded alternative that offsets even the full timing bonus
    if (!threatened) return;
    for (const option of finishes) {
        if (option === early || !(option.race.points || option === royal && early.race.exposed)) continue;
        const gain = option.race.projected - early.race.projected;
        const wins = compareStanding({...option.race, total: option.race.projected}, leader) > 0;
        if (gain > advantage && option.score > early.score ||
            wins && gain >= advantage && gain > option.risk && !option.fallback)
            option.race.overtakes = true;
    }
}

export function rankRoles(base, trees) {
    const {api, player} = base;
    const last = (base.lastPickSlot === base.slot || base.players === 2 || base.trio?.second) &&
        player.action === "choose" && player.choose.length === 2;
    const ranking = player.choose.map((role, index) => {
        // The penultimate player also sees two cards but still passes one.
        // Only the final chooser can remove the alternative from this round.
        const seat = last ? context(api, {...base, unusedRole: player.choose[1 - index]}) : base;
        const scenario = trees?.get(role)?.result;
        const ctx = withForecast({...seat, scenario, outlook: trees?.get(role)?.outlook, drafting: true, draftRole: role}, role, {offers: player.choose,
            before: seat.pickOrder.slice(0, seat.draftPosition), lastPickSlot: seat.lastPickSlot});
        const result = role === "1_2" ? rankWitch(ctx, index) :
            role === "9_3" ? rankCollector(ctx, role, index) : evaluateRole(ctx, role, index);
        const saved = savedFinish(ctx, role);
        if (saved && !result.safeFinish) {
            result.savedFinish = saved;
            result.score += 5 * saved.chance;
        }
        if (!scenario) return result;
        const attack = role === "1_1" ? targets({...ctx, player: {...player, action: "assassin-action",
            character: [role]}}, null, false)[0]?.role : undefined;
        const reply = roundReplies(ctx, trees.get(role), result, attack);
        return {...result, scenario, reply};
    });
    const replies = ranking.filter(r => r.reply);
    if (replies.length > 1) {
        const behind = base.rivals.filter(p => p.strength > base.me.strength + 4).length;
        // Blocking a single runner helps less when several others lead
        const pressure = base.closest <= 2 ? 0.65 / (1 + behind * behind) : 0.1;
        const cost = ({reply}) => reply.pressure * pressure
            + reply.finishBefore * 1.5 + reply.damage * 0.55;
        const average = replies.reduce((sum, r) => sum + cost(r), 0) / replies.length;
        for (const option of replies) {
            option.reply.adjustment = average - cost(option);
            if (option.taxForecast) {
                const {outcomes} = option.taxForecast;
                for (const outcome of outcomes) outcome.score += option.reply.adjustment;
                option.score = outcomes.reduce((sum, o) => sum + o.score * o.chance, 0);
            } else option.score += option.reply.adjustment;
        }
    }
    // A stolen rank is a visible signal of a likely repeat target
    // The crown knows when the Witch was missing from the first offer
    const {trio, room, draftPosition} = base;
    if (trio && room.characterInGame[0] === "1_2" && !player.character.includes("1_2") &&
        !player.choose.includes("1_2") && (draftPosition || trio.second && trio.first.includes("1_2"))) {
        const before = trio.second ? 2 : draftPosition;
        for (const option of ranking) {
            const previous = room.roleHistory?.[option.role];
            if (!previous?.stolen || previous.round !== room.roundNumber - 1) continue;
            const exposed = Math.max(0, option.ability) + 2 * Math.max(1, option.builds.length);
            option.repeatRisk = Math.min(8, exposed) * before / (before + 1);
            option.score -= option.repeatRisk;
        }
    }
    compareFinishes(base, ranking);
    // Keep the earliest safe finish ahead of speculative income and disruption
    return ranking.sort((a, b) => Number(!!b.race?.overtakes) - Number(!!a.race?.overtakes) ||
        Number(b.safeFinish) - Number(a.safeFinish) ||
        Number(b.safeSearch) - Number(a.safeSearch) ||
        (base.weights.safety && Number(a.risk > 0) - Number(b.risk > 0)) || b.score - a.score);
}

// At our draft pick the other roles may already be held or still be on
// offer. During play replace these guesses with revealed seats and balances.
export function withForecast(ctx, role, draft) {
    const {room, player} = ctx;
    if (!role || role === "0" || player.action === "discard") return ctx;
    const selecting = room.phase === 1;
    const blocked = new Set([role, ...player.character, ...Object.values(room.playerCharacter).flat()]);
    const choices = possibleRoles(ctx).filter(id => !blocked.has(id) &&
        (selecting || id > role || id === room.assassined)).map(role => ({role}));
    const transfers = choices.some(t => t.role === "4_2" || t.role === "5_2" && t.role !== room.assassined);
    const opening = selecting && role === "8_2" && room.roundNumber === 1 && !room.buildingBan &&
        !ctx.me.city.length && ctx.rivals.every(p => !p.city.length);
    if (!opening && !transfers && !(selecting && choices.some(t => t.role === "2_2"))) return ctx;
    const rows = [...roleAssignments(ctx, draft, choices, true)];
    const blackmailerChance = Math.min(1, rows.reduce((sum, row) =>
        sum + (row.target.role === "2_2" ? row.share : 0), 0));
    return {...ctx, blackmailerChance, openingBuilders: opening ? rows : undefined,
        forecast: transfers ? createForecast(ctx, role, rows) : undefined};
}

// Estimate the largest legal payment, not the printed price. A player
// with cards can take gold to fund them. An empty hand requires a draw
function expectedRefund(ctx, p, fromHand = false) {
    const {api} = ctx;
    const pool = fromHand ? ctx.unseen : drawSample(ctx, api.getResourceCardCount(p.city, ctx.setup.rules));
    const budget = p.gold + (fromHand ? api.getResourceGold(p.city, ctx.setup.rules) : 0);
    const payment = type => {
        const card = districtCard(api, type);
        const price = api.getBuildCost(p.city, card);
        if (price > budget || !canAdd(ctx, card, "6_2", p.city)) return 0;
        if (ctx.players === 2 && type === "mirror_hall" && !ctx.me.city.some(copy =>
            copy.type !== "theater" && canAdd(ctx, copy, "6_2", p.city))) return 0;
        return price;
    };
    const known = fromHand ? Math.max(0, ...p.known.map(payment)) : 0;
    const unknown = Math.max(0, p.cards - p.known.length);
    if (fromHand && !unknown) return known;
    const prices = [];
    for (const [type, count] of Object.entries(pool.counts)) {
        if (!count) continue;
        const price = payment(type);
        if (price > known) prices.push({type, price, count});
    }
    let hits = 0, chance = 0, refund = known;
    const types = new Set();
    for (const {type, price, count} of prices.sort((a, b) => b.price - a.price)) {
        types.add(type);
        hits += count;
        const cumulative = fromHand ? hitChance(pool.total, hits, unknown) : pool.chance(types, hits);
        refund += (cumulative - chance) * (price - known);
        chance = cumulative;
    }
    return refund;
}

// The victim keeps the ordinary resource. Only gold from the stolen
// ability changes the relative balance, including the Alchemist's refund
function deniedGold(ctx, p, role) {
    const rules = characterRules(role);
    if (rules.refund) return ctx.room.buildingBan ? 0 : expectedRefund(ctx, p, p.cards > 0);
    return income({...ctx, me: p}, role) + (rules.startGold ?? 0) + (rules.resourceChoice ?? 0);
}

// Predict a choice from the owner's public resources. A role which could
// finish the city matters only when this particular player can use it.
function targetInterest(ctx, p, role) {
    const {api, room, me, rivals} = ctx;
    const kind = characterProfile(role).color;
    const colorIncome = kind ? api.getColorIncome(p.city, kind) : 0;
    const cash = p.gold + (role === "1_2" ? 0 : availableCatacombs(api, p.city).length);
    const budget = cash + ctx.api.getResourceGold(p.city, ctx.setup.rules) + colorIncome;
    const builds = Math.min(buildLimit(role), p.cards, Math.floor(budget / 2));
    const finish = p.left > 0 && p.left <= builds &&
        p.cards - p.known.filter(id => id === "catacombs").length >= p.left;
    // A player with no cards can take the card resource and pay for the
    // resulting district from role income alone. The two coins are exclusive.
    const trade = characterRules(role).startGold ?? 0;
    const fundsDraw = !p.cards && !room.buildingBan && room.districtDeckCount + room.districtDiscardCount > 0 &&
        cash + trade + income({...ctx, me: p}, role) >= 2;
    const needGold = cash < 3 && (p.cards > 0 || fundsDraw);
    const needCards = p.cards <= 1 && cash >= 3;
    const opponents = [me, ...rivals.filter(other => other !== p)];
    // When placing threats, a player who is yet to start their city has
    // a reason to pick a builder even with no color income on the board.
    const firstBuild = ctx.player.action === "blackmailer-action" && !ctx.final &&
        !p.city.length && !room.buildingBan && buildLimit(role) > 0;
    let interest = 1 + Math.min(colorIncome, 3) * (needGold ? 1 : 0.4);
    // A known district can be built before taking income. A Framework
    // makes even a costly matching color a realistic play.
    if (kind && p.known.length) {
        const matching = p.known.filter(type => api.districts[type].type === kind &&
            (p.frameworkGain || api.districts[type].cost <= cash + ctx.api.getResourceGold(p.city, ctx.setup.rules)) &&
            api.canAddDistrict(p.city, type, ctx.setup.rules, {ignoreLimit: api.countDistricts(p.city, "quarry") > 0}));
        interest += Math.max(0, ...matching.map(type => api.getDistrictIncome({type, kind}, kind))) * 0.5;
    }
    switch (role) {
        case "2_1": {
            // The acting Assassin is already safe. Only later unrevealed
            // opponents can actually lose their coins to the Thief.
            const loot = rivals.filter(other => other !== p && room.playerCharacter[other.slot].includes(0));
            interest += Math.min(4, Math.max(0, ...loot.map(other => other.gold)) * 0.55);
            break;
        }
        case "3_1": {
            const gain = Math.max(...opponents.map(other => other.cards)) - p.cards;
            interest += Math.max(0, gain) * 1.2 + (p.cards === 0 ? 2 : 0);
            break;
        }
        case "3_2":
            if (p.cards <= 2 && p.gold >= 3 && opponents.some(q => q.cards >= 2)) interest += 1;
            else if (firstBuild) interest += wizardOpening(ctx, opponents, budget);
            break;
        case "4_1": case "4_3":
            if (room.king !== p.slot) interest += api.countDistricts(p.city, "memorial") ? 5 : 0.6;
            break;
        case "5_1":
            if (p.ready && !room.characterFace.includes("8_1")) interest += 1.5;
            break;
        case "5_2":
            if (colorIncome >= 2) interest += 1;
            break;
        case "6_2":
            // A large pre-existing purse makes a costly refundable build
            // possible even if the player takes a card instead of coins.
            if (p.cards && !room.buildingBan && p.gold >= 3)
                interest += Math.min(6, p.gold) * Math.min(1, p.cards / 3);
            else if (fundsDraw) interest += expectedRefund(ctx, p);
            break;
        case "6_1": if (needGold) interest += 0.8; break;
        case "7_1":
            interest += Math.max(0, builds - 1) * 1.4 + (needCards ? 1.4 : 0);
            break;
        case "7_2": {
            // The Navigator forfeits construction. A funded hand has
            // little reason to wait for another four cards or coins.
            const cash = p.gold + api.getResourceGold(p.city, ctx.setup.rules);
            const shortage = Math.max(0, 6 - cash);
            const cards = Math.max(0, Math.min(2, p.left) - p.cards);
            const reserve = Math.max(shortage / 2, cards);
            interest = room.buildingBan ? 1 + reserve : p.ready || ctx.final ? 0.1 : 0.25 + 0.75 * reserve;
            if (!room.buildingBan && p.gold >= 5) {
                const risk = nextBlackmailRisk({...ctx, me: p, rivals: opponents}, p.gold);
                interest /= 1 + risk + Number(fundsDraw);
            }
            break;
        }
        case "8_3":
            if (ctx.players === 3 && !room.buildingBan)
                interest += captureSwing(ctx, p, opponents, p.gold + api.getResourceGold(p.city, ctx.setup.rules));
            break;
        case "8_1":
            if (opponents.some(other => other.ready)) interest += 2;
            break;
        case "9_1":
            // Without a reliable draft tree (e.g. after a Theater) keep
            // the same distinction between an early pick and spare gold
            if (!room.buildingBan) interest *= ctx.closest <= 2 && p.gold >= 3 ? 0.5 : 0.2;
            break;
        case "9_3": interest += Math.min(3, (room.tax ?? 0) * 0.5); break;
    }
    if (firstBuild && (builds > 0 || fundsDraw)) interest += ctx.weights.firstDistrict;
    return {interest: interest + (finish ? 2 : 0), finish};
}

// The Assassin acts before the Magician. Estimate how many cards will still
// be exposed after our own planned construction and a possible build by Mage.
function handProtection(ctx) {
    const {me, room, rivals} = ctx;
    const {resource, build, keptCards} = resourcePlan(ctx);
    const drawn = !room.tookResource && resource === "card" ? keptCards : 0;
    const count = (build?.hand.length ?? me.cards) + drawn;
    return mage => {
        const others = rivals.filter(p => p !== mage);
        if (count < 2 || others.some(p => p.cards > count)) return 0;
        const tied = others.filter(p => p.cards === count).length;
        const afterBuild = Math.max(0, mage.cards - (room.buildingBan ? 0 : 0.5));
        return Math.max(0, count - afterBuild) * ctx.weights.handProtection / (1 + tied);
    };
}

// A role can fill only one pick. Count assignments consistent with what this seat saw
function distinctAssignments(rows, requiredRole) {
    const selected = [];
    const required = requiredRole ? 1 << Number(requiredRole[0]) : 0;
    function visit(index, used, weight) {
        if (index === rows.length) {
            if (required && !(used & required)) return;
            for (const choice of selected) choice.mass += weight;
            return;
        }
        for (const choice of rows[index].choices) {
            const bit = 1 << Number(choice.target.role[0]);
            if (used & bit) continue;
            selected.push(choice);
            visit(index + 1, used | bit, weight * choice.weight);
            selected.pop();
        }
    }
    visit(0, 0, 1);
}

// Additional log odds for roles previously revealed by this rival
// Fitted to 526 ambiguous pairs, used only by the Assassin with a
// complete view of the two offers. No adjustment before a reveal
const repeatPreference = {"3_2": 0.39, "3_4": 0.22, "4_1": 0.56, "4_4": 0.84, "5_4": 0.42, "8_1": 0.02};

// Each duel pick has its own pool. A missing pair contains one opposing
// pick and one discard. Only the crown saw the original face-down discard
// by elimination, and only the last chooser knows the leftover card
function* duelAssignments(ctx, weights) {
    const {room, player, duel: {first, second}, rivals: [p]} = ctx;
    const revealed = room.playerCharacter[p.slot];
    const crown = first?.length === 7 || second?.length === 4;
    const choices = possibleRoles(ctx).filter(role => role !== ctx.draftRole &&
        !player.character.includes(role) && !revealed.includes(role) &&
        (room.phase === 1 || role > room.currentCharacter || role === room.assassined));
    const groups = [0, 1].map(pass => choices.filter(role => matchesPick(ctx, p.slot, pass, role)));
    const read = room.phase === 2 && room.currentCharacter?.[0] === "1" && second && contestedDraft(ctx);
    const options = new Map(choices.map(role => {
        const {interest, finish} = targetInterest(ctx, p, role);
        const stage = crown ? (groups[0].includes(role) ? 1 : 3) : (groups[0].includes(role) ? 0 : 2);
        let weight = read ? pickOdds(ctx, role, stage) * interest ** 0.35 : interest;
        if (read && !p.cards && !room.buildingBan && p.left <= 2) {
            // With no hand, a spell or a crown is not a substitute for
            // drawing a district. Look for a source of cards in the pair
            if (role === "3_2" && ctx.me.cards) weight *= p.ready ? 6 : 2;
            if (role === "7_4" || role === "7_1") weight *= 3;
        }
        if (read && role === "3_2" && player.action === "witch-action" && p.cards && p.gold >= 4 &&
            ctx.duel.cards > 1 && !room.buildingBan) weight *= 1.8;
        // If these were the pick and ban, the Bishop would have nobody
        // to block. The Warlord can raid before spending on a district
        if (read && stage === 1 && role === "8_1" && groups[0].includes("5_1") &&
            player.action === "witch-action" && !income({...ctx, me: p}, "5_1") &&
            siegeTargets(ctx, ctx.me, true).some(t => t.payment <= p.gold && t.damage >= 6))
            weight *= 2;
        if (read && crown && player.action === "assassin-action" && ctx.duel.frequency?.[role] && repeatPreference[role])
            weight *= Math.exp(repeatPreference[role]);
        return [role, {target: {role}, weight, mass: 0, finish}];
    }));
    // Before the crown's first pick the two pools overlap. Count distinct
    // pairs, including roles that could be held but cannot be attacked
    const rows = groups.flatMap((roles, index) => revealed[index] || !roles.length ? []
        : [{choices: roles.map(role => options.get(role))}]);
    // A late character can look certain but act after the other one
    // has already scored the first city. Count that bonus only once
    if (read && player.action === "magistrate-action" && p.ready && p.known.length && rows.length === 2) {
        for (const option of options.values()) {
            option.prize = closingPrize(ctx, p, option.target.role);
            option.early = 0;
        }
        for (const a of rows[0].choices) for (const b of rows[1].choices) {
            const x = a.target.role, y = b.target.role;
            if (x === y) continue;
            // A Bishop paired with rank eight has no exchange to block
            const redundant = x === "5_1" && y[0] === "8" || y === "5_1" && x[0] === "8";
            const mass = a.weight * b.weight * (redundant ? 0.25 : 1);
            a.mass += mass;
            b.mass += mass;
            const first = a.prize && (x < y || !b.prize) ? a : b;
            first.early += mass * first.prize;
        }
    } else distinctAssignments(rows);
    const total = [...options.values()].reduce((sum, c) => sum + c.mass, 0);
    for (const target of weights) {
        const option = options.get(target.role);
        if (option?.early) target.closingPrize = option.early / option.mass;
        if (option?.mass) yield {p, target, finish: option.finish, share: option.mass * rows.length / total};
    }
}

// Three seats draft twice in the same order, with one more random
// discard in between. Each absent card can fill at most one of four
// opposing picks. A reveal fixes the pass as well as the owner
function* trioAssignments(ctx, weights) {
    const {room, rivals} = ctx;
    const rows = [];
    for (const p of rivals) {
        for (const pass of [0, 1]) {
            if (room.playerCharacter[p.slot][pass]) continue;
            const choices = [];
            for (const target of weights) {
                const id = target.role;
                if (id === ctx.unusedRole || id === ctx.draftRole ||
                    Object.values(room.playerCharacter).some(ids => ids.includes(id))) continue;
                if (!matchesPick(ctx, p.slot, pass, id)) continue;
                const {interest, finish} = targetInterest(ctx, p, id);
                choices.push({target, weight: interest, mass: 0, finish});
            }
            rows.push({p, choices});
        }
    }
    distinctAssignments(rows);
    for (const {p, choices} of rows) {
        const total = choices.reduce((sum, option) => sum + option.mass, 0);
        if (total) for (const {target, mass, finish} of choices)
            if (mass) yield {p, target, finish, share: mass / total};
    }
}

function* roleAssignments(ctx, draft, weights, jointDraft) {
    const {room, rivals} = ctx;
    if (ctx.players === 2 && ctx.duel) return yield* duelAssignments(ctx, weights);
    if (ctx.trio?.second && rivals.length === 2) {
        // Unattackable slots (e.g. the first rank for a Thief) still
        // compete for the same assignments until publicly revealed
        const missing = room.characterInGame.filter(id => !weights.some(t => t.role === id)
            && !ctx.player.character.includes(id) && !Object.values(room.playerCharacter).flat().includes(id)
            && (room.phase === 1 || id > room.currentCharacter || id === room.assassined));
        const all = weights.concat(missing.map(role => ({role})));
        for (const row of trioAssignments(ctx, all)) if (weights.includes(row.target)) yield row;
        return;
    }
    if(ctx.seatOdds) {
        for (const p of rivals) for(const target of weights){
            const share=ctx.seatOdds(p.slot,target.role)
            if(share)yield {p,target,share,finish:!room.buildingBan&&targetInterest(ctx,p,target.role).finish}
        }
        return
    }
    if (ctx.scenario) {
        for (const p of rivals) {
            const revealed = room.playerCharacter[p.slot];
            if (revealed.length && !revealed.includes(0)) continue;
            for (const target of weights) {
                const share = ctx.scenario.holders[target.role]?.[p.slot] ?? 0;
                if (share) yield {p, target, share, finish: !room.buildingBan && targetInterest(ctx, p, target.role).finish};
            }
        }
        return;
    }
    const singlePick = ctx.players >= 4 && !ctx.setup.districts.unique.theater;
    const hiddenReturns = room.characterInGame.length === ctx.players + 1;
    // Puppeteer guesses query the original seat, before the swap
    // Other actions can rely on the transfer only while that seat stays put
    const transfer = draft?.transfer;
    const known = transfer && room.phase >= 2 && !ctx.player.character.includes(transfer.role) &&
        room.playerSlots?.[transfer.target] === transfer.owner &&
        (ctx.player.action === "puppeteer-predict" || !room.puppeteerMarks?.some(m => m.slot === transfer.target));
    const rows = [];
    for (const p of rivals) {
        const revealed = room.playerCharacter[p.slot];
        if (revealed.length && !revealed.includes(0)) continue;
        const before = draft?.before.includes(p.slot);
        const choices = [];
        for (const target of weights) {
            if (known && (p.slot === transfer.target) !== (target.role === transfer.role)) continue;
            if (unused(ctx, target.role)) continue;
            const conflict = draft && draft.offers.includes(target.role) === before;
            const returned = hiddenReturns && !before && draft?.lastPickSlot === p.slot;
            if (conflict && singlePick && !returned) continue;
            const {interest, finish} = targetInterest(ctx, p, target.role);
            choices.push({target, weight: interest * (conflict && !returned ? 0.15 : 1), mass: 0, finish});
        }
        rows.push({p, choices});
    }
    if (singlePick && jointDraft) {
        // Only a first-picking Witch knows the hidden discard. Assume she
        // avoids it. A target missing from our offer was then picked before
        // us, but keep all assignments if the discard can return to play.
        const knownDiscard = draft && room.witched && !hiddenReturns &&
            room.characterInGame.length - room.characterFace.length === ctx.players + 2 &&
            draft.before.includes(draft.firstSlot) && room.playerCharacter[draft.firstSlot]?.includes("1_2");
        const earlierTarget = knownDiscard && !draft.offers.includes(room.witched) &&
            rows.some(row => row.choices.some(c => c.target.role === room.witched));
        distinctAssignments(rows, earlierTarget && room.witched);
    }
    for (const {p, choices} of rows) {
        const joint = choices.reduce((sum, c) => sum + c.mass, 0);
        const total = joint || choices.reduce((sum, c) => sum + c.weight, 0);
        for (const {target, weight, mass, finish} of choices)
            yield {p, target, finish, share: (joint ? mass : weight) / total};
    }
}

// A killed role stays hidden and can account for one of the remaining seats.
// It participates in the draft but cannot finance a build.
export function* pendingRoles(ctx, draft) {
    const {room, player} = ctx;
    const unavailable = new Set([...player.character, ...Object.values(room.playerCharacter).flat()]);
    const choices = possibleRoles(ctx).filter(role => !unavailable.has(role) &&
        (role > room.currentCharacter || role === room.assassined)).map(role => ({role}));
    for (const {p, target: {role}, share} of roleAssignments(ctx, draft, choices, true)) {
        if (share && role !== room.assassined && role !== room.witched && buildLimit(role) > 0)
            yield {p, role, share};
    }
}

// Paying a fee can force a mixed-income role to take gold instead of
// cards, or lose a build altogether. Later income cannot be extorted.
function blackmailPressure(ctx, p, role, gold) {
    const {api, room, unseen} = ctx;
    if (incomeKind(ctx, role, p.city) !== "mixed" || !p.cards || room.buildingBan || gold < 2) return 0;
    const earned = income({...ctx, me: p}, role, p.city);
    if (!earned) return 0;
    const fee = Math.floor(gold / 2);
    const richest = Math.max(ctx.me.gold, ...ctx.rivals.filter(q => q !== p).map(q => q.gold));
    const alms = amount => Number(role === "5_2" && richest > amount);
    const full = gold + alms(gold);
    const paid = gold - fee + alms(gold - fee);
    const lost = Math.min(earned, full - paid);
    if (!lost) return 0;
    const cutsBuild = type => {
        const card = districtCard(api, type);
        const cost = api.getBuildCost(p.city, card);
        return cost <= full + earned && cost > paid && type !== "mirror_hall" &&
            canAdd(ctx, card, role, p.city) && !api.getCharacterBuildRestriction(role, card);
    };
    if (p.known.some(cutsBuild)) return lost;
    const unknown = p.cards - p.known.length;
    if (unknown <= 0) return 0;
    let hits = 0;
    for (const [type, copies] of Object.entries(unseen.counts))
        if (copies && cutsBuild(type)) hits += copies;
    return lost * hitChance(unseen.total, hits, unknown);
}

export function targets(ctx, draft, theft, forecastWitch = false) {
    const {room, player, rivals} = ctx;
    const witch = forecastWitch || player.action === "witch-action";
    const blackmail = player.action === "blackmailer-action";
    const magistrate = player.action === "magistrate-action" && ctx.players >= 4;
    const bandit = ctx.duel && player.action === "bandit-action";
    // A protected role can still account for an unrevealed seat. Remove
    // it from the legal targets only after considering the draft.
    const protectedRole = role => role === room.assassined || role === room.witched;
    const candidates = room.characterInGame.slice(theft ? 2 : 1).filter(role =>
        !room.characterFace.includes(role) && !player.character.includes(role));
    const protect = room.phase === 2 && player.action === "assassin-action" && candidates.includes("3_1") && !ctx.final
        ? handProtection(ctx) : null;
    const weights = candidates.map(role => ({role, score: 0, strongest: 0}));
    const front = !theft && ctx.me.ready ? Math.max(...rivals.map(p => p.points)) : null;
    const joint = draft && (witch || player.action === "assassin-action" || blackmail);
    const picks = witch && !forecastWitch && ctx.players === 2 ? witchDraft(ctx, rankRoles) : null;
    for (const {p, target, share: prior, finish} of roleAssignments(ctx, draft, weights, joint)) {
        const pick = picks?.get(target.role);
        const duelAttack = contestedDraft(ctx) && room.phase === 2 && room.currentCharacter?.[0] === "1";
        const early = duelAttack && ctx.duel.first.length === 7 && !ctx.duel.second?.includes(target.role);
        const decoy = early && (ctx.duel.decoys?.[target.role] || ctx.duel.decoys?.[pick?.alternative]);
        // A previously banned Wizard can now close the city in one
        // turn. Re-evaluate the actual pair when rank two can fund it
        const race = pick && early && p.left === 2 && p.cards && ctx.duel.cards &&
            (target.role === "3_2" || pick.alternative === "3_2") &&
            ctx.duel.second?.includes("2_2") && ctx.duel.ban !== "2_2" && !player.character.includes("2_2");
        const twoBuilds = race ? wizardDouble(ctx, p,
            p.gold + 2 * ctx.api.getResourceGold(p.city, ctx.setup.rules), true) : 0;
        const evidence = twoBuilds > 0.5 ? 0.2 : decoy ? 0.9 : 0.55;
        let share = duelAttack && pick ? evidence * prior + (1 - evidence) * pick.chance : pick?.chance ?? prior;
        if (pick && duelAttack && ctx.duel.first.length === 7 && player.action === "witch-action") {
            const inferred = witchRead(ctx, target.role, pick.alternative, early);
            if (inferred != null) share += 0.75 * (inferred - share);
            // An empty hand makes a playable theft a source of both a
            // district and the coins otherwise spent drawing for it
            if (early && !p.cards && !room.buildingBan &&
                [target.role, pick.alternative].includes("3_2") &&
                player.hand.some(card => !["secret_vault", "mirror_hall"].includes(card.type) &&
                    ctx.api.getBuildCost(p.city, card) <= p.gold + ctx.api.getResourceGold(p.city, ctx.setup.rules))) {
                const wizard = target.role === "3_2";
                const prior = wizard ? share : 1 - share;
                const adjusted = Math.max(prior, 0.5);
                share = wizard ? adjusted : 1 - adjusted;
            }
        }
        if (pick) {
            target.alternative = pick.alternative;
            target.beforeReply = pick.chance ? share * (pick.first / pick.chance) : 0;
        }
        if (protectedRole(target.role) && !(bandit && ctx.api.canBanditMark(room, target.role))) continue;
        if (witch || blackmail || magistrate || ctx.duel || ctx.trio) {
            const chance = (target.chance ?? 0) + share;
            target.chance = chance > 1 - 1e-12 ? 1 : chance;
        }
        if ((witch && ctx.scenario) || (ctx.trio && !blackmail)) (target.holders ??= []).push({slot: p.slot, share});
        if (!share) continue;
        const stock = Math.max(0, p.gold - 3);
        const pot = target.role === "9_3" ? room.tax : 0;
        let consequence = theft ? p.gold : 1 + (stock + pot) * 0.7 + (finish ? 4 : 0);
        if (pick && !room.buildingBan && buildLimit(target.role) > 0 && !characterRules(target.role).refund) {
            // A hit denies a construction even with no color income.
            // For the Alchemist the same payment is in deniedGold
            const threat = p.cards ? Math.min(4, p.gold + ctx.api.getResourceGold(p.city, ctx.setup.rules) + income({...ctx, me: p}, target.role)) : 0;
            consequence += threat;
            if (p.left <= 2 && ["7_1", "7_3"].includes(target.role)) consequence += 4;
        }
        if (pick && target.role === "2_2") {
            // With rank two under our control the other opposing role
            // is the only victim. A miss can instead expose our own purse
            consequence += Math.min(3, Math.floor(ctx.me.gold / 2) + Math.floor((p.gold + ctx.api.getResourceGold(p.city, ctx.setup.rules)) / 2));
        }
        if (pick && target.role === "3_2" && !room.buildingBan && ctx.me.cards) {
            // Losing an affordable district is a swing in both directions
            // when the Wizard's only opponent is the Witch herself
            const cash = p.gold + ctx.api.getResourceGold(p.city, ctx.setup.rules);
            const loss = Math.max(0, ...player.hand.map(card => card.type !== "secret_vault" &&
                ctx.api.getBuildCost(p.city, card) <= cash ? card.cost : 0));
            if (duelAttack && loss > 0 && p.gold >= 2) {
                target.doubleBuild = wizardDouble(ctx, p, cash);
                consequence += 5 * target.doubleBuild;
            }
            target.exposed = loss;
            // An affordable double build is already priced above. One
            // stolen card need not strand a full hand of alternatives
            const backup = ctx.me.cards >= 3 && ctx.player.hand.filter(card =>
                canAdd(ctx, card, null) && ctx.api.getBuildCost(ctx.me.city, card) <= ctx.me.gold +
                    ctx.api.getResourceGold(ctx.me.city, ctx.setup.rules)).length >= 2;
            consequence += (backup && !p.ready ? loss * 0.5 : loss) + Math.min(3, p.cards);
        }
        if (pick && p.ready && finish && !room.buildingBan && !ctx.final) {
            const {firstCity, otherCities} = ctx.setup.rules.bonuses;
            const tempo = firstCity + Math.max(0, firstCity - otherCities);
            consequence += tempo * target.beforeReply / share;
        }
        const response = ctx.outlook?.[p.slot]?.[target.role];
        if (player.action === "magistrate-action" && response) {
            consequence = response.build + response.finish * ctx.setup.rules.bonuses.firstCity;
        } else if (!theft && !room.buildingBan && response && ctx.closest <= 2 && (p.left <= 2 || p.slot === ctx.threatSlot)) {
            // Remove the turn the opponent could really play, including
            // draws when the visible hand is empty and the bonus for a finish
            const pressure = Math.max(0, p.points + response.gain - ctx.me.points);
            const stakes = response.gain + Math.min(4, pressure) + 4 * response.finish;
            consequence = 0.35 * consequence + 0.65 * stakes;
        }
        if (witch && room.buildingBan && ctx.outlook) {
            // Coins remain with the victim and cannot pay for a build.
            // Count only the action actually prevented on this branch
            const plan = ctx.outlook[p.slot]?.[target.role];
            if (plan && target.role !== "9_2") consequence = target.role === "2_2" ?
                (ctx.scenario.capturedBribes ?? 0) : plan.ability;
        }
        if (witch && room.roundNumber === 1 && !ctx.final && !p.city.length && !room.buildingBan &&
            buildLimit(target.role) > 0 && p.cards)
            consequence += ctx.weights.firstDistrict;
        if (duelAttack) {
            const impact = disruption(ctx, p, target.role);
            if (player.action === "assassin-action") consequence += 2 + impact;
            if (witch) consequence += 0.65 * impact;
            // With an empty hand the Collector can recover two builds
            // for the round. A Warlord facing our Bishop has no raid
            if (witch && !room.buildingBan && !p.cards && p.left <= 2) {
                if (target.role === "7_4") consequence += 4;
                if (target.role === "8_1" && player.character.includes("5_1")) consequence *= 0.65;
            }
            if (witch && target.role === "5_1" && player.character.includes("8_1") &&
                !room.buildingBan && p.left <= 2 && p.city.length && !ctx.final) {
                // Taking the Bishop opens the city to a later raid
                const budget = ctx.me.gold + ctx.api.getResourceGold(ctx.me.city, ctx.setup.rules) + income(ctx, "8_1");
                const damage = Math.max(0, ...siegeTargets(ctx, p, true).filter(t => t.payment <= budget)
                    .map(t => t.points));
                consequence += 1.5 * damage;
            }
            if (player.action === "magistrate-action") {
                const prize = warrantYield(ctx, p, target.role);
                // Repeatedly marking the early Spy encourages saving
                // both his gold and his cards for a later character
                const baseline = target.role === "2_3" && room.roundNumber > 1 ? 0.58 : 1;
                const deferred = ctx.duel?.avoidedWarrants?.includes(target.role) && !p.ready &&
                    !room.buildingBan && target.role[0] < "7";
                const willingness = deferred ? baseline * 0.5 : baseline;
                consequence = 0.2 + prize * willingness + (target.closingPrize ?? 0);
                target.prize = prize;
            }
        }
        let bluff;
        if (blackmail) {
            // Only the ordinary resource is taken before the response.
            // Forecast cash exposed, without assuming the victim will pay.
            const goldIfCoins = p.gold + ctx.api.getResourceGold(p.city, ctx.setup.rules);
            const needsCoins = p.cards > 0 && p.gold < 3;
            const noDraw = !room.districtDeckCount && !room.districtDiscardCount;
            const coins = noDraw ? 1 : needsCoins ? 0.5 : 0;
            const stake = coins * goldIfCoins + (1 - coins) * p.gold;
            // Round the fee in each outcome before averaging. With one
            // coin the victim can pay for free instead of risking it.
            const fee = coins * Math.floor(goldIfCoins / 2) + (1 - coins) * Math.floor(p.gold / 2);
            consequence = (stake + fee) / 2;
            const pressure = (coins ? coins * blackmailPressure(ctx, p, target.role, goldIfCoins) : 0)
                + (coins < 1 ? (1 - coins) * blackmailPressure(ctx, p, target.role, p.gold) : 0);
            bluff = fee + pressure;
            target.pressure = (target.pressure ?? 0) + share * pressure;
            target.goldAtRisk = (target.goldAtRisk ?? 0) + share * stake;
            target.fee = (target.fee ?? 0) + share * fee;
            (target.holders ??= []).push({slot: p.slot, share, gold: p.gold, goldIfCoins});
        }
        const leader = front == null ? p.slot === ctx.threatSlot : p.points === front;
        const advanced = !theft && (ctx.delay || ctx.me.ready) && p.left <= 2 && p.cards > 0;
        const priority = leader ? (advanced ? 2.2 : 1.6) : 1;
        const loss = consequence * priority;
        const defense = protect && target.role === "3_1" ? protect(p) : 0;
        if (protect && target.role === "3_1")
            target.handProtection = (target.handProtection ?? 0) + share * defense;
        const focus = p.slot === ctx.threatSlot ? 1 + ctx.weights.leaderPressure : 1;
        if (blackmail) target.bluffScore = (target.bluffScore ?? 0) + share * bluff * priority * focus;
        if (witch && ctx.players === 2) target.deniedGold = deniedGold(ctx, p, target.role);
        const contribution = share * (loss * focus + defense + (target.deniedGold ?? 0));
        if (magistrate && share > 0)
            (target.holders ??= []).push({slot: p.slot, share, contribution, ready: p.ready});
        target.score += contribution;
        if (contribution > target.strongest) {
            target.strongest = contribution;
            target.likelySlot = p.slot;
        }
    }
    // Cycle exact ties across rounds instead of systematically taking the lowest rank.
    const offset = (room.roundNumber + ctx.slot) % Math.max(weights.length, 1);
    // A Witch must name a role. Even penniless targets of blackmail can
    // collect gold before answering, so retain legal fallback targets.
    const needTargets = witch || blackmail || bandit;
    const legal = weights.slice(offset).concat(weights.slice(0, offset))
        .filter(t => bandit ? ctx.api.canBanditMark(room, t.role) : !protectedRole(t.role));
    const ranked = legal
        .filter(t => t.score > 0 || needTargets && t.chance > 0)
        .sort((a, b) => b.score - a.score);
    // A lone possible victim still needs a second, legal bluff. Never
    // promote a filler to the genuine token or forecast any income from it
    const required = player.action === "magistrate-action" && ranked.length ? 3 :
        blackmail && ranked.length ? 2 : witch && !forecastWitch ? 1 : 0;
    if (ranked.length < required)
        ranked.push(...legal.filter(t => !ranked.includes(t)).slice(0, required - ranked.length));
    if (magistrate && ranked.length >= 3 && !room.buildingBan)
        return preferBuilder(placeWarrants(ctx, ranked));
    if (contestedDraft(ctx) && player.action === "magistrate-action" && ranked.length >= 3 &&
        room.roundNumber > 2 && ctx.closest > 1 &&
        ranked[1].score >= ranked[0].score * 0.87 && privateDraw(ctx) < 0.35)
        ranked.splice(0, 2, ranked[1], ranked[0]);
    if (player.action === "magistrate-action") return preferBuilder(ranked);
    // The bluff cannot collect a full purse, even after a refusal.
    if (blackmail && ranked.length > 1) {
        const options = [ranked[0], ...ranked.slice(1).sort((a, b) => (b.bluffScore ?? 0) - (a.bluffScore ?? 0))];
        // An observer reconstructing public incentives has no private draw
        return draft ? varyThreat(ctx, options) : options;
    }
    return witch && !forecastWitch ? possessionOptions(ctx, ranked) : ranked;
}

function preferBuilder(ranked) {
    const builder = t => buildLimit(t.role) > 0;
    const real = ranked.find(t => builder(t) && t.chance > 0) ?? ranked.find(builder);
    return real && real !== ranked[0] ? [real, ...ranked.filter(t => t !== real)] : ranked;
}

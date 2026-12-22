import {buildLimit, canAdd, cardValue, context, deckEstimate, setupLoss, usableCards} from "./position.mjs";
import {crownInvestment, districtOptions, plan, projectedScore} from "./plans.mjs";
import {characterProfile, characterRules, nextBlackmailRisk, possibleRoles, tableFactors, threatsToPlan} from "./characters.mjs";
import {effectiveDraw, goldUtility, income, magicianExchange, resourcePlan, roleDraw} from "./economy.mjs";
import {diplomatOptions} from "./diplomat.mjs";
import {emperorChoice} from "./emperor.mjs";
import {createForecast} from "./forecast.mjs";
import {districtCard, drawSample} from "./draw.mjs";

export function restoration(ctx) {
    const {api, setup, me, player, room} = ctx;
    let best;
    for (const {index: handIndex, card, copy} of districtOptions(ctx, player.hand)) {
        me.city.forEach((out, index) => {
            if (api.getRestorationReason(me.city, index, player.hand[handIndex], setup.rules,
                room.buildingBan, player.shamanForbiddenKind, card)) return;
            const score = projectedScore(ctx, me.city.with(index, card), player.hand.with(handIndex, out), me.gold);
            const gain = score.total - me.points;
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
    const budget = (build?.gold ?? me.gold + income + (resource === "coins" ? 2 : 0)) + extra;
    const exposed = (p, gold, urgent) => p.city.flatMap((card, index) => {
        if (!p.left || api.getKeepProtection(p.city, index)) return [];
        const cost = card.cost + Number(card.decoration || 0) - 1 + api.getGreatWallCount(p.city);
        return cost <= gold && (urgent || card.type !== "old_chest") ? [index] : [];
    });
    // Taking the only Warlord also keeps rivals from breaking our engine.
    const richest = Math.max(...rivals.map(p => p.gold + 2 + military(p.city)));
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
        case "1_3": case "1_4": return disrupt;
        case "2_1": return windfall(ctx, build, Math.min(4, richest * 0.55));
        case "2_2": {
            if (room.phase !== 1 || !ctx.player.choose?.includes(role)) return Math.min(3, richest * 0.4);
            const draft = {offers: ctx.player.choose, before: ctx.pickOrder.slice(0, ctx.draftPosition),
                lastPickSlot: ctx.lastPickSlot};
            const [real, bluff] = targets({...ctx, player: {...ctx.player, action: "blackmailer-action"}}, draft, true);
            // The first victim may pay or lose their purse. Only a payment
            // earns anything from the second token.
            const receipts = ((real?.goldAtRisk ?? 0) + (real?.fee ?? 0) + (bluff?.fee ?? 0)) / 2;
            return receipts * (1 + 1 / rivals.length);
        }
        case "2_3": return Math.min(3, longest * 0.25) * draw;
        case "2_4": return Math.min(2, richest * 0.25 + longest * 0.25);
        case "3_1": return magicianExchange(ctx, build?.hand)?.value ?? 0;
        case "3_2": return longest ? draw + (me.gold >= 4 ? 1 : 0) : 0;
        case "3_3": return Math.min(3, rivals.filter(p => p.cards).length) * 0.45;
        // The crown grants access to a safer pick. It has no fixed gold price.
        case "4_1": case "4_3": return ctx.incomeWeight * (me.ready || delay ? 1.4 : 0.6);
        case "5_1": return me.ready ? 1.5 : 0.4;
        case "5_2": return Number(richest > me.gold) + (rich ? 0.6 : 0);
        case "5_3": return build?.first.event === "cardinal-sell" ? 1 : 0;
        case "6_1": case "6_4": return 0; // Automatic gold is included with income.
        case "6_2": return (build?.refund ?? 0) * ctx.incomeWeight;
        case "7_1": case "7_4": {
            const spare = usableCards(ctx, role).length - (build?.builds.length ?? 0);
            const cashPoor = me.gold < 2 && (build?.builds.length ?? 0) < 2;
            return drawCount * draw / (1 + (cashPoor ? Math.max(0, spare - 1) * 0.5 : 0));
        }
        case "7_2": return Math.max(4, drawCount * draw) * ctx.incomeWeight -
            (me.gold >= 5 ? nextBlackmailRisk(ctx, me.gold) : 0);
        case "7_3": return drawCount * draw;
        case "8_1": return warlordValue(ctx, build, resource);
        case "8_3": case "8_4": return rivals.some(p => p.city.length) ? disrupt : 0;
        case "9_2": {
            const forecast = ctx.forecast?.(role, me);
            return forecast && ctx.setup.characters[3] === "4_2" ? 3 * forecast.emperor.neighborChance :
                rich ? 1.5 : 6 / players;
        }
        case "9_4": return (restoration(ctx)?.gain ?? 0) / (1 + 0.25 * multiBuild.length);
        default: return 0;
    }
}

function strategyValue(ctx, role, resources, drawCount, ability, build, possessed) {
    const {weights, me, api} = ctx;
    let value = 0;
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
    const factors = tableFactors(ctx, profile);
    // Payers are already counted in the forecast. Don't scale their coins
    // again by the size of the table.
    if (role === "9_3") factors.size = 1;
    const drawCount = roleDraw(ctx, role);
    const color = profile.color ? api.getColorIncome(me.city, profile.color) : 0;
    const coins = income(ctx, role);
    const resources = coins + (profile.startGold ?? 0) + tax;
    const budget = me.gold + resources;
    const flexible = profile.income === "mixed";
    const limit = buildLimit(role);
    const options = possessed ? {
        build: plan(ctx, budget, role, limit, 0, {budgetedIncome: coins}), resourceValue: 0
    } : resourcePlan(ctx, {role, limit, budget, extraCards: flexible ? 0 : drawCount});
    const {build, resource, resourceValue, parkCards} = options;
    const cash = resource === "coins" ? 2 + api.countDistricts(me.city, "gold_mine") : 0;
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
        crownInvestment(ctx, role, budget + 2 + api.countDistricts(me.city, "gold_mine"));
    const goldValue = goldUtility(ctx, resources, role, resource === "coins" && !drawCount && !parkCards ? build : null);
    const utility = (role === "9_3" ? windfall(ctx, build, goldValue) : goldValue) +
        (profile.income === "cards" ? drawCount * draw : profile.income === "points" ? color : 0);
    const keepsCrown = possessed && ["4_1", "4_3"].includes(role);
    const crown = role === "4_2" ? emperorChoice(ctx, {budget: budget + cash, limit}) : undefined;
    let exchange;
    if (role === "8_2" && !build?.wins && me.city.length) {
        exchange = diplomatOptions({...ctx, me: {...me, gold: me.gold + cash},
            room: {...ctx.room, phase: 2, currentCharacter: role, incomeAction: true, tookResource: true, buildDistricts: limit}});
    }
    const ability = keepsCrown ? 0 : crown?.score ?? exchange?.score ?? abilityValue(ctx, role, build, draw, drawCount, resource);
    // The table changes the value of access to the role, never the actual budget.
    const benefit = (utility + ability) * factors.size * factors.color;
    const upside = benefit + resourceValue + (build?.priority ?? 0) + (saving?.value ?? 0);
    const strategy = strategyValue(ctx, role, resources, drawCount, ability, build, possessed);
    return {...options, factors, profile, resources, utility, drawCount, ability, saving, upside, strategy, exchange, crown, deck};
}

function evaluateRole(ctx, role, index, tax = 0) {
    const {player, me} = ctx;
    const possible = possibleRoles(ctx);
    const rank = Number(role[0]);
    const {build, resource, resourceValue, nextRoundRisk, parkCards, finish, finishOdds, growth, upgrade, factors, profile,
        resources, utility, drawCount, ability, saving, upside, strategy, exchange, crown, forecast, estimate, deck} = turnValue(ctx, role, tax);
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
    const pass = witchPass(ctx, role, possible);
    const priorWitch = earlierWitch(ctx, role, possible);
    const witch = pass ?? priorWitch;
    const lostTurn = Math.max(0, upside - resourceValue + strategy + search);
    const exposure = threatsToPlan(ctx, role, possible, build, upside, witch && {chance: witch.risk, lostTurn}, resource);
    const urgency = me.ready && build ? (9 - rank) * 0.2 : 0;
    const secureUpgrade = ctx.firstPick && exposure.safe && build?.first.event === "framework-action" &&
        !ctx.final ? Math.max(0, build.priority) * 0.65 : 0;
    let secureBuild = ctx.firstPick && exposure.safe && me.gold >= 3 && !ctx.final &&
        build?.first.event === "build" && player.hand[build.first.args[0]].cost >= 5
        ? build.priority * 0.5 : 0;
    // If only the Wizard can interfere, one theft leaves all other cards
    // available. Protect the advantage over that fallback, not its full value.
    if (secureBuild && role === "3_2") {
        const hand = player.hand.filter((_, i) => i !== build.first.args[0]);
        const cash = resource === "coins" ? 2 + ctx.api.countDistricts(me.city, "gold_mine") : 0;
        const backup = plan({...ctx, player: {...player, hand}}, me.gold + cash, role, 1, cash);
        secureBuild = Math.max(0, build.priority - (backup?.priority ?? 0)) * 0.5;
    }
    const score = upside - exposure.risk * ctx.weights.roleRisk + urgency + secureUpgrade + secureBuild + search +
        strategy + (pass?.help ?? 0) - (fallback?.loss ?? 0);
    const safeFinish = exposure.safe && !!build?.wins && (!fallback || fallback.wins);
    const safeSearch = exposure.safe && !!finish && ctx.firstPick && possible.includes("1_1");
    return {role, index, score, safeFinish, safeSearch, finish, finishOdds, growth, resources, utility, resource, drawCount, ability, secureUpgrade, factors, type: profile.type, ...exposure,
        handCard: cardValue(ctx, "hand", role), nextRoundRisk, parkCards, saveFor: saving?.type,
        secureBuild, taxes: build?.taxes ?? 0, extraIncome: build?.extraIncome ?? 0,
        builds: build?.builds ?? [], upgrade, witchPass: pass, priorWitch, exchange, crown, forecast, fallback, estimate, deck};
}

// A missing Witch may be in the face-down discard. Estimate her incentive
// from the possible holders' public cities and budgets after taking gold.
// She chooses a role, so even a poor player can lose a profitable Alchemist.
function earlierWitch(ctx, role, possible) {
    const {api, player, players, draftPosition, pickOrder, room, rivals} = ctx;
    if (player.action !== "choose" || players < 4 || !draftPosition || !possible.includes("1_2") ||
        player.choose.includes("1_2") || ctx.setup.districts.unique.theater) return;
    const missing = possible.filter(id => !player.choose.includes(id));
    const taken = Math.min(1, draftPosition / missing.length);
    const targets = possible.filter(id => id !== "1_2");
    let total = 0, exposure = 0;
    const holders = [];
    for (const [index, slot] of pickOrder.slice(0, draftPosition).entries()) {
        const p = rivals.find(other => other.slot === slot);
        // A hand allows a gold resource. Otherwise drawing the first
        // district and taking two gold are mutually exclusive.
        const budget = p.gold + (p.cards ? 2 + api.countDistricts(p.city, "gold_mine") : 0);
        const refund = room.buildingBan ? 0 : Math.min(6, budget) * Math.min(1, p.cards / 3);
        const interest = id => 1 + (characterRules(id).refund ? refund : income(ctx, id, p.city));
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

// Passing the Witch only exposes the part of the turn after the resource.
// The 50% prior is for a visible finisher, not an observed win statistic.
function witchPass(ctx, role, possible) {
    const {me, player, players, draftPosition, pickOrder, room, rivals} = ctx;
    if (role === "1_2" || player.action !== "choose" || !player.choose.includes("1_2") ||
        !possible.includes("1_2") || players < 4 || draftPosition === players - 1) return;
    const later = players - draftPosition - 1;
    const returns = room.characterInGame.length === players + 1;
    const pool = player.choose.length - 1 + Number(returns);
    const taken = Math.min(1, later / pool);
    const exposed = me.ready || me.canFinish || ctx.gap < -4;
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

function capturedTurn(ctx, role) {
    const room = {...ctx.room, currentCharacter: role, tookResource: true,
        incomeAction: !!characterProfile(role).color, buildDistricts: buildLimit(role)};
    const acting = {...ctx, room, awaitingPossession: true};
    const result = turnValue(acting, role, role === "9_3" ? room.tax : 0, true);
    // Rank two cannot target an enchanted character. A hand attack from
    // rank three can still intervene before a late possession.
    const third = possibleRoles(ctx).filter(id => id[0] === "3");
    const risk = threatsToPlan(acting, role, third, result.build, result.upside).risk;
    return {value: Math.max(0, result.upside + result.strategy - ctx.weights.roleRisk * risk),
        builds: result.build?.builds ?? [], wins: !!result.build?.wins, income: result.resources};
}

export function witchResource(ctx, draft) {
    const {api, me, room} = ctx;
    const ordinary = resourcePlan(ctx, {role: "1_2", limit: -1, budget: me.gold});
    const offers = targets(ctx, draft, false, true);
    const coins = 2 + api.countDistricts(me.city, "gold_mine");
    // Compare the two resource choices before committing to a target.
    // A card's identity becomes available only after the actual draw.
    const cash = {...ctx, me: {...me, gold: me.gold + coins}};
    const funded = possessionOptions(cash, offers)[0];
    const drawn = room.districtDeckCount + room.districtDiscardCount ? possessionOptions(ctx, offers)[0] : null;
    const coinValue = ordinary.coinValue + (funded?.score ?? 0);
    const draw = ordinary.draw + (drawn?.score ?? 0);
    const cards = drawn && draw > coinValue;
    return {resource: cards ? "card" : "coins", draw, coinValue, forecast: ordinary.forecasts?.[cards ? "card" : "coins"],
        possession: cards ? drawn : funded, score: cards ? draw : coinValue};
}

function possessionOptions(ctx, offers) {
    return offers.map(target => {
        if (!target.chance) return target;
        const turn = capturedTurn(ctx, target.role);
        const score = target.score + target.chance * turn.value;
        return {...target, turn, score, denial: target.score};
    }).sort((a, b) => b.score - a.score);
}

function rankWitch(ctx, index) {
    const base = evaluateRole(ctx, "1_2", index);
    const draft = {offers: ctx.player.choose, before: ctx.pickOrder.slice(0, ctx.draftPosition),
        lastPickSlot: ctx.lastPickSlot};
    const {resource, possession, score, forecast} = witchResource(ctx, draft);
    // A conditional win belongs to the borrowed turn, not to safeFinish.
    return {...base, resource, possession, score, forecast, ability: possession?.score ?? 0};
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

export function rankRoles(base) {
    const {api, player} = base;
    const last = base.lastPickSlot === base.slot && player.action === "choose" && player.choose.length === 2;
    return player.choose.map((role, index) => {
        // The penultimate player also sees two cards but still passes one.
        // Only the final chooser can remove the alternative from this round.
        const seat = last ? context(api, {...base, unusedRole: player.choose[1 - index]}) : base;
        const ctx = withForecast(seat, role, {offers: player.choose,
            before: seat.pickOrder.slice(0, seat.draftPosition), lastPickSlot: seat.lastPickSlot});
        if (role === "1_2") return rankWitch(ctx, index);
        return role === "9_3" ? rankCollector(ctx, role, index) : evaluateRole(ctx, role, index);
    // Income and disruption are secondary to finishing ahead on the earliest
    // possible role. Do not turn that preference into another finite weight.
    }).sort((a, b) => Number(b.safeFinish) - Number(a.safeFinish) ||
        Number(b.safeSearch) - Number(a.safeSearch) ||
        (base.weights.safety && Number(a.risk > 0) - Number(b.risk > 0)) || b.score - a.score);
}

// At our draft pick the other roles may already be held or still be on
// offer. During play replace these guesses with revealed seats and balances.
export function withForecast(ctx, role, draft) {
    const {room, player} = ctx;
    if (!role || role === "0" || player.action === "discard") return ctx;
    const selecting = room.phase === 1;
    const blocked = new Set([role, ...room.characterFace, ...player.character,
        ...Object.values(room.playerCharacter).flat(), ctx.unusedRole]);
    const choices = room.characterInGame.filter(id => !blocked.has(id) &&
        (selecting || id > role || id === room.assassined)).map(role => ({role}));
    const transfers = choices.some(t => t.role === "4_2" || t.role === "5_2" && t.role !== room.assassined);
    if (!transfers && !(selecting && choices.some(t => t.role === "2_2"))) return ctx;
    const rows = [...roleAssignments(ctx, draft, choices, true)];
    const blackmailerChance = Math.min(1, rows.reduce((sum, row) =>
        sum + (row.target.role === "2_2" ? row.share : 0), 0));
    return {...ctx, blackmailerChance, forecast: transfers ? createForecast(ctx, role, rows) : undefined};
}

// A cash-rich player can take cards as their ordinary resource. Estimate
// the best affordable refund among the visible number of draw options.
function drawnRefund(ctx, p) {
    const {api} = ctx;
    const pool = drawSample(ctx, api.getResourceCardCount(p.city));
    const prices = [];
    for (const [type, count] of Object.entries(pool.counts)) {
        if (!count) continue;
        const card = districtCard(api, type);
        const price = api.getBuildCost(p.city, card);
        if (price <= p.gold && canAdd(ctx, card, "6_2", p.city))
            prices.push({type, price, count});
    }
    let hits = 0, chance = 0, refund = 0;
    const types = new Set();
    for (const {type, price, count} of prices.sort((a, b) => b.price - a.price)) {
        types.add(type);
        hits += count;
        const cumulative = pool.chance(types, hits);
        refund += (cumulative - chance) * price;
        chance = cumulative;
    }
    return refund;
}

// Predict a choice from the owner's public resources. A role which could
// finish the city matters only when this particular player can use it.
function targetInterest(ctx, p, role) {
    const {api, room, me, rivals} = ctx;
    const kind = characterProfile(role).color;
    const colorIncome = kind ? api.getColorIncome(p.city, kind) : 0;
    const budget = p.gold + 2 + colorIncome;
    const builds = Math.min(buildLimit(role), p.cards, Math.floor(budget / 2));
    const finish = p.left > 0 && p.left <= builds;
    // A player with no cards can take the card resource and pay for the
    // resulting district from role income alone. The two coins are exclusive.
    const trade = characterRules(role).startGold ?? 0;
    const fundsDraw = !p.cards && !room.buildingBan && room.districtDeckCount + room.districtDiscardCount > 0 &&
        p.gold + trade + income({...ctx, me: p}, role) >= 2;
    const needGold = p.gold < 3 && (p.cards > 0 || fundsDraw);
    const needCards = p.cards <= 1 && p.gold >= 3;
    const opponents = [me, ...rivals.filter(other => other !== p)];
    let interest = 1 + Math.min(colorIncome, 3) * (needGold ? 1 : 0.4);
    // A known district can be built before taking income. A Framework
    // makes even a costly matching color a realistic play.
    if (kind && p.known.length) {
        const matching = p.known.filter(type => api.districts[type].type === kind &&
            (p.frameworkGain || api.districts[type].cost <= p.gold + 2) &&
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
            else if (fundsDraw) interest += drawnRefund(ctx, p);
            break;
        case "6_1": if (needGold) interest += 0.8; break;
        case "7_1":
            interest += Math.max(0, builds - 1) * 1.4 + (needCards ? 1.4 : 0);
            break;
        case "7_2": {
            // The Navigator forfeits construction. A funded hand has
            // little reason to wait for another four cards or coins.
            const cash = p.gold + 2 + api.countDistricts(p.city, "gold_mine");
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
        case "8_1":
            if (opponents.some(other => other.ready)) interest += 2;
            break;
        case "9_3": interest += Math.min(3, room.tax * 0.5); break;
    }
    return {interest: interest + (finish ? 2 : 0), finish};
}

// The Assassin acts before the Magician. Estimate how many cards will still
// be exposed after our own planned construction and a possible build by Mage.
function handProtection(ctx) {
    const {me, room, rivals, api} = ctx;
    const {resource, build} = resourcePlan(ctx);
    const drawn = !room.tookResource && resource === "card"
        ? (api.countDistricts(me.city, "library") ? api.getResourceCardCount(me.city) : 1) : 0;
    const count = (build?.hand.length ?? me.cards) + drawn;
    return mage => {
        const others = rivals.filter(p => p !== mage);
        if (count < 2 || others.some(p => p.cards > count)) return 0;
        const tied = others.filter(p => p.cards === count).length;
        const afterBuild = Math.max(0, mage.cards - (room.buildingBan ? 0 : 0.5));
        return Math.max(0, count - afterBuild) * ctx.weights.handProtection / (1 + tied);
    };
}

// In a single-pick draft, a role can belong to at most one opponent.
// Count only assignments consistent with what this seat saw at draft.
function distinctAssignments(rows) {
    const selected = [];
    function visit(index, used, weight) {
        if (index === rows.length) {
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

function* roleAssignments(ctx, draft, weights, jointDraft) {
    const {room, rivals} = ctx;
    const singlePick = ctx.players >= 4 && !ctx.setup.districts.unique.theater;
    const hiddenReturns = room.characterInGame.length === ctx.players + 1;
    const rows = [];
    for (const p of rivals) {
        const revealed = room.playerCharacter[p.slot];
        if (revealed.length && !revealed.includes(0)) continue;
        const before = draft?.before.includes(p.slot);
        const choices = [];
        for (const target of weights) {
            if (target.role === ctx.unusedRole) continue;
            const conflict = draft && draft.offers.includes(target.role) === before;
            const returned = hiddenReturns && !before && draft?.lastPickSlot === p.slot;
            if (conflict && singlePick && !returned) continue;
            const {interest, finish} = targetInterest(ctx, p, target.role);
            choices.push({target, weight: interest * (conflict && !returned ? 0.15 : 1), mass: 0, finish});
        }
        rows.push({p, choices});
    }
    if (singlePick && jointDraft) distinctAssignments(rows);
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
    const unavailable = new Set([...room.characterFace, ...player.character, ...Object.values(room.playerCharacter).flat()]);
    const choices = room.characterInGame.filter(role => !unavailable.has(role) &&
        (role > room.currentCharacter || role === room.assassined)).map(role => ({role}));
    for (const {p, target: {role}, share} of roleAssignments(ctx, draft, choices, true)) {
        if (share && role !== room.assassined && role !== room.witched && buildLimit(role) > 0)
            yield {p, role, share};
    }
}

export function targets(ctx, draft, theft, forecastWitch = false) {
    const {room, player, rivals} = ctx;
    const witch = forecastWitch || player.action === "witch-action";
    const blackmail = player.action === "blackmailer-action";
    // A protected role can still account for an unrevealed seat. Remove
    // it from the legal targets only after considering the draft.
    const protectedRole = role => role === room.assassined || role === room.witched;
    const candidates = room.characterInGame.slice(theft ? 2 : 1).filter(role =>
        !room.characterFace.includes(role) && !player.character.includes(role));
    const protect = player.action === "assassin-action" && candidates.includes("3_1") && !ctx.final
        ? handProtection(ctx) : null;
    const weights = candidates.map(role => ({role, score: 0, strongest: 0}));
    const front = !theft && ctx.me.ready ? Math.max(...rivals.map(p => p.points)) : null;
    const joint = draft && (witch || player.action === "assassin-action" || blackmail);
    for (const {p, target, share, finish} of roleAssignments(ctx, draft, weights, joint)) {
        if (protectedRole(target.role)) continue;
        if (witch || blackmail) target.chance = Math.min(1, (target.chance ?? 0) + share);
        const stock = Math.max(0, p.gold - 3);
        const pot = target.role === "9_3" ? room.tax : 0;
        let consequence = theft ? p.gold : 1 + (stock + pot) * 0.7 + (finish ? 4 : 0);
        if (blackmail) {
            // Only the ordinary resource is taken before the response.
            // Forecast cash exposed, without assuming the victim will pay.
            const goldIfCoins = p.gold + 2 + ctx.api.countDistricts(p.city, "gold_mine");
            const needsCoins = p.cards > 0 && p.gold < 3;
            const noDraw = !room.districtDeckCount && !room.districtDiscardCount;
            const coins = noDraw ? 1 : needsCoins ? 0.5 : 0;
            const stake = coins * goldIfCoins + (1 - coins) * p.gold;
            // Round the fee in each outcome before averaging. With one
            // coin the victim can pay for free instead of risking it.
            const fee = coins * Math.floor(goldIfCoins / 2) + (1 - coins) * Math.floor(p.gold / 2);
            consequence = (stake + fee) / 2;
            target.goldAtRisk = (target.goldAtRisk ?? 0) + share * stake;
            target.fee = (target.fee ?? 0) + share * fee;
            (target.holders ??= []).push({slot: p.slot, share, gold: p.gold, goldIfCoins});
        }
        const leader = front == null ? p.slot === ctx.threatSlot : p.points === front;
        const advanced = !theft && (ctx.delay || ctx.me.ready) && p.left <= 2 && p.cards > 0;
        const loss = consequence * (leader ? (advanced ? 2.2 : 1.6) : 1);
        const defense = protect && target.role === "3_1" ? protect(p) : 0;
        if (protect && target.role === "3_1")
            target.handProtection = (target.handProtection ?? 0) + share * defense;
        const focus = p.slot === ctx.threatSlot ? 1 + ctx.weights.leaderPressure : 1;
        const contribution = share * (loss * focus + defense);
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
    const needTargets = witch || blackmail;
    const ranked = weights.slice(offset).concat(weights.slice(0, offset))
        .filter(t => !protectedRole(t.role) && (t.score > 0 || (needTargets && t.role !== ctx.unusedRole)))
        .sort((a, b) => b.score - a.score);
    return witch && !forecastWitch ? possessionOptions(ctx, ranked) : ranked;
}

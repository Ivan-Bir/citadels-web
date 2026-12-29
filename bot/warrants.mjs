import {buildLimit, characterRules} from "./characters.mjs";
import {changedStanding, compareStanding, publicStanding} from "./standings.mjs";
import {openingValue} from "./opening.mjs";
import {theaterValue} from "./production.mjs";
import {privateDraw} from "./bluff.mjs";

import {firstBuildMarked} from "./observations.mjs";
export {firstBuildMarked};

export function pendingWarrant(ctx, role) {
    const {room, rivals, me} = ctx;
    if (!firstBuildMarked(room, role)) return;
    const holder = rivals.find(p => room.playerCharacter[p.slot].includes("1_3"));
    if (!holder) return;
    let prior = warrantChance(ctx, role, room.magistrated, me.ready);
    // Saving the Spy's windfall is cheaper when our own second
    // character can still build before the next draft
    if (ctx.players === 2 && role === "2_3" && !me.ready && holder.left > 2 &&
        ctx.player.character.some(id => id > role && buildLimit(id) > 0) && prior > 0.5)
        prior = Math.max(prior, 0.75);
    if(ctx.fiveSeat&&!ctx.final&&ctx.closest>1){
        if(["2_3","4_2","3_1"].includes(role))prior=Math.max(prior,.54)
        if(["6_4","5_3"].includes(role))prior=Math.min(prior,.23)
    }
    const chance = prior && learnedChance(ctx, holder.slot, role, prior);
    if (chance) return {holder, chance};
}

// The Magistrate chose the original triple, before any tokens disappeared
// Keep the public estimate as a prior so a switch of target is still plausible
function learnedChance({room, warrantHistory, players}, owner, role, prior) {
    const captures = warrantHistory?.[owner]?.captures;
    if (!captures) return prior;
    const announcement = room.roleHistory?.["1_3"];
    const issued = announcement?.round === room.roundNumber
        ? announcement.actions.find(a => a.type === "warrants")?.roles : null;
    const marks = issued ?? room.magistrated;
    const base = 1.5;
    let mass = base, hit = mass * prior;
    for (const entry of captures) {
        if (entry.round >= room.roundNumber || !room.magistrated.includes(entry.target)) continue;
        const common = entry.marks.filter(id => marks.includes(id)).length;
        const duel = players === 2;
        if (common < 2 && !duel) continue;
        const weight = duel ? (common >= 2 ? 1.5 : 0.8) : common === 3 ? 1 : 0.5;
        mass += weight;
        if (entry.target === role) hit += weight;
    }
    // One revealed target can be bait for the next round. Increase
    // caution immediately, but require repeated evidence to relax it
    const estimate = hit / mass;
    return mass < base + 2 ? Math.max(prior, estimate) : estimate;
}

function warrantChance(ctx, role, marks, ready) {
    const {room} = ctx;
    // The public order of the tokens is sorted by rank. Estimate which
    // role could plausibly spend the most, retaining a chance of a bluff
    function appeal(id) {
        if (buildLimit(id) < 1) return 0;
        const rule = characterRules(id);
        const bonus = (rule.startGold ?? 0) + (id === "9_3" ? room.tax : 0);
        // Before color income is established, a Spy can add both cards
        // and coins to the ordinary resource even with an empty city
        const openingSpy = id === "2_3" && room.roundNumber === 1 && ctx.setup.starting.gold > 0;
        const rush = openingSpy || id === "3_1" || id === "3_2" || rule.buildLimit > 1;
        let weight = 1 + bonus * (room.roundNumber === 1 ? 2 : 1) + (rush ? 0.6 : 0);
        if (id === "5_4") weight *= 0.65;
        if (ctx.players === 2) {
            // The Spy acts first and can fund a large gift at once
            // A builder with spare slots can test with a cheap card
            if (id === "2_3") weight *= 3.1;
            if (id === "7_1" || id === "4_4") weight *= 0.8;
        }
        if (id === role && ready) weight += 1;
        if (id < role && room.skippedRoles?.[id] === room.roundNumber) weight *= 0.5;
        return weight;
    }
    const sum = marks.reduce((total, id) => total + appeal(id), 0);
    return sum ? 0.9 * appeal(role) / sum + 0.1 / 3 : 0;
}

// The target score already includes the probability of each holder.
// Weight the revenue by that score and the removal of a decoy by the
// probability of exposing a card, even if that card is only worth one
function response(ctx, target, marks) {
    let offer = 0, revenue = 0, delay = 0, mass = 0;
    if (buildLimit(target.role) > 0) {
        const risk = warrantChance(ctx, target.role, marks, false);
        const initial = Math.max(0.12, Math.min(1, 1.3 - 2.4 * risk));
        for (const {slot, share, contribution, ready} of target.holders ?? []) {
            const {builds = 0, passes = 0} = ctx.warrantHistory?.[slot] ?? {};
            // A player one step from closing may have to risk the warrant.
            // Elsewhere a funded pass is only half an observation
            const normal = (3 * initial + builds) / (3 + builds + passes / 2);
            const willing = ready ? 0.7 + 0.3 * normal : normal;
            mass += share;
            offer += share * willing;
            revenue += contribution * willing;
            delay += contribution * (1 - willing) * (ready ? 0.6 : 0.24);
        }
    }
    // Independent fallback predictions (e.g. after a Theater swap)
    // can assign more than one seat to the same role
    const scale = Math.max(1, mass);
    return {offer: offer / scale, revenue: revenue / scale, delay: delay / scale};
}

// Resolve all three ranks in order. A construction under a false token
// removes it and makes the next threat more conspicuous. A successful
// confiscation removes all the remaining tokens
function warrantLine(ctx, line, real) {
    function step(index, marks) {
        if (index === line.length) return 0;
        const target = line[index];
        const {offer, revenue, delay} = response(ctx, target, marks);
        const pass = (1 - offer) * step(index + 1, marks);
        if (target === real) return delay + pass + revenue;
        const cleared = marks.filter(id => id !== target.role);
        return delay + pass + offer * step(index + 1, cleared);
    }
    return step(0, line.map(t => t.role));
}

// Use the private deal to vary close calls reproducibly without touching
// the engine's random stream. A costly second choice gets less weight
function selectWarrant(ctx, options) {
    const best = options[0];
    if (ctx.closest <= 1 || !ctx.player.hand.length || !(best.value > 0)) return best;
    const weights = options.map(o => Math.max(0, o.value / best.value - 0.55));
    let draw = privateDraw(ctx) * weights.reduce((sum, w) => sum + w, 0);
    for (const [i, weight] of weights.entries()) {
        if (draw < weight) return options[i];
        draw -= weight;
    }
    return best;
}

export function placeWarrants(ctx, ranked) {
    const order = [...ranked].sort((a, b) => a.role.localeCompare(b.role));
    let best, priority = -Infinity;
    for (let i = 0; i < order.length - 2; i++) {
        for (let j = i + 1; j < order.length - 1; j++) {
            for (const last of order.slice(j + 1)) {
                const line = [order[i], order[j], last];
                const options = line.filter(t => t.score > 0 && buildLimit(t.role) > 0)
                    .map(real => ({real, value: warrantLine(ctx, line, real), line}))
                    .sort((a, b) => b.value - a.value);
                if (!options.length) continue;
                // Prefer a credible second threat until someone can close
                // the city in one build. Then play the strongest line
                const value = ctx.closest <= 1 ? options[0].value :
                    0.7 * options[0].value + 0.3 * (options[1]?.value ?? 0);
                if (value > priority) {
                    priority = value;
                    best = options;
                }
            }
        }
    }
    if (!best) return ranked;
    const choice = selectWarrant(ctx, best);
    return [{...choice.real, forecastValue: choice.value}, ...choice.line.filter(t => t !== choice.real),
        ...ranked.filter(t => !choice.line.includes(t))];
}

// Charge only the first exposed district, even when scoring a longer line.
// The coins can be refunded. The lost card and the opponent's free building
// cannot. A gold mine is worth extra income for the remaining rounds
export function warrantRisk(ctx, threat, node, card, priority, payment, discard) {
    const {api, setup, room} = ctx;
    const {holder} = threat;
    // Stress-test an expensive opening gift against a Magistrate who
    // deliberately uses the richest role as a decoy
    const expensiveStart = room.roundNumber === 1 && !ctx.final && card.cost >= 5;
    // A guaranteed refund does not replace a valuable district
    // when both cities can still wait a round
    const exposed = ctx.players === 2 && room.currentCharacter === "6_2" && card.cost >= 5 &&
        !ctx.final && ctx.closest > 2 && !room.nextRoundBuildingBan;
    const chance = expensiveStart || exposed ? Math.max(threat.chance, 0.45) : threat.chance;
    if (!api.canAddDistrict(holder.city, card.type, setup.rules, {ignoreLimit: setup.rules.magistrateOverLimit}))
        return {chance: 0};
    const city = [...holder.city, card];
    const tax = holder.gold && room.characterInGame.includes("9_3") ? 1 : 0;
    const result = changedStanding(ctx, holder, city, holder.gold - tax);
    const closes = holder.left > 0 && api.getCityDistrictCount(city) >= room.citySize;
    if (closes) result.total += setup.rules.bonuses[ctx.final ? "otherCities" : "firstCity"];
    const gain = Math.max(0, result.total - holder.points);
    const opening = openingValue(ctx, card, card) ?? 0;
    const future = (card.type === "theater" ? theaterValue(ctx, city)
        : Math.max(0, opening - 0.55 * card.cost)) * ctx.incomeWeight;
    const cost = Number.isFinite(priority) ? Math.max(0, priority - node.value) : 0;
    // Passing preserves a funded build for next round. A refund alone
    // leaves us looking for a replacement for that expensive card
    const later = ctx.players === 2 && ctx.player.character.find(id => id > room.currentCharacter &&
        buildLimit(id) > 0 && id !== room.assassined && id !== room.witched &&
        !api.getCharacterBuildRestriction(id, card, ctx.player.shamanForbiddenKind));
    // The second character retains this payment even when its warrant
    // turns out to be another bluff. Count only a legal later build
    const bank = later && card.cost >= 4 && !ctx.final && ctx.closest > 1;
    // A spare construction on the second character lets us keep the
    // district and its price. Only value that option once, on passing
    const defer = bank && buildLimit(later) > 1 && room.currentCharacter[0] > "3" ?
        Math.min(payment, cost * 0.5) : 0;
    const reserve = bank ? payment + Math.max(0, gain - card.cost) :
        exposed ? payment : expensiveStart && ctx.closest > 2 && !room.nextRoundBuildingBan ? payment * 0.5 : 0;
    // In a duel the other seat may still have its second character.
    // A capture can create a finish before our next turn even if the
    // confiscated district does not itself close the city
    const pending = ctx.players === 2 && !ctx.final && holder.left === 2 &&
        room.playerCharacter[holder.slot].includes(0) &&
        api.getCityDistrictCount(city) === room.citySize - 1;
    const penalty = gain + future + reserve + 0.5 * (1 + discard.length) +
        (pending ? setup.rules.bonuses.firstCity : 0);
    return {chance, loss: cost + penalty, penalty, result, card, payment, closes, defer,
        tax: node.gold > payment && room.characterInGame.includes("9_3") ? 1 : 0};
}

// In a final round compare the three outcomes on the same scale. The
// Moneylender may still collect after the Magistrate has taken the card
function finalOutcome(ctx, city, score, gold, recipient) {
    const income = ctx.room.currentCharacter === "6_4" && ctx.room.incomeAction
        ? ctx.api.getColorIncome(city, 6) : 0;
    const own = {...score, total: score.total + income, gold};
    const worst = Math.min(...ctx.rivals.map(p => compareStanding(own,
        recipient && ctx.room.playerCharacter[p.slot].includes("1_3") ? recipient : publicStanding(p))));
    return worst > 0 ? 1 : worst === 0 ? 0.5 : 0;
}

export function capturedOutcome(ctx, node, projectedScore) {
    const risk = node.warrant;
    const city = risk.recovery?.city ?? node.city.toSpliced(node.city.indexOf(risk.card), 1);
    const gold = risk.recovery?.gold ?? (node.gold + node.refund + risk.tax +
        (ctx.room.currentCharacter === "6_2" ? 0 : risk.payment));
    const score = risk.recovery?.score ?? projectedScore(ctx, city, node.hand, gold);
    return {score, gold, result: finalOutcome(ctx, city, score, gold, risk.result)};
}

export function priceWarrant(ctx, root, node, projectedScore) {
    const risk = node.warrant;
    if (!Number.isFinite(node.priority)) return;
    if (!ctx.final) {
        if (!risk?.chance) return;
        // The two continuations are mutually exclusive, even if both
        // of them happen to contain the very same second district
        if (risk.recovery) node.priority += risk.chance * (risk.recovery.priority - node.priority);
        else if (node.wins) node.priority *= 1 - risk.chance;
        else node.priority -= risk.chance * risk.loss;
        // An explored recovery with zero builds is still a lost slot
        if (!node.wins && !risk.recovery?.builds.length && node.builds.length === 1)
            node.priority -= risk.defer ?? 0;
        // Do not buy a second build by handing the Magistrate a winning
        // city. Use the same closing incentive as an own winning build
        if (risk.closes && !node.wins && !capturedOutcome(ctx, node, projectedScore).result)
            node.priority -= 10 * risk.chance;
        return;
    }
    const pass = finalOutcome(ctx, root.city, root.score, root.gold);
    const success = finalOutcome(ctx, node.city, node.score, node.gold + node.refund + node.relief);
    let expected = success;
    if (risk?.chance) {
        const {score, result: failure} = capturedOutcome(ctx, node, projectedScore);
        expected += risk.chance * (failure - success);
        node.priority += risk.chance * (score.total - node.score.total);
    }
    // A safe loss cannot outrank a chance to win. Do not risk a win
    // already in hand merely to increase the number of printed points
    node.resultGain = expected - pass;
    if (node.resultGain < 0) node.priority = -Infinity;
    if (node.resultGain > 0) node.priority = Math.max(node.priority, node.resultGain);
}

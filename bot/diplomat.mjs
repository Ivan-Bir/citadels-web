import {characterRules, income} from "./characters.mjs";
import {colorProfile, competitiveColors, lastingPoints, setupLoss} from "./position.mjs";
import {plan, projectedScore} from "./plans.mjs";
import {handIncome, potential} from "./development.mjs";
import {isResourceDistrict, production} from "./production.mjs";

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
    const color = ctx.api.getDistrictType(card);
    const role = ctx.setup.characters[color - 1];
    const multiplier = characterRules(role).incomeMultiplier ?? 1;
    return production({...ctx, competitive}, city, card, remaining) * multiplier;
}

function exchangePoints(ctx, details) {
    const rainbow = details.bonuses.some(b => b.id === "all_colors");
    const bridge = details.bonuses.find(b => b.id === "stone_bridge")?.points ?? 0;
    return lastingPoints(ctx, details) - (rainbow ? 0 : bridge * ctx.incomeWeight);
}

// An extra gold on the next ordinary resource can make a concrete
// follow-up possible. Keep the real cost and the current build separate.
function unlockedBuild(ctx, city, hand, gold) {
    const {api} = ctx;
    const mines = api.countDistricts(city, "gold_mine");
    if (!mines || ctx.room.nextRoundBuildingBan) return 0;
    const budget = gold + 2;
    const affordable = hand.filter(c => c.type !== "secret_vault" &&
        api.canAddDistrict(city, c.type, ctx.setup.rules, {ignoreLimit: api.countDistricts(city, "quarry") > 0}))
        .map(c => api.getBuildCost(city, c));
    const best = limit => Math.max(0, ...affordable.filter(cost => cost <= limit));
    return (best(budget + mines) - best(budget)) * 0.35;
}

// Compare against passing on the exchange with the same opportunity to
// build. The budget already includes one military payout.
function continuation(ctx, city, gold, rival, ender) {
    const {room, player, me, api} = ctx;
    const left = Math.max(0, room.citySize - api.getCityDistrictCount(city));
    const profile = colorProfile(api, city);
    const missing = Object.keys(profile.counts).map(Number).filter(c => !profile.counts[c]);
    const owner = {...me, ...profile, city, gold, left, ready: left === 1, missing};
    const previous = rival ? ctx.previous.map(p => p.slot === rival.slot ? rival : p) : ctx.previous;
    const next = {...ctx, me: owner, previous, competitive: competitiveColors(profile, previous),
        final: ender != null, room: {...room, ender, incomeAction: false},
        rivals: rival ? ctx.rivals.map(p => p.slot === rival.slot ? rival : p) : ctx.rivals};
    const current = projectedScore(next, city, player.hand, gold);
    owner.points = current.total;
    const build = player.hand.length && !room.buildingBan ? plan(next) : null;
    const score = build?.score ?? current;
    const result = build?.city ?? city;
    const hand = build?.hand ?? player.hand;
    const closing = next.final || score.citySize >= room.citySize;
    const competitive = competitiveColors(colorProfile(api, result), previous);
    const output = card => card.type === "factory" ? 0 :
        handIncome(ctx, {city: result, hand, gold: build?.gold ?? gold}, card) ??
        productivity(ctx, result, card, hand.length, competitive);
    return {score, build, output, remainingGold: build?.gold ?? gold,
        followup: closing ? 0 : unlockedBuild(ctx, result, hand, build?.gold ?? gold),
        protection: closing ? 0 : wallProtection(ctx, result),
        savings: closing ? 0 : factorySavings(ctx, result, hand),
        links: closing ? 0 : potential(next, result, hand, {includeFactory: false})};
}

function exchangesNow(ctx) {
    const {api, setup, room, me, rivals} = ctx;
    if (!me.city.length) return;
    const before = room.incomeAction ? income(ctx, "8_2") : 0;
    const baseline = continuation(ctx, me.city, me.gold + before, null, room.ender);
    const options = [];
    const rivalsBest = Math.max(...rivals.map(p => p.points));
    for (const p of rivals) {
        if ((!p.left && !setup.rules.diplomatCompleteCity) || api.getRankEightProtection(room, p.slot)) continue;
        const wall = api.getGreatWallCount(p.city);
        const oldScore = rivalScore(ctx, p, p.city, p.gold, room.ender);
        for (const [i, own] of me.city.entries()) {
            if (api.getKeepProtection(me.city, i)) continue;
            for (const [j, other] of p.city.entries()) {
                const cost = Math.max(0, other.cost + Number(other.decoration || 0) + wall
                    - own.cost - Number(own.decoration || 0));
                if (cost > me.gold + before || api.getKeepProtection(p.city, j) ||
                    !api.canAddDistrict(me.city, other.type, setup.rules, {removeIndex: i}) ||
                    !api.canAddDistrict(p.city, own.type, setup.rules, {removeIndex: j})) continue;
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
                const next = continuation(ctx, city, me.gold + net, rival, ender);
                const points = next.score.total - baseline.score.total;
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
                const reserve = closing ? 0 : 0.5 * (next.remainingGold - baseline.remainingGold) *
                    (api.countDistricts(city, "imperial_treasury") ? ctx.incomeWeight : 1);
                const growth = closing ? 0 : (next.score.citySize - baseline.score.citySize) * (0.5 + ctx.weights.cityGrowth);
                const pressure = p.slot === ctx.threatSlot || p.ready ? 1 : 1 / rivals.length;
                // The payment goes to the rival, who can spend it next round.
                // An outgoing Treasury leaves its former owner all their coins.
                const compensation = 0.5 * cost * ctx.incomeWeight;
                const savings = closing ? 0 : next.savings - baseline.savings;
                const futureIncome = closing ? 0 : next.output(other) - baseline.output(own) + savings;
                const protection = closing ? 0 : next.protection - baseline.protection;
                const rivalIncomeLoss = closing ? 0 : productivity(ctx, p.city, other, p.cards, []) -
                    productivity(ctx, theirs, own, p.cards, []);
                const rivalProtectionLoss = closing ? 0 : wallProtection(ctx, p.city) - wallProtection(ctx, theirs);
                const weight = ctx.incomeWeight * Math.max(0.5, (ctx.weights.futureIncome + ctx.weights.cityIncome) / 2);
                const followup = closing ? 0 : (next.followup - baseline.followup) * ctx.incomeWeight;
                const incomeValue = net + weight * futureIncome;
                // In the last round an attack only improves the margin if
                // it actually changes the score of the strongest opponent.
                const impact = closing ? rivalsBest - highest : pressure * (rivalLoss + setupDamage - compensation +
                    weight * (rivalIncomeLoss + rivalProtectionLoss));
                const score = ownGain + impact + reserve + growth + ownSetup + links * ctx.incomeWeight +
                    weight * (futureIncome + protection) + followup;
                options.push({args: [i, p.slot, j], give: own.type, receive: other.type, cost, before, after,
                    collectFirst, payout, net, points, damage, links, score, builds: next.build?.builds ?? [],
                    futureIncome, factorySavings: savings, protection, rivalIncomeLoss, rivalProtectionLoss, incomeValue,
                    total: next.score.total, rivalTotal: rival.points, setupDamage, ownGain, rivalLoss, followup,
                    fundsBuild: !baseline.build && !!next.build, bonuses: bonusChanges(baseline.score, next.score),
                    rivalBonuses: bonusChanges(oldScore, theirScore)});
            }
        }
    }
    if (!options.length) return;
    options.sort((a, b) => b.score - a.score || b.points - a.points || b.net - a.net);
    const best = options[0];
    if (best.score <= 0) return;
    const max = field => options.reduce((a, b) => b[field] > a[field] ? b : a);
    return {...best, passPriority: baseline.build?.priority ?? 0, evaluated: options.length, alternatives: {
        income: max("incomeValue"), points: max("points"), damage: max("damage")
    }};
}

// A new military district can pay once and then become the outgoing
// district. Only project a single ordinary build from cash already on hand.
export function diplomatOptions(ctx, build = plan(ctx)) {
    const now = exchangesNow(ctx);
    if (build?.first.event !== "build" || build.builds.length !== 1 || build.closing || !build.canCollect) return now;
    const {api, room, me, player} = ctx;
    const left = room.citySize - build.score.citySize;
    const after = exchangesNow({...ctx, room: {...room, buildDistricts: build.limit},
        player: {...player, hand: build.hand},
        me: {...me, ...colorProfile(api, build.city), city: build.city, gold: build.gold,
            cards: build.hand.length, points: build.score.total, left, ready: left === 1}});
    // Each exchange is a gain relative to passing at that point. Include
    // the corresponding build when comparing the two orders of play.
    if (!after || now && now.passPriority + now.score > build.priority + after.score) return now;
    return {...after, buildFirst: build.first, builds: [...build.builds, ...after.builds]};
}

import {combinations, districtCard, drawSample, hitChance, unseenDistricts} from "./draw.mjs";
import {buildLimit, possibleRoles, rivalCanAct} from "./characters.mjs";
import {endTurnIncome, exhibitPoints, firstBuilds, plan, projectedScore} from "./plans.mjs";
import {changedStanding, margin} from "./standings.mjs";
import {capturedOutcome, pendingWarrant} from "./warrants.mjs";

// Compare the chance of taking first place before the expected margin.
// A cheap finish can lose to building a single missing color instead
function compare(a, b) {
    for (const key of ["win", "tie", "lead"]) {
        const diff = a[key] - b[key];
        if (Math.abs(diff) > 1e-9) return diff;
    }
    return 0;
}

function weightedResult() {
    return {win: 0, tie: 0, lead: 0, score: 0};
}

function add(result, option, weight) {
    for (const key of Object.keys(result)) result[key] += weight * option[key];
}

function command(event, args, reason, {win, tie, score, lead}) {
    return {event, args, reason, drawPlan: {win, tie, score, lead}};
}

function activeMarket(ctx) {
    return ctx.me.city.findIndex(c => c.type === "flea_market" && c.actionsUsed?.flea_market !== ctx.room.turnId);
}

function budget(ctx) {
    const {me, room, api, setup} = ctx;
    const gold = room.tookResource ? 0 : api.getResourceGold(me.city, setup.rules);
    return me.gold + (room.banditShareSlot === me.slot ? Math.ceil(gold / 2) : gold);
}

// Use the construction planner for both the certain fallback and each
// candidate. The draw cannot pay for a district with the forgone gold
function outcome(ctx, hand, gold, trade, extra = 0) {
    const {room, api, me} = ctx;
    const trial = {...ctx, player: {...ctx.player, hand}, me: {...me, cards: hand.length, gold}};
    const deferred = room.tookResource ? 0 : Math.max(0, gold - me.gold);
    const build = plan(trial, gold, room.currentCharacter, room.buildDistricts, deferred);
    const city = build?.city ?? me.city;
    const remaining = build?.hand ?? hand;
    const balance = build?.gold ?? gold;
    const {relief, court} = endTurnIncome(ctx, city, balance);
    const cash = balance + relief + court + (build?.refund ?? 0);
    const score = projectedScore(trial, city, remaining, cash);
    score.total += extra * api.countDistricts(city, "map_room") + exhibitPoints(ctx, city, remaining);
    const {result, lead} = margin(ctx, {...score, gold: cash}, trade?.rival, trade?.after);
    const closing = ctx.final || score.citySize >= room.citySize;
    const kept = {win: Number(closing && result > 0), tie: Number(closing && result === 0), lead, score: score.total};
    const risk = build?.warrant;
    if (ctx.final && risk?.chance) {
        const taken = capturedOutcome(trial, build, projectedScore);
        const holder = ctx.rivals.find(p => room.playerCharacter[p.slot].includes("1_3"));
        const loss = margin(ctx, {...taken.score, gold: taken.gold}, holder, risk.result);
        const expected = weightedResult();
        add(expected, kept, 1 - risk.chance);
        add(expected, {win: Number(loss.result > 0), tie: Number(loss.result === 0),
            lead: loss.lead, score: taken.score.total}, risk.chance);
        return {...expected, build};
    }
    return {...kept, build};
}

// The cumulative probability of seeing a card at least this good
// counts duplicate physical copies without counting the same draw twice
function expectation(ctx, sample, evaluate, fallback) {
    if (!sample.seen) return null;
    const options = [];
    for (const [type, count] of Object.entries(sample.counts)) {
        if (count) options.push({type, count, ...evaluate(districtCard(ctx.api, type))});
    }
    if (!options.length) return null;
    options.sort((a, b) => compare(b, a));
    let hits = 0, chance = 0;
    const types = new Set();
    const result = weightedResult();
    for (const option of options) {
        types.add(option.type);
        hits += option.count;
        const cumulative = sample.chance(types, hits);
        add(result, option, cumulative - chance);
        chance = cumulative;
        if (chance >= 1) break;
    }
    // Only replace the kept card on a miss. All useful cards then
    // remain in the unseen pool, which has shrunk by the entire offer
    if (fallback && sample.uniform && ctx.room.districtDeckCount > sample.seen && sample.total > sample.seen) {
        const better = options.filter(o => compare(o, fallback) > 0);
        const good = better.reduce((sum, o) => sum + o.count, 0);
        const miss = 1 - hitChance(sample.total, good, sample.seen);
        for (const option of better) {
            const share = miss * option.count / (sample.total - sample.seen);
            add(result, option, share);
            add(result, fallback, -share);
        }
    }
    return result;
}

// Unlike an ordinary resource, an exchange keeps every card. Enumerate
// small groups together so one card can pay for another (e.g. the Den).
// Bound work on large hands by pricing the best hit and extra Map Room cards
function receive(ctx, sample, kept, gold, trade) {
    const {counts, total, seen} = sample;
    const types = Object.keys(counts).filter(type => counts[type]);
    const ways = combinations(total, seen);
    // Many physical deals collapse to the same hand of district types
    const branches = Math.min(ways, combinations(types.length + seen - 1, seen));
    if (!sample.uniform || seen <= 1 || seen > 6 || branches > 1800)
        return expectation(ctx, sample, c => outcome(ctx, [...kept, c], gold, trade, seen - 1));
    const hand = kept.slice();
    const result = weightedResult();
    function draw(start, left, weight) {
        if (!left) {
            add(result, outcome(ctx, hand.slice(), gold, trade), weight / ways);
            return;
        }
        for (let i = start; i < types.length; i++) {
            const type = types[i];
            const count = Math.min(left, counts[type]);
            for (let n = 1; n <= count; n++) {
                hand.push(districtCard(ctx.api, type));
                draw(i + 1, left - n, weight * combinations(counts[type], n));
            }
            hand.length -= count;
        }
    }
    draw(0, seen, 1);
    return result;
}

function resourceDraw(ctx) {
    const {api, me, player, setup} = ctx;
    const sample = drawSample(ctx, api.getResourceCardCount(me.city, setup.rules));
    const fallback = activeMarket(ctx) >= 0 ? outcome(ctx, player.hand, me.gold) : null;
    return expectation(ctx, sample, c => outcome(ctx, [...player.hand, c], me.gold), fallback);
}

// Dropped cards are in the discard before the replacement is drawn
function redraw(ctx, indices, gold) {
    const {room, player} = ctx;
    const hand = player.hand.filter((_, i) => !indices.includes(i));
    const knownDiscard = [...(ctx.knownDiscard ?? []), ...indices.map(i => player.hand[i].type)];
    const sample = drawSample({...ctx, knownDiscard,
        room: {...room, districtDiscardCount: room.districtDiscardCount + indices.length}}, indices.length);
    return receive(ctx, sample, hand, gold);
}

function eligible(ctx) {
    const {room, me, player} = ctx;
    if (room.buildingBan || room.buildDistricts < 1 || room.incomeAction || ctx.awaitingPossession ||
        (room.witched === room.currentCharacter && room.witchedstate === 2) ||
        (player.action && player.action !== "magician-action")) return false;
    const magic = room.currentCharacter === "3_1";
    // Even before the first city is completed, a later character can
    // use the retained hand and refunded coins to make a better finish
    if (player.character.some(id => id > room.currentCharacter &&
        id !== room.assassined && id !== room.witched && buildLimit(id) > 0)) return false;
    if (!ctx.final) return magic && me.ready && ctx.rivals.some(p => p.known.length);
    return magic || activeMarket(ctx) >= 0 || player.hand.some(c => c.type === "flea_market" || c.type === "observatory") ||
        me.city.some(c => c.type === "observatory");
}

function afterBuild(ctx, step) {
    const {city, hand, gold, limit, score} = step;
    const left = Math.max(0, ctx.room.citySize - score.citySize);
    return {...ctx, me: {...ctx.me, city, gold, cards: hand.length, left, ready: left === 1, points: score.total},
        player: {...ctx.player, hand}, room: {...ctx.room, buildDistricts: limit, magistrated: []}};
}

export function drawResource(ctx) {
    if (!eligible(ctx) || !ctx.final || ctx.api.countDistricts(ctx.me.city, "library")) return;
    const {room, player, me} = ctx;
    const coins = outcome(ctx, player.hand, budget(ctx));
    // A funded pair of turns includes the next character's construction
    // and refund. Keep that horizon instead of scoring only the first turn
    if (coins.build?.followUp) return;
    const marked = pendingWarrant(ctx, room.currentCharacter);
    const funded = !marked && activeMarket(ctx) >= 0 ? marketOption(ctx, budget(ctx), coins).result : coins;
    const draw = marked ? null : resourceDraw(ctx);
    let best = draw && compare(draw, funded) > 0 ? draw : funded;
    let first;
    if (room.buildDistricts > 1 && player.hand.some(c => ["flea_market", "observatory"].includes(c.type))) {
        for (const step of firstBuilds(ctx, me.gold, room.currentCharacter, room.buildDistricts)) {
            if (step.first.event !== "build" || step.warrant?.chance ||
                !["flea_market", "observatory"].includes(step.spentCard.type)) continue;
            const result = resourceDraw(afterBuild(ctx, step));
            if (result && compare(result, best) > 0) {
                best = result;
                first = step.first;
            }
        }
    }
    if (first) return command(first.event, first.args, "Улучшить добор, сохранив бюджет на следующую постройку", best);
    if (!draw) return;
    if (best === coins && coins.build?.buildBeforeGold) {
        const {event, args} = coins.build.first;
        return command(event, args, "Потратить остаток до получения золота и избежать налога", coins);
    }
    return command("take-resources", [best === funded ? "coins" : "card"],
        "Сравнить итоговый счёт после добора и строительства за золото", best);
}

export function drawChoice(ctx) {
    if (!eligible(ctx)) return;
    const market = activeMarket(ctx) >= 0;
    let best, index;
    for (const [i, card] of ctx.player.choose.entries()) {
        const hand = [...ctx.player.hand, card];
        let result = outcome(ctx, hand, ctx.me.gold);
        if (market) {
            // The entire offer has left the deck before a replacement
            const rejected = ctx.player.choose.filter((_, j) => i !== j).map(c => c.type);
            const next = {...ctx, peek: undefined, player: {...ctx.player, hand, choose: null},
                room: {...ctx.room, phase: 2, districtDiscardCount: ctx.room.districtDiscardCount + rejected.length},
                knownDiscard: [...(ctx.knownDiscard ?? []), ...rejected]};
            next.unseen = unseenDistricts(next);
            result = marketOption(next, ctx.me.gold, result).result;
        }
        if (!best || compare(result, best) > 0) {
            best = result;
            index = i;
        }
    }
    if (best && (ctx.final || best.win)) return command("take-card", [index], "Выбрать карту для лучшей доступной стройки", best);
}

function marketOption(ctx, gold, fallback) {
    let result = fallback, index;
    for (const [i, c] of ctx.player.hand.entries()) {
        if (c.type === "secret_vault" || c.wizard) continue;
        const option = redraw(ctx, [i], gold);
        if (option && compare(option, result) > 0) {
            index = i;
            result = option;
        }
    }
    return {result, index};
}

export function marketUpgrade(ctx) {
    const source = activeMarket(ctx);
    if (source < 0 || !ctx.final || !eligible(ctx)) return;
    const {player, me} = ctx;
    const fallback = outcome(ctx, player.hand, me.gold);
    if (fallback.build?.followUp) return;
    const {result, index} = marketOption(ctx, me.gold, fallback);
    if (index != null) return command("flea-market-action", [index, source],
        "Проверить замену на Барахолке до траты золота на запасную постройку", result);
}

// A hand is not a draw from the deck. Its unseen part cannot include
// a known top card, nor can the Magician keep any of the cards given away
function swap(ctx, rival, gold) {
    const {api, player, unseen} = ctx;
    const known = rival.known.map(type => districtCard(api, type));
    const after = changedStanding(ctx, rival, rival.city, rival.gold, player.hand.length);
    const trade = {rival, after};
    const missing = rival.cards - known.length;
    if (!missing) return outcome(ctx, known, gold, trade);
    const counts = {...unseen.counts};
    let total = unseen.total;
    for (const c of ctx.peek ?? []) if (counts[c.type]) {
        counts[c.type]--;
        total--;
    }
    const seen = Math.min(total, missing);
    const sample = {counts, seen, total, uniform: true, chance: (_, hits) => hitChance(total, hits, seen)};
    return receive(ctx, sample, known, gold, trade);
}

export function magicianPlan(ctx, exchange) {
    const {room, player, me, rivals, setup} = ctx;
    if (!eligible(ctx) || setup.rules.banditShareOnMagicianExchange && room.banditShareSlot != null) return;
    // An empty hand can deny a finisher even a duplicate. The normal
    // resource is still available after the exchange
    if (!player.hand.length && !room.tookResource && rivals.length === 1) {
        const rival = rivals[0];
        if (rival.cards && rival.canFinish && possibleRoles(ctx).some(role => rivalCanAct(ctx, role, rival)))
            return {event: "exchange-hand", args: [rival.slot], reason: "Лишить соперника карт до его хода, сохранив добор"};
    }
    const gold = budget(ctx);
    const keep = outcome(ctx, player.hand, gold);
    // Preserve a funded winning build followed by a profitable swap
    // instead of spending the only exchange on a marginal upgrade
    if (keep.win === 1 && keep.build) {
        const trade = exchange(keep.build.hand);
        const target = trade && rivals.find(r => r.slot === trade.target);
        if (target && (target.known.length < target.cards ||
            target.canFinish && possibleRoles(ctx).some(role => rivalCanAct(ctx, role, target)))) return;
    }
    const draw = !room.tookResource && !ctx.api.countDistricts(me.city, "library") && resourceDraw(ctx);
    let best = draw && compare(draw, keep) > 0 ? draw : keep;
    let args;
    const spare = [], all = [];
    for (const [i, c] of player.hand.entries()) {
        if (c.type === "secret_vault" || c.wizard) continue;
        all.push(i);
        if (!keep.build || keep.build.hand.includes(c)) spare.push(i);
    }
    // Retain the entire affordable line, including payment cards, or
    // give it up only if replacing the whole hand improves our odds
    for (const drop of spare.length === all.length ? [all] : [spare, all]) {
        if (!drop.length) continue;
        const result = redraw(ctx, drop, gold);
        if (result && compare(result, best) > 0) {
            best = result;
            args = [me.slot, drop];
        }
    }
    if (all.length === player.hand.length) for (const p of rivals) {
        if (!p.cards) continue;
        const result = swap(ctx, p, gold);
        if (result && compare(result, best) > 0) {
            best = result;
            args = [p.slot];
        }
    }
    if (!ctx.final && !best.win && !best.tie) return;
    if (args) return command("exchange-hand", args, args[0] === me.slot ?
        "Заменить карты в колоде с учётом бюджета и запасной стройки" :
        "Взять руку соперника ради доступной постройки", best);
    if (!room.tookResource) return command("take-resources", [best === draw ? "card" : "coins"],
        "Сохранить сильную руку Мага и взять подходящий ресурс", best);
    return null;
}

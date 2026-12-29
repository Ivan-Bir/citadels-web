import {buildLimit, collectGold, income} from "./characters.mjs";
import {endTurnIncome, firstBuilds, plan, projectedScore} from "./plans.mjs";
import {setupLoss} from "./position.mjs";
import {production} from "./production.mjs";
import {changedStanding, compareStanding, hasLastReply, lastReply, margin} from "./standings.mjs";

// A return requires a reserve. The bank pays the owner, so the same
// balance can still fund our build. Exhibits go back into the hand too
function* returns(ctx, budget) {
    const {api, room} = ctx;
    for (const p of ctx.rivals) {
        const protection = api.getRankEightProtection(room, p.slot);
        if (!p.left || protection) continue;
        // A later builder could immediately replay the district with
        // the compensation, even if their hand was previously empty
        const replay = room.phase === 2 && !room.buildingBan && hasLastReply(ctx,p) && buildLimit(room.characterInGame[8])>0;
        if(replay&&(!p.ready||!ctx.fiveSeat||ctx.setup.districts.unique.stable||ctx.setup.districts.unique.mirror_hall))continue;
        for (const [index, card] of p.city.entries()) {
            const target = api.getStrategistTarget(p.city, index, budget, room.citySize);
            if (target.reason) continue;
            const city = p.city.toSpliced(index, 1);
            if(replay&&api.getCityDistrictCount(city)>=room.citySize-1)continue;
            const gold = p.gold + target.compensation;
            const cards = p.cards + 1 + (card.exposition?.length ?? 0);
            const after = changedStanding(ctx, p, city, gold, cards);
            yield {p, index, card, city, gold, cards, points: p.points - after.total,
                reserve: target.reserve, compensation: target.compensation};
        }
    }
}

function disruption(ctx, target) {
    const {p, city, card, gold, cards, points} = target;
    const size = ctx.api.getCityDistrictCount(city);
    const removed = ctx.api.getCityDistrictCount(p.city) - size;
    const loss = setupLoss(ctx, p, size);
    // Treasury and Map Room points already include the compensation
    // and the returned cards. Only price their remaining use next turn
    const cash = p.treasury ? 0 : Math.min(6, gold) - Math.min(6, p.gold);
    const refill = p.cards ? 0.25 : 0.75;
    const source = production({...ctx, competitive: []}, p.city, card, p.cards);
    const tempo = removed * (p.canFinish ? 3 : p.left <= 2 ? 1 : 0.5);
    const future = source - cash * 0.5 - (cards - p.cards) * refill;
    const priority = p.slot === ctx.threatSlot || p.ready || p.canFinish ? 1 : 1 / ctx.rivals.length;
    return priority * (points + tempo + loss + ctx.incomeWeight * future);
}

// Used both when drafting and when comparing the two ordinary resources
export function strategistValue(ctx, budget) {
    let best = 0;
    for (const target of returns(ctx, budget)) {
        const value = ctx.final ? target.points : disruption(ctx, target);
        best = Math.max(best, value);
    }
    return best;
}

function standing(ctx, city, hand, gold) {
    const {relief, court} = endTurnIncome(ctx, city, gold);
    gold += relief + court;
    return {...projectedScore(ctx, city, hand, gold), gold};
}

// Compare the same build with and without a return. The extra income
// from a red build is only available if we have not collected yet
function withBuild(ctx, build, collect) {
    const city = build?.city ?? ctx.me.city;
    const gold = build?.gold ?? ctx.me.gold;
    const pending = collect && ctx.room.incomeAction ? income(ctx, "8_4", city) : 0;
    return standing(ctx, city, build?.hand ?? ctx.player.hand, gold + pending);
}

// A returned district and its compensation can change our own best
// construction. Remove city-only properties before evaluating a replay
function selfReturns(ctx, cash, consider) {
    const {api, me, player, room} = ctx;
    const protection = api.getRankEightProtection(room, me.slot);
    for (const [index, card] of me.city.entries()) {
        const target = api.getStrategistTarget(me.city, index, cash, room.citySize, protection);
        if (target.reason) continue;
        const city = me.city.toSpliced(index, 1);
        const {type, cost, kind, buildDiscount} = card;
        const hand = [...player.hand, {type, cost, kind, buildDiscount}, ...(card.exposition ?? [])];
        const gold = cash + target.compensation;
        const next = {...ctx, room: {...room, incomeAction: false}, player: {...player, hand, action: null},
            me: {...me, city, gold, cards: hand.length, left: room.citySize - api.getCityDistrictCount(city)}};
        const build = plan(next);
        const own = withBuild(next, build, false);
        consider(own, build, {...target, p: me, card, index});
    }
}

function finish(ctx, options, build, funded, pending) {
    const {me, room} = ctx;
    let best;
    function consider(own, line, target, buildFirst = false, collectFirst = false) {
        const p = target?.p;
        const rival = p && p !== me;
        const after = rival && lastReply(ctx, p, target.city, target.gold, target.cards);
        if (rival && compareStanding(after, lastReply(ctx, p, p.city, p.gold, p.cards)) >= 0) return;
        const outcome = rival ? margin(ctx, own, p, after) : margin(ctx, own);
        if (!ctx.final && outcome.result < 0) return;
        const points = target?.points ?? 0;
        const better = !best || (outcome.result - best.result || outcome.lead - best.lead ||
            compareStanding(own, best.own) || points - best.points) > 0;
        if (better) best = {...outcome, own, target, points, line, buildFirst, collectFirst};
    }

    function compare(line, collectFirst) {
        if (!ctx.final && !line?.closing) return;
        const own = withBuild(ctx, line, !collectFirst);
        consider(own, line);
        for (const target of options) {
            // Do not remove a Mirror Hall source until after copying it
            const copy = line?.city.includes(target.card);
            const needIncome = target.reserve > me.gold;
            if (copy || !collectFirst && needIncome && line) {
                const balance = line.gold + (!collectFirst && room.incomeAction ? income(ctx, "8_4", line.city) : 0);
                if (line.builds.length !== 1 || line.warrant || balance < target.reserve) continue;
                consider(own, line, target, true, collectFirst);
            } else consider(own, line, target);
        }
    }
    compare(build, false);
    if (funded) compare(funded, true);
    if (ctx.final) selfReturns(ctx, me.gold + pending, consider);
    // A finishing build that loses on its own is absent from plan()
    // Removing a rival district can make that exact build win
    if (!ctx.final && !best && me.ready) {
        for (const line of firstBuilds(ctx, me.gold + pending, "8_4", room.buildDistricts))
            if (line.closing && !line.warrant) compare(line, true);
    }
    return best;
}

function midgame(ctx, options, build) {
    let best;
    for (const target of options) {
        const needIncome = target.reserve > ctx.me.gold;
        const buildFirst = needIncome && build?.extraIncome > 0 && !build.warrant && build.builds.length === 1 &&
            build.gold + income(ctx, "8_4", build.city) >= target.reserve;
        if (!buildFirst && build?.city.includes(target.card)) continue;
        const foregone = needIncome && !buildFirst ? build?.extraIncome ?? 0 : 0;
        const value = disruption(ctx, target) - foregone * ctx.incomeWeight;
        if (value > (best?.value ?? 0)) best = {target, value, line: build, buildFirst};
    }
    return best;
}

// Re-evaluate after each real command, never queue a stale target index
export function strategistAction(ctx, build, funded) {
    const {room, player, me} = ctx;
    if (player.action !== "strategist-action" || room.currentCharacter !== "8_4") return;
    const pending = room.incomeAction ? income(ctx, "8_4") : 0;
    const options = [...returns(ctx, me.gold + pending)];
    let best;
    if (ctx.final || me.ready || build?.closing || funded?.closing)
        best = finish(ctx, options, build, funded, pending);
    if (!best) best = midgame(ctx, options, build);
    if (!best?.target) return;
    const {target, line} = best;
    const own = target.p === me;
    const details = {target: target.card.type, reserve: target.reserve, compensation: target.compensation,
        points: target.points, builds: line?.builds ?? [], result: best.result, lead: best.lead};
    if (best.buildFirst && !(best.collectFirst && pending))
        return {...line.first, ...details, reason: "Построить до получения дохода и возврата квартала"};
    if (pending && (target.reserve > me.gold || own || best.buildFirst))
        return {...collectGold(ctx), ...details, reason: "Получить воинский доход для возврата квартала"};
    return {event: "strategist-return", args: [target.p.slot, target.index, room.stateRevision], ...details,
        reason: own ? "Вернуть свой квартал ради прироста итоговых очков" :
            "Вернуть квартал сопернику и сохранить золото на строительство"};
}

// A winning return may need the ordinary coins before a tax-saving
// build or a Gold Mine. A speculative winning draw can wait in that case
export function strategistCoins(ctx) {
    const {me, api, room} = ctx;
    if (!ctx.final && !me.ready) return;
    const coins = api.getResourceGold(me.city, ctx.setup.rules);
    const gold = me.gold + (room.banditShareSlot === me.slot ? Math.ceil(coins / 2) : coins);
    const next = {...ctx, me: {...me, gold}, room: {...room, tookResource: true}};
    const pending = room.incomeAction ? income(ctx, "8_4") : 0;
    const funded = pending ? plan({...next, room: {...next.room, incomeAction: false}}, gold + pending) : null;
    const choice = strategistAction(next, plan(next), funded);
    if (choice?.result > 0 && choice.reserve > me.gold + pending)
        return {event: "take-resources", args: ["coins"], target: choice.target,
            reserve: choice.reserve, reason: "Обеспечить резерв для победного возврата и стройки"};
}

import {canAdd, usableCards} from "./position.mjs";
import {drawOdds} from "./draw.mjs";
import {endTurnIncome, plan, projectedScore} from "./plans.mjs";
import {retained} from "./characters.mjs";
import {compareStanding, margin, withBanditGain} from "./standings.mjs";

// Compare the same alternative during the draft and before the ordinary
// resource. Spending this income rules out permanent points for the turn
export function moneylenderFinish(ctx, role, budget, limit) {
    const {api, me, room} = ctx;
    if (role !== "6_4" || !me.ready || !api.canSplitIncome(me.city, role) ||
        room.phase === 2 && !room.incomeAction) return;
    const count = api.getCharacterIncome(me.city, role);
    if (!count) return;
    const gold = retained(ctx, count);
    const funded = plan(withBanditGain(ctx, count - gold), budget + gold, role, limit, 0, {incomeTaken: true});
    if (funded?.wins) return {...funded, spentPoints: true};
}

// A Forge draws before the Park's empty-hand check and may unlock
// relief. Never count cards that have already gone to the income draw
function finishResources(ctx, city, empty, balance, stock, share) {
    const {api, room} = ctx;
    const {relief, court} = endTurnIncome(ctx, city, balance);
    const park = empty ? share(Math.min(stock, 2 * api.countDistricts(city, "park"))) : 0;
    const maps = api.countDistricts(city, "map_room");
    if (ctx.final && maps && balance >= 2 && stock >= 2 && city.some(c =>
        c.type === "forgery" && c.actionsUsed?.forgery !== room.turnId)) {
        const draw = share(Math.min(stock, 3));
        const paid = endTurnIncome(ctx, city, balance - 2);
        const expense = 2 + relief - paid.relief;
        if (draw > 1 && (draw - park) * maps > expense * api.countDistricts(city, "imperial_treasury"))
            return {gold: balance - 2 + paid.relief + court, draw, relief: paid.relief};
    }
    return {gold: balance + relief + court, draw: park, relief};
}

// Spend only the coins in this split. Unknown cards can improve a
// search, but cannot be used as known builds or as a guaranteed win
export function philharmonicIncome(ctx, before, raid) {
    const {api, room, me, player} = ctx;
    const role = room.currentCharacter;
    if (!room.incomeAction || !api.countDistricts(me.city, "philharmonic") ||
        !api.canSplitIncome(me.city, role)) return;
    const stock = room.districtDeckCount + room.districtDiscardCount;
    const share = n => room.banditShareSlot === me.slot ? Math.ceil(n / 2) : n;
    const collected = {...ctx, room: {...room, incomeAction: false}};
    const useful = usableCards(ctx, role).filter(c => c.type !== "catacombs" &&
        !api.getCharacterBuildRestriction(role, c, player.shamanForbiddenKind)).length;
    let best;
    function consider(count, cards, points, delayed) {
        const gained = points ? 0 : share(count - cards);
        const kept = share(cards);
        const budget = me.gold + gained;
        const build = delayed ?? (player.hand.length && !room.buildingBan
            ? plan(collected, budget, role, room.buildDistricts, 0, {incomeTaken: true}) : null);
        const city = build?.city ?? me.city;
        const hand = build?.hand ?? player.hand;
        const left = delayed ? delayed.gold + gained : build?.gold ?? budget;
        const {gold, draw, relief} = finishResources(ctx, city, !hand.length && !kept, left, stock - cards, share);
        const score = projectedScore(ctx, city, hand, gold);
        const extra = points + (kept + draw) * api.countDistricts(city, "map_room");
        const standing = {total: score.total + extra, nominal: score.nominal, gold};
        const complete = score.citySize >= room.citySize;
        const result = ctx.final || complete ? margin(ctx, standing).result : -1;
        const canSearch = kept && !build && !room.buildingBan && room.buildDistricts > 0;
        const chance = canSearch ? drawOdds(api, ctx, {seen: kept, match: card => {
            if (card.type === "mirror_hall" || !canAdd(ctx, card) ||
                api.getCharacterBuildRestriction(role, card, player.shamanForbiddenKind)) return false;
            const coins = budget - api.getBuildCost(me.city, card);
            if (coins < 0) return false;
            const next = [...me.city, card];
            if (!ctx.final) return api.getCityDistrictCount(next) > api.getCityDistrictCount(me.city);
            const balance = coins + (coins ? 0 : api.getPoorHouseIncome(next));
            const closing = projectedScore(ctx, next, player.hand, balance);
            const total = closing.total + (kept - 1) * api.countDistricts(next, "map_room");
            return margin(ctx, {...closing, total, gold: balance}).result >= 0;
        }}).chance : 0;
        // Keep the Moneylender's permanent points unless an alternative
        // wins, pays for a better build or actually scores more
        const need = Math.max(0, me.left - useful);
        const drawValue = Math.min(need, kept + draw) * (budget >= 4 ? 1.3 : 0.7);
        const cashValue = Math.max(me.gold < 4 ? 0.9 : 0.4, me.treasury);
        const value = (build?.priority ?? 0) + extra + gained * cashValue
            + drawValue + 2 * chance + 0.6 * relief;
        const candidate = {cards, points, standing, complete, result, value, chance, build, delayed};
        if (!best) best = candidate;
        else if (ctx.final || complete || best.complete) {
            const order = result - best.result || (result < 0 ? chance - best.chance : 0) ||
                compareStanding(standing, best.standing);
            if (order > 0) best = candidate;
        } else if (role === "6_4") {
            if (compareStanding(standing, best.standing) > 0 &&
                (standing.total > best.standing.total || build?.score.citySize > best.build?.score.citySize))
                best = candidate;
        } else if (value > best.value) best = candidate;
    }
    function compareSplits(city, delayed) {
        const count = api.getCharacterIncome(city, role);
        if (role === "6_4") consider(count, 0, count, delayed);
        for (let cards = 0; cards <= Math.min(count, stock); cards++) consider(count, cards, 0, delayed);
    }
    // A new district can raise any kind of income, including points
    if (before && api.getCharacterIncome(before.city, role) > api.getCharacterIncome(me.city, role))
        compareSplits(before.city, before);
    compareSplits(me.city);
    // A paid attack can still leave a third city ahead. Release its
    // reserve if the cards themselves secure a better result
    if (raid?.payment > me.gold && (!ctx.final || best.result <= raid.outcome))
        return {event: "mixed-income", args: [0, room.turnId], reason: "Оплатить выбранный снос воинским доходом"};
    if (best.delayed || before && (best.points || !best.build ||
        best.build.score.total <= before.score.total && !best.cards)) return;
    return best.points
        ? {event: "take-income", args: [room.turnId], reason: "Получить очки Процентщицы"}
        : {event: "mixed-income", args: [best.cards, room.turnId], reason: "Разделить доход Филармонией под план хода"};
}

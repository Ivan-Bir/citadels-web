import {collectGold, income} from "./characters.mjs";
import {firstBuilds, projectedScore} from "./plans.mjs";
import {production} from "./production.mjs";
import {lastingPoints} from "./position.mjs";
import {pendingWarrant} from "./warrants.mjs";
import {changedStanding, compareStanding} from "./standings.mjs";

// The opponent loses the district, its current set bonuses and the
// ability to collect from it on future turns. Only the first two affect
// the final score. A Wall affects payment but not the points removed
export function siegeTargets(ctx, rival, drafting = false) {
    const {room, api} = ctx;
    if (!rival.left || !drafting && api.getRankEightProtection(room, rival.slot)) return [];
    const wall = api.getGreatWallCount(rival.city);
    const options = [];
    for (const [index, card] of rival.city.entries()) {
        if (api.getKeepProtection(rival.city, index)) continue;
        const payment = card.cost + Number(card.decoration || 0) - 1 + wall;
        const refund = card.type === "old_chest" ? 3 : 0;
        const city = rival.city.toSpliced(index, 1);
        const after = changedStanding(ctx, rival, city, rival.gold + refund);
        const points = rival.points - after.total;
        const size = api.getCityDistrictCount(rival.city) - api.getCityDistrictCount(city);
        const source = production({...ctx, competitive: []}, rival.city, card, rival.cards);
        const engine = card.type === "framework" ? Math.max(1, rival.frameworkGain) : source;
        const tempo = size * (rival.ready ? 4 : rival.left === 2 ? 2 : 1);
        const damage = points + (ctx.final ? 0 : tempo + (engine - (rival.treasury ? 0 : refund)) * ctx.incomeWeight);
        options.push({index, payment, damage, points, after, city});
    }
    return options;
}

// One duel turn can include construction, military income and a raid.
// Compare a cheaper build plus a raid with spending everything on either
// action. Recheck the remaining actions when the real state arrives
function mature(city) {
    return city.map(card => card.type === "winery" && card.wineAge === 4 ? {...card, wineAge: 5} : card);
}

// The Chest pays its owner even if the owner ordered the destruction
// Compare buying a better district now with keeping the extra city slot
function cashChest(ctx, cash, coins, base) {
    const {room, api, me} = ctx;
    if (ctx.final || !me.left || api.getRankEightProtection(room, me.slot) ||
        room.banditShareSlot === me.slot || room.buildDistricts < 1) return;
    const index = me.city.findIndex((card, i) => card.type === "old_chest" && !api.getKeepProtection(me.city, i));
    if (index < 0) return;
    const card = me.city[index];
    const payment = card.cost + Number(card.decoration || 0) - 1 + api.getGreatWallCount(me.city);
    if (payment >= 3 || payment > cash + coins) return;
    const city = me.city.toSpliced(index, 1);
    const gold = cash + coins - payment + 3;
    const next = {...ctx, me: {...me, city, gold, left: me.left + 1, ready: false}};
    let best;
    for (const line of firstBuilds(next, gold, "8_1", room.buildDistricts)) {
        if (line.closing || line.first.event !== "build" || line.score.citySize < base.citySize) continue;
        const value = lastingPoints(ctx, line.score) - lastingPoints(ctx, base) +
            (Math.min(6, line.gold) - Math.min(6, cash + coins)) * 0.55;
        if (!best || value > best.value)
            best = {value, line, target: {index, payment, points: 0, own: true}};
    }
    return best;
}

export function siege(ctx, cash = ctx.me.gold) {
    const {me, room, rivals: [other], api, player} = ctx;
    if (ctx.players !== 2 || player.action !== "warlord-action" || room.currentCharacter !== "8_1") return;
    if (pendingWarrant(ctx, "8_1")) return;
    const targets = siegeTargets(ctx, other);
    if (!targets.length && !api.countDistricts(me.city, "old_chest")) return;
    const coins = room.incomeAction ? income(ctx, "8_1") : 0;
    const base = projectedScore(ctx, me.city, player.hand, cash + coins);
    const lines = [{city: me.city, hand: player.hand, gold: cash + coins}];
    function builds(before) {
        for (const build of firstBuilds(ctx, cash + (before ? 0 : coins), "8_1", room.buildDistricts)) {
            const extra = before ? income(ctx, "8_1", build.city) : 0;
            const collect = !before && coins > 0;
            lines.push({...build, gold: build.gold + extra, collect});
        }
    }
    if (room.incomeAction) builds(true);
    builds(false);
    let best = cashChest(ctx, cash, coins, base);
    for (const line of lines) {
        for (const target of [null, ...targets]) {
            const cost = target?.payment ?? 0;
            if (line.gold < cost) continue;
            const left = line.gold - cost;
            const complete = ctx.final || api.getCityDistrictCount(line.city) >= room.citySize;
            // Wineries mature at the end of the closing round as well
            const theirs = complete && changedStanding(ctx, other, mature(target?.city ?? other.city),
                target?.after.gold ?? other.gold);
            const relief = left === 0 ? api.getPoorHouseIncome(line.city) : 0;
            const balance = left + relief;
            const own = {...projectedScore(ctx, complete ? mature(line.city) : line.city, line.hand, balance), gold: balance};
            const result = complete && Math.sign(compareStanding(own, theirs));
            if (!ctx.final && complete && result < 0) continue;
            const value = complete ? result * 100 + own.total - theirs.total :
                lastingPoints(ctx, own) - lastingPoints(ctx, base) + 0.5 * (own.citySize - base.citySize) +
                (target?.damage ?? 0) + (Math.min(6, balance) - Math.min(6, cash + coins)) * 0.55;
            if (!best || value > best.value) best = {value, target, line};
        }
    }
    if (!best?.target) return;
    const {line, target} = best;
    const collect = collectGold(ctx);
    if (target.own) {
        const first = cash < target.payment ? collect : {event: "destroy", args: [me.slot, target.index]};
        return {...first, builds: line.builds, payment: target.payment, points: 0, target: "old_chest",
            value: best.value, reason: "Оплатить более ценный квартал за счёт собственного Сундука"};
    }
    const raid = {event: "destroy", args: [other.slot, target.index]};
    const first = line.collect || !line.first && coins ? collect : line.first ?? raid;
    return {...first, builds: line.builds ?? [], payment: target.payment, points: target.points,
        target: other.city[target.index].type, value: best.value,
        reason: "Сравнить стройку, воинский доход и потери города соперника"};
}

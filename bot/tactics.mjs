import { buildLimit, income } from "./characters.mjs";
import { changedStanding } from "./standings.mjs";
import { firstBuilds } from "./plans.mjs";
export function distributionValue(ctx, option) {
    const { me, player, api, room, rivals, closest } = ctx;
    const { role } = option;
    const target = 0.78;
    const early = closest >= 2;
    const marks = room.characterInGame.includes("1_3") && !room.characterFace.includes("1_3");
    if (early && !room.buildingBan) {
        if (role === "1_3") option.tableScore += target * (0.085 + 0.01 * Number(!me.cards));
        if (role === "8_3")
            option.tableScore += target * (0.047 + Math.min(0.034, 0.017 * api.getColorIncome(me.city, 8)));
        if (role === "6_4") option.tableScore += target * (0.006 + 0.016 * api.getColorIncome(me.city, 6));
        if (role === "2_3" && marks) option.tableScore -= target * 0.012;
        if (role === "4_2") option.tableScore -= target * 0.01;
        if (role === "7_4" && me.cards >= 2) option.tableScore -= target * 0.014;
    }
}
function warrants(ctx) {
    const { room, rivals, seatOdds, api } = ctx;
    const targets = room.characterInGame.filter((r) => r[0] !== "1" && !room.characterFace.includes(r));
    const scored = targets.map((role) => {
        let actual = 0,
            decoy = 0;
        for (const p of rivals) {
            const w = seatOdds(p.slot, role);
            if (!w) continue;
            const extra = api.getCharacterIncome(p.city, role);
            const cash = p.gold + (p.cards ? 2 : 0);
            const ability =
                role === "6_4"
                    ? 2
                    : role === "2_3"
                    ? 1
                    : role === "4_2"
                    ? 1
                    : role === "6_1"
                    ? 1
                    : role === "9_3"
                    ? room.tax
                    : 0;
            const budget = cash + extra + ability;
            const suppression =
                role === "6_4" ? 0.26 : role === "8_3" ? 0.58 : role === "5_3" ? 0.52 : role === "7_4" ? 0.83 : 1;
            const noCard = !p.cards && !["2_3", "3_1", "3_2", "4_2", "7_1", "7_3", "7_4"].includes(role);
            const first = role === "2_3" ? 1.25 : role === "4_2" ? 1.14 : role === "3_1" ? 1.07 : 1;
            const expected = noCard ? Math.min(3, budget) * 0.3 : Math.min(4.4, budget + 0.25);
            const premium = p.ready ? 1.65 : p.slot === ctx.threatSlot ? 1.2 : 1;
            actual += w * first * suppression * (expected + 0.75) * premium;
            decoy += w * (1.1 - suppression) * premium * (expected + 1);
        }
        if (role === "6_4" || role === "7_4" || role === "3_1") decoy += 0.55;
        if (buildLimit(role) <= 0) actual = 0;
        return { role, actual, decoy };
    });
    if (!scored.some((t) => t.actual > 0) || scored.length < 3) return;
    scored.sort((a, b) => b.actual - a.actual);
    const real = scored.shift();
    for (const t of scored) if (t.role > real.role) t.decoy += 0.48;
    scored.sort((a, b) => b.decoy - a.decoy);
    return {
        event: "magistrate-character",
        args: [real.role, scored[0].role, scored[1].role],
        reason: "Выбрать вероятную дорогую постройку и замедлить ещё две роли",
    };
}
// Compare taking income before and after the capture, then budget the build
function raid(ctx) {
    const { me, room, api, player, setup } = ctx;
    if (me.left <= 2 || ctx.final || room.buildingBan || ctx.closest <= 1) return;
    const role = "8_3";
    if (!room.tookResource) {
        const needs = me.gold + (room.incomeAction ? income(ctx, role) : 0);
        if (needs < 4 || (player.hand.length && needs < 6))
            return { event: "take-resources", args: ["coins"], reason: "Оплатить захват и строительство" };
        return;
    }
    const offers = [];
    const grow = (p, k, card, price, first, city, hand, gold, extra) => {
        const value = changedStanding(ctx, me, city, gold + extra, hand.length);
        const delta = value.total - me.points;
        const theirs = changedStanding(ctx, p, p.city.toSpliced(k, 1), p.gold + price);
        const growth = api.getCityDistrictCount(city) - api.getCityDistrictCount(me.city);
        const rank = p.slot === ctx.threatSlot ? 0.74 : 0.3;
        const denial = (p.points - theirs.total - 0.7 * price + 1.4) * rank;
        const residual = Math.min(5, gold + extra);
        const engine = card.type === "catacombs" ? api.getCatacombsGold(card) : card.type === "park" ? 2 : 0;
        const score = delta + growth * 1.9 + residual * 0.72 + denial + engine;
        offers.push({ score, first });
    };
    const collect = { event: "take-income", args: [room.turnId] };
    const extra = room.incomeAction ? income(ctx, role) : 0;
    if (api.canSplitIncome(me.city, role)) return;
    for (const p of ctx.rivals) {
        if (!p.left || api.getRankEightProtection(room, p.slot)) continue;
        for (const [k, card] of p.city.entries()) {
            const cost = card.cost + Number(card.decoration || 0),
                price = cost + api.getGreatWallCount(p.city);
            if (
                cost > 3 ||
                price > me.gold + extra ||
                api.getKeepProtection(p.city, k) ||
                !api.canAddDistrict(me.city, card.type, setup.rules)
            )
                continue;
            const seize = { event: "seize-district", args: [p.slot, k] };
            for (const first of extra ? [null, collect] : [null]) {
                const gold = me.gold + (first ? extra : 0) - price;
                if (gold < 0) continue;
                const city = [...me.city, card];
                const gain = (city) => (!first && room.incomeAction ? income(ctx, role, city) : 0);
                grow(p, k, card, price, first ?? seize, city, player.hand, gold, gain(city));
                if (room.buildDistricts <= 0 || !player.hand.length || room.magistrated?.includes(role)) continue;
                const budget = gold + gain(city);
                const next = {
                    ...ctx,
                    me: { ...me, city, gold },
                    rivals: ctx.rivals.map((q) => (q === p ? { ...q, city: q.city.toSpliced(k, 1) } : q)),
                };
                for (const step of firstBuilds(next, budget, role, 1)) {
                    const pending = budget - step.gold <= gold ? gain(step.city) - gain(city) : 0;
                    grow(p, k, card, price, first ?? seize, step.city, step.hand, step.gold, pending);
                }
            }
        }
    }
    const top = offers.sort((a, b) => b.score - a.score)[0];
    if (top) return { ...top.first, reason: "План захвата с учётом дохода, остатка и второй стройки" };
}
export function tactics(ctx) {
    const { player, room, me, api } = ctx;
    if (ctx.players !== 5 || room.phase !== 2 || room.blackmailed?.includes(room.currentCharacter)) return;
    if (player.action === "magistrate-action" && ctx.seatOdds) return warrants(ctx);
    if (player.action === "marshal-action") return raid(ctx);
    if (player.action === "emperor-action" && !room.tookResource && me.cards > 0 && !room.buildingBan && me.gold < 4) {
        return { event: "take-resources", args: ["coins"], reason: "Учесть доход перед выбором дара за корону" };
    }
}

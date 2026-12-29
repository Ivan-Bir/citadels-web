import { bit } from "./network.mjs";
import { canAdd } from "./position.mjs";
function actions(ctx) {
    const { me, rivals, player, api, room } = ctx;
    const hand = Math.max(...rivals.map((p) => p.cards));
    const cost = player.hand.filter((c) => canAdd(ctx, c, null) && api.getBuildCost(me.city, c) <= me.gold + 2);
    const choice = cost.length;
    const singular = Number(choice === 1);
    return (role, owner) => {
        const p = rivals.find((item) => item.slot === owner);
        if (!p) return 0;
        const bill = api.getCharacterIncome(p.city, role);
        const lead = me.strength - Math.max(...rivals.map((r) => (r === p ? -100 : r.strength)));
        const likely = lead >= 0 ? 1 : lead >= -1 ? 0.45 : lead >= -2 ? 0.19 : 0.03;
        const urgent = me.ready ? 0.12 : 0;
        if (role === "3_2")
            return me.cards ? likely * (0.033 + 0.042 * singular + urgent * (me.cards === 1 ? 1 : 0.3)) : 0;
        if (role === "3_1") {
            if (me.cards < Math.max(2, hand) || me.cards <= p.cards - 1) return 0;
            return (0.033 + 0.03 * Math.min(4, me.cards - p.cards + 1)) * (me.cards > hand ? 0.8 : likely);
        }
        if (role === "3_4")
            return me.cards ? likely * (0.026 + singular * 0.024 + urgent * (me.cards === 1 ? 0.8 : 0.25)) : 0;
        if (role === "2_3") {
            const gold = Math.min(me.gold, me.cards);
            if (!gold || me.cards < hand) return 0;
            return (me.cards > hand ? 0.81 : likely) * Math.min(me.cards * 0.29, gold) * 0.041;
        }
        const cash = p.gold + bill + api.getResourceGold(p.city, ctx.setup.rules);
        const wall = api.getGreatWallCount(me.city);
        if (
            role === "8_3" &&
            me.city.some(
                (c, i) =>
                    !api.getKeepProtection(me.city, i) &&
                    c.cost + Number(c.decoration || 0) <= Math.min(3, cash - wall) &&
                    api.canAddDistrict(p.city, c.type, ctx.setup.rules)
            )
        )
            return 0.083 * likely;
        if (
            role === "8_1" &&
            me.city.some(
                (c, i) =>
                    !api.getKeepProtection(me.city, i) &&
                    c.cost + Number(c.decoration || 0) - 1 + wall <= cash &&
                    c.type !== "old_chest"
            )
        )
            return 0.068 * likely;
        if (role === "8_2" && me.city.some((c) => c.cost >= 4)) return 0.051 * likely;
        return 0;
    };
}
export function incoming(ctx, ranking) {
    const { room, player, me, rivals } = ctx;
    const roles = room.characterInGame;
    const weight = 0.45;

    const hazards = actions(ctx);
    const press = ranking[0].table.order.map((slot) => roles.map((r) => hazards(r, slot)));
    for (const o of ranking) {
        const own = bit(o.role);
        const paths = o.table.paths;
        let sum = 0,
            total = 0;
        for (const { mass, who } of paths) {
            total += mass;
            for (let j = 0; j < 5; j++) {
                const k = who[j];
                if (k === own) continue;
                // A warrant does not prevent a capture. Suppress the risk
                // only for actual protection or a viable completed city
                if (k === 128 && (o.role === "5_1" || (o.race && !ctx.setup.rules.diplomatCompleteCity))) continue;
                if (k === 128 || (k < own && k <= 4)) sum += mass * press[j][31 - Math.clz32(k)];
            }
        }
        o.incoming = sum / total;
        o.tableScore -= weight * o.incoming;
    }
}

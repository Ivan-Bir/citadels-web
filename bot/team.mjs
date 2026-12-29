import { bit } from "./network.mjs";
const advisor = 1;
const planner = 0.55;
const long = 0.75;
// Estimate receipts, relative attack order and the cost of handing a rival the first completion bonus
export function team(ctx, options) {
    const { room, me, api, player, rivals, draftPosition, closest, setup } = ctx;
    const roles = room.characterInGame;
    const early = closest > 2,
        late = closest === 1;
    const trigger = room.characterFace;
    const active = (role) => roles.includes(role) && !trigger.includes(role);
    const severe = me.strength >= rivals[0].strength - 1;
    const control = me.gold + api.getResourceGold(me.city, setup.rules);
    for (const o of options) {
        const { role, table } = o;
        const k = bit(role);
        const stats = table.paths;
        let sum = 0,
            crown = 0,
            witch = 0,
            raid = 0;
        for (const { mass, who } of stats) {
            sum += mass;
            for (let j = 0; j < 5; j++) {
                const id = who[j];
                if (id === k) continue;
                if (id === 8) {
                    if (Math.abs(j - draftPosition) === 1 || Math.abs(j - draftPosition) === 4) crown += mass;
                }
                if (id === 1) witch += mass;
                if (id === 128) raid += mass;
            }
        }
        crown /= sum;
        witch /= sum;
        raid /= sum;
        const income = api.getCharacterIncome(me.city, role);
        let change = 0;
        if (role === "1_4" && room.roundNumber === 1 && player.choose.includes("2_4")) change += 0.085;
        if (role === "2_4" && room.roundNumber === 1) change -= 0.055 * witch;
        if (role === "8_4" && early && !room.buildingBan) {
            const ability = control + income;
            const high = Math.max(
                0,
                ...rivals.flatMap((p) =>
                    p.city.map((c, j) =>
                        api.getStrategistTarget(p.city, j, ability, room.citySize).reason ? 0 : c.cost
                    )
                )
            );
            if (high < 3) change -= 0.036;
        }
        if (role === "9_2") {
            change += (crown - 0.5) * 0.093;
            if (me.gold >= 3 && o.builds.length && active("8_4") && early) change += raid * (severe ? 0.062 : 0.026);
        }
        if (late && ["1_4", "2_4"].includes(role) && !o.race) change -= 0.042;
        if (role === "6_4" && late) change += 0.018 * (1 + income);
        if (role === "7_1" && late && me.gold >= 1 && me.cards === 0) change += 0.06;
        o.tableScore += advisor * change;
        const maximum = Math.max(
            ...rivals.map(
                (p) =>
                    p.points + (p.ready ? setup.rules.bonuses.firstCity : 0) + Math.min(5, p.gold + (p.cards ? 2 : 0))
            )
        );
        const bonus = api.countDistricts(me.city, "memorial") * 5;
        const multiple =
            role === "7_1" ||
            role === "7_3" ||
            role === "3_2" ||
            role === "4_4" ||
            role === "6_3" ||
            role === "3_3" ||
            role === "8_3";
        const value = o.race?.total ?? 0;
        const safe = !!o.safeFinish;
        const resources = (p) => Math.min(p.gold, 5);
        let tempo = 0,
            payout = 0;
        if (role === "2_1") {
            const revenue = Math.max(
                0,
                ...table.response.map((t) => rivals.reduce((a, p) => a + resources(p) * (t.owners[p.slot] || 0), 0))
            );
            payout += (revenue - 1.2) * 0.025;
        }
        if (role === "2_2") {
            const claims = table.response
                .map((t) =>
                    rivals.reduce(
                        (a, p) =>
                            a + (Math.floor((resources(p) + (p.cards ? 1.5 : 0)) / 2) + 0.35) * (t.owners[p.slot] || 0),
                        0
                    )
                )
                .sort((a, b) => b - a);
            payout += ((claims[0] ?? 0) + (claims[1] ?? 0) - 2.2) * 0.024;
        }
        if (role === "9_3") {
            const tax = room.tax ?? 0;
            payout += Math.max(-0.04, Math.min(0.06, (tax - 1) * 0.027));
        }
        if (role === "4_1" && early) payout += 0.008 * (1 + Number(draftPosition >= 2));
        if (role === "4_2" && early) payout -= 0.007;
        if (role === "8_2" && early) {
            const swing =
                Math.max(0, ...rivals.flatMap((p) => p.city.map((c) => c.cost))) -
                Math.min(6, ...me.city.map((c) => c.cost));
            payout += Math.min(4, swing - 1) * 0.008;
        }
        if (!late && role === "3_2" && me.gold >= 2) payout += 0.014;
        if (late) {
            if (
                me.left === 2 &&
                control >= 5 &&
                (role === "7_1" || role === "7_3") &&
                o.table.hit < 0.25 &&
                !room.buildingBan
            )
                tempo += 0.08;
            if (me.left === 2 && multiple && control >= 4 && me.cards >= 1) tempo += 0.03;
            if (value)
                tempo +=
                    (value >= maximum ? 0.08 : Math.max(-0.07, 0.065 + (value - maximum) * 0.033)) +
                    0.029 * Number(safe);
            if (role === "1_1" && severe) tempo += 0.074;
            if (role === "4_1" && bonus) tempo += 0.04 * bonus;
        }
        o.tableScore += long * payout * (late ? 0.35 : 1) + planner * tempo;
    }
}

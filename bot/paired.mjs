import { decodeNetwork, prepare } from "./network.mjs";
import { pairGain } from "./table-policy-weights.mjs";
import { features } from "./paired-input.mjs";
const mix = 0.47;
const net = decodeNetwork(pairGain);
const reg = 1,
    initiative = 1,
    pick = 0.012,
    event = 0.008,
    discount = 1,
    weights = 0.6;
// The paired network compares alternative picks from one position.
// Reprice a safe finish only if it has a plausible winning score
export function adjust(ctx, o) {
    const { me, rivals, player, room, setup, api } = ctx;
    const role = o.role;
    const rank = +role[0];
    const safe = o.safeFinish;
    const { hit, fee } = o.table;
    const danger = Math.min(...rivals.map((p) => p.left));
    const race = o.race;
    if (mix) {
        const input = [
            role,
            o.builds,
            o.resource,
            o.score,
            o.draftScore ?? 0,
            o.ability,
            o.risk,
            o.resources,
            o.drawCount,
            race?.total ?? 0,
            o.finish?.chance ?? 0,
            o.table.expected,
            hit,
            fee,
            o.tableScore,
            o.extraIncome || 0,
            o.reply?.pressure || 0,
            o.scenario?.assassination || 0,
            o.reply?.damage || 0,
            o.estimate?.chance || 0,
            +!!safe,
            +!!o.safeSearch,
        ];
        const x = features(
            api,
            setup,
            me,
            rivals,
            player.hand,
            ctx.draftPosition,
            room.roundNumber,
            room.buildingBan,
            room.characterFace,
            room.tax,
            player.choose,
            input
        );
        const scale = ctx.closest === 1 ? 0.27 : ctx.closest === 2 ? 0.16 : ctx.closest === 3 ? 0.115 : 0.085;
        const next = prepare(net, x)([])[0] * scale;
        o.paired = next;
        o.tableScore += mix * (next - o.tableScore);
    }
    if (ctx.closest > 2) {
        if (role === "1_4") o.tableScore += pick;
        if (role === "9_2" || (role === "9_4" && !player.hand.some((c) => c.cost <= 2))) o.tableScore += event;
        if (role === "7_2") o.tableScore -= 0.018 * discount;
        if (role === "4_1" && ctx.draftPosition > 1) o.tableScore += reg * 0.011;
    }
    const target = Math.max(
        ...rivals.map(
            (p) => p.points + (p.ready ? setup.rules.bonuses.firstCity : 0) + Math.min(4, p.gold + (p.cards ? 2 : 0))
        )
    );
    if (race && race.total >= target - 3) {
        const early = Math.max(0, 6 - rank);
        o.tableScore +=
            initiative * ((safe ? 0.05 : 0) + 0.014 * early + (rank === 1 ? 0.046 : 0)) * (danger === 1 ? 1 : 0.56);
    }
    if (ctx.closest === 1 && role === "7_1") o.tableScore += weights * 0.045;
    if (role === "3_2" && ctx.closest > 1) o.tableScore += weights * 0.01;
}

import { decodeNetwork, prepare } from "./network.mjs";
import { moneyfull } from "./table-policy-weights.mjs";
const tol = 0.045;
const value = decodeNetwork(moneyfull);
// Predict the difference between gold and a draw before any cards
// are revealed. Keep the ordinary plan on close calls
import { liquidity } from "./liquidity.mjs";
import { plan } from "./plans.mjs";
import { income } from "./characters.mjs";
export function finance(ctx, move) {
    const { room, player, me, rivals, api, setup } = ctx;
    if (ctx.players !== 5 || move.event !== "take-resources" || room.phase !== 2 || !room.districtDeckCount || ctx.peek || move.drawPlan)
        return move;
    const role = room.currentCharacter;
    const marked = room.blackmailed?.includes(role);
    if (
        (room.witched === role && room.witchedstate === 2) ||
        (marked && role === "7_1") ||
        move.finish?.chance ||
        (move.event === "take-resources" && move.target && move.reserve)
    )
        return move;
    const earnings = room.incomeAction ? income(ctx, role) : 0;
    const extra = marked ? (role === "6_4" ? 2 : role === "6_1" ? 1 : 0) : 0;
    const builds = (amount) =>
        plan(ctx, me.gold + earnings + amount + extra, role, marked ? 1 : room.buildDistricts, amount, {
            budgetedIncome: earnings,
        });
    const coins = api.getResourceGold(me.city, setup.rules);
    const plans = [builds(0), builds(room.banditShareSlot === me.slot ? Math.ceil(coins / 2) : coins)].map((z) =>
        !z ? null : [z.builds, z.score.total, z.priority, z.gold, z.extraIncome, +z.wins]
    );
    const choice = move.args[0];
    const row = {
        round: room.roundNumber,
        role,
        earnings,
        extra,
        action: player.action,
        plans,
        choice,
        final: ctx.final,
        marked: !!marked,
        witch: false,
        warrant: room.magistrated?.includes(role),
        share: room.banditShareSlot === me.slot,
        foes: ctx.rivals.map((p) => +!!room.playerCharacter[p.slot]?.includes(0)),
        stats: [
            move.coinValue ?? 0,
            move.draw ?? 0,
            move.finish?.chance ?? 0,
            move.growth?.chance ?? 0,
            move.forecast?.value ?? 0,
            move.estimate?.chance ?? 0,
            +!!move.nextRoundRisk,
        ],
    };
    const features = liquidity(api, setup, me, rivals, player.hand, row);
    const delta = prepare(value, features)([])[0];
    const next = delta > tol ? "coins" : delta < -tol ? "card" : choice;
    if (next === choice) return move;
    return {
        event: "take-resources",
        args: [next],
        reason: "Сравнить результат хода при доборе и при получении монет",
        delta,
        plans,
    };
}

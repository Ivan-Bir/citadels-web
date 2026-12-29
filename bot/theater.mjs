import {rankRoles} from "./roles.mjs";
import {theaterDraft} from "./scenarios.mjs";

function publicValue(ctx, seat, plan) {
    const {role, gain, finish} = plan;
    let value = gain + 5 * finish;
    if (role === "8_3" && seat.left <= 2) value += 4;
    if (role === "1_3" && !ctx.room.buildingBan) value += 3;
    if (role === "4_1" && ctx.room.king !== seat.slot)
        value += 5 * ctx.api.countDistricts(seat.city, "memorial");
    return value;
}

// Compare every pick-and-swap pair against keeping the best offered role
// Later seats see a different offer for every card we take
function bestSwap(ctx, ranking, forecasts, own) {
    const {room} = ctx;
    const hold = ranking[0].score;
    let best;
    for (const pick of ranking) {
        const tree = forecasts.get(pick.role);
        if (!tree) continue;
        const {holders} = tree.result;
        for (const p of ctx.rivals) {
            if (room.playerSlots[p.slot] == null) continue;
            const outlook = tree.outlook[p.slot];
            const given = publicValue(ctx, p, outlook[pick.role]);
            const pressure = p.ready || p.slot === ctx.threatSlot ? 0.8 : 0.25;
            let gain = 0, denial = 0, downside = 0;
            for (const role in holders) {
                const chance = holders[role]?.[p.slot] ?? 0;
                if (!chance) continue;
                const change = own[role] - hold;
                gain += chance * change;
                denial += chance * (publicValue(ctx, p, outlook[role]) - given);
                downside += chance * Math.max(0, -change);
            }
            // Picking a weak card deliberately makes the plan depend
            // more on a successful exchange than keeping a useful one
            const value = gain + pressure * denial - 0.25 * downside - 0.2 * Math.max(0, hold - pick.score);
            if (value > 1 && (!best || value > best.value))
                best = {role: pick.role, target: p.slot, value, gain, denial, downside};
        }
    }
    return best;
}

export function planTheater(ctx, ranking, protectedDiscards) {
    const {room, me, player, pickOrder} = ctx;
    if (ctx.players < 4 || !room.playerSlots || !me.city.some(c => c.type === "theater")) return;
    const owners = pickOrder.flatMap(s => room.playerDistricts[s].filter(c => c.type === "theater").map(() => s));
    const position = owners.indexOf(me.slot);
    if (position > 1 || position < 0) return;
    const forecasts = theaterDraft(ctx, protectedDiscards);
    const current = forecasts?.get(ranking[0].role);
    if (!current) return;
    // The crown knows its missing role, except when the last seat
    // can take it from the face-down discard
    const possible = ctx.firstPick && !current.returns ? player.choose
        : room.characterInGame.filter(role => !room.characterFace.includes(role));
    const values = possible.length === player.choose.length ? ranking
        : rankRoles({...ctx, player: {...player, choose: possible}});
    const own = Object.fromEntries(values.map(r => [r.role, r.score]));
    const protect = ranking[0].safeFinish || ranking[0].race?.overtakes;
    const swap = !position && !protect ? bestSwap(ctx, ranking, forecasts, own) : undefined;
    if (swap) {
        const index = ranking.findIndex(r => r.role === swap.role);
        if (index) ranking.unshift(...ranking.splice(index, 1));
    }
    if (!swap && owners[1] !== me.slot) return;
    const target = swap?.target ?? owners[0];
    return {swap, own, protect, role: ranking[0].role, target, owner: room.playerSlots[target]};
}

export function useTheater(ctx, draft, acceptedTarget) {
    const {room, slot, player} = ctx;
    const plan = draft?.theater;
    const {position, total} = room.theaterAction ?? {};
    const received = player.character[0];
    function select(target, reason, theater) {
        // A recovering worker knows the accepted exchange, even if its
        // ranking of two close alternatives differs from the prior host
        const actual = acceptedTarget ?? target;
        if (draft && position === total && actual !== slot)
            draft.transfer = {target: actual, owner: room.playerSlots[actual], role: received};
        else if (position === 2 && total === 2 && plan && plan.target !== slot &&
            received !== plan.role && plan.owner != null && plan.owner === room.playerSlots[plan.target])
            draft.transfer = {target: plan.target, owner: plan.owner, role: plan.role};
        return {event: "theater-action", args: [actual], reason, ...(theater ? {theater} : {})};
    }
    if (plan && plan.owner != null && room.playerSlots?.[plan.target] === plan.owner) {
        if (plan.swap && position === 1 && received === plan.role) {
            return select(plan.target, "Обменять роль с учётом планов обоих городов", plan.swap);
        }
        // With exactly one prior action, a changed card tells us where
        // our original one went. Multiple unseen swaps are ambiguous
        if (position === 2 && received !== plan.role && plan.target !== slot) {
            const undo = plan.protect || plan.own[received] < plan.own[plan.role];
            if (undo) return select(plan.target, "Вернуть более выгодную роль вторым обменом");
        }
    }
    return select(slot, "Оставить выбранную роль");
}

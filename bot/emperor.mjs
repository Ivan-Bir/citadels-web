import {cardValue, usableCards} from "./position.mjs";
import {goldUtility, income} from "./economy.mjs";
import {plan} from "./plans.mjs";
import {retained} from "./characters.mjs";
import {changedStanding, endRoundResult, withBanditGain} from "./standings.mjs";

// Compare the payment against the same turn without it. An unknown card
// can replenish the hand, but cannot fund a particular build in advance.
function paymentValues(ctx, budget, limit) {
    const {me, api} = ctx;
    const funded = {...ctx, me: {...me, gold: budget}, room: {...ctx.room, king: null, incomeAction: false}};
    const current = plan(funded, budget, "4_2", limit, 0, {incomeTaken: true});
    const extra = plan(funded, budget + 1, "4_2", limit, 0, {incomeTaken: true});
    const gain = Math.max(0, (extra?.priority ?? 0) - (current?.priority ?? 0));
    const coin = goldUtility(funded, 1, "4_2") + Math.min(2, gain);
    const need = !usableCards(funded, "4_2").length;
    const card = ctx.final && (!limit || ctx.room.buildingBan)
        ? api.countDistricts(me.city, "map_room")
        : Math.max(need ? 1.5 : 0, cardValue(funded, "transfer", "4_2"));
    return {coin, card, current, extra};
}

// Also used when another seat estimates who might receive the crown.
// This part needs no knowledge of the Emperor's hand.
export function crownTerms(ctx, actor, recipient, closing, threatSlot) {
    const {pickOrder, players, api, weights} = ctx;
    const distance = (pickOrder.indexOf(actor.slot) - pickOrder.indexOf(recipient.slot) + players) % players;
    const nextPick = closing ? null : distance + 1;
    const access = closing ? 0 : (players - nextPick) / Math.max(1, players - 2) *
        ((actor.ready ? 1.2 : 0.6) + weights.crown + (ctx.fiveSeat?1.35:0));
    const memorial = api.countDistricts(recipient.city, "memorial");
    const risk = closing ? 5 * memorial : (recipient.ready ? 0.8 : recipient.slot === threatSlot ? 0.12 : 0)
        + (recipient.ready ? 5 : 0.1) * memorial;
    // An unrevealed player two spaces from the end can build at a
    // later rank, then take the first safe role with the new crown
    const pending = ctx.room.phase === 1 || ctx.room.playerCharacter[recipient.slot].includes(0);
    const races = recipient.ready || pending && recipient.left === 2 && recipient.cards > 0 &&
        !ctx.room.buildingBan && !ctx.room.nextRoundBuildingBan;
    const lead = recipient.points - Math.max(...[ctx.me, ...ctx.rivals]
        .filter(p => p.slot !== recipient.slot).map(p => p.points));
    const tempo = !closing && races && lead > 0 ? Math.min(2, 0.5 + lead / 3) : 0;
    return {nextPick, access, risk: risk + tempo};
}

// Compare the best guaranteed finish after each transfer. The crown
// moves before construction. Only a coin can fund a known district
function closingResult(ctx, recipient, payment, budget, limit) {
    const {api, room} = ctx;
    const king = recipient.slot;
    const rivals = ctx.rivals.map(p => {
        if (p.slot !== king && p.slot !== room.king) return p;
        const gold = p.gold - Number(p.slot === king && payment === "coin");
        const cards = p.cards - Number(p.slot === king && payment === "card");
        const {total} = changedStanding(ctx, p, p.city, gold, cards, king);
        return {...p, gold, cards, points: total};
    });
    const gross = room.tookResource ? 0 : api.getResourceGold(ctx.me.city, ctx.setup.rules);
    const coins = retained(ctx, gross);
    const next = withBanditGain({...ctx, room: {...room, king}, rivals}, gross - coins);
    const gold = budget + coins + Number(payment === "coin");
    const line = plan(next, gold, "4_2", limit, coins, {
        budgetedIncome: room.incomeAction ? income(ctx, "4_2") : 0, includePass: true
    });
    const maps = payment === "card" ? api.countDistricts(line.city, "map_room") : 0;
    if (!maps) return line.result;
    return endRoundResult(next, {...line.standing, total: line.standing.total + maps});
}

export function emperorChoice(ctx, {collect = true, limit = ctx.room.buildDistricts,
    budget = ctx.me.gold + (ctx.room.incomeAction ? income(ctx, "4_2") : 0)} = {}) {
    const {me, room, api, rivals} = ctx;
    const values = collect ? paymentValues(ctx, budget, limit) : null;
    const candidates = rivals.filter(p => p.slot !== room.king);
    let best;
    for (const p of candidates) {
        const payments = [];
        if (collect && p.gold) payments.push("coin");
        if (collect && p.cards) payments.push("card");
        if (!payments.length) payments.push(null);
        for (const payment of payments) {
            const build = payment === "coin" ? values.extra : values?.current;
            const closing = ctx.final || build?.score.citySize >= room.citySize;
            const {nextPick, access, risk} = crownTerms(ctx, me, p, closing, ctx.threatSlot);
            const resource = payment ? values[payment] : 0;
            const denied = closing && payment ? api.countDistricts(p.city,
                payment === "coin" ? "imperial_treasury" : "map_room") : 0;
            const score = resource + access - risk + denied;
            const result = ctx.final && collect ? closingResult(ctx, p, payment, budget, limit) : 0;
            if (!best || result > best.result || result === best.result &&
                (score > best.score || score === best.score && p.strength < best.strength))
                best = {slot: p.slot, payment, nextPick, resource, access, risk, score, result, strength: p.strength};
        }
    }
    return best;
}

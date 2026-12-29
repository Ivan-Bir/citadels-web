import {collectGold, income} from "./characters.mjs";
import {endTurnIncome, firstBuilds, projectedScore} from "./plans.mjs";
import {changedStanding, compareStanding, lastReply, publicStanding} from "./standings.mjs";

const marshal = "8_3";

// The price includes the Wall, but the eligibility limit does not.
// A Quarry only helps with construction, never with a capture
function targets(ctx) {
    const {api, room} = ctx;
    const list = [];
    for (const p of ctx.rivals) {
        if (!p.left || api.getRankEightProtection(room, p.slot)) continue;
        const wall = api.getGreatWallCount(p.city);
        for (const [index, card] of p.city.entries()) {
            const cost = card.cost + Number(card.decoration || 0);
            if (cost > 3 || api.getKeepProtection(p.city, index)) continue;
            const price = cost + wall;
            const city = p.city.toSpliced(index, 1);
            const gold = p.gold + (room.banditShareSlot === p.slot ? Math.ceil(price / 2) : price);
            list.push({p, index, price, city, gold,
                card: card.type === "winery" ? {...card, wineAge: 0} : card});
        }
    }
    return list;
}

// A capture removes a rival district and leaves the normal build
// available. The payment, including any wall, goes to the other city
export function captureSwing(ctx, actor, others, cash) {
    const incomeGold = ctx.api.getCharacterIncome(actor.city, marshal);
    let best = 0;
    for (const {p, card, city, gold, price} of targets({...ctx, rivals: others})) {
        if (price > cash + incomeGold || !ctx.api.canAddDistrict(actor.city, card.type, ctx.setup.rules)) continue;
        const expanded = actor.city.concat(card);
        const own = changedStanding(ctx, actor, expanded, cash + incomeGold - price);
        const lost = p.points - changedStanding(ctx, p, city, gold).total;
        const close = ctx.api.getCityDistrictCount(expanded) >= ctx.room.citySize;
        best = Math.max(best, own.total - actor.points - actor.treasury * (cash + incomeGold - actor.gold)
            + lost + (close ? ctx.setup.rules.bonuses.firstCity : 0) + Number(p.ready) * 2);
    }
    return best;
}

// A public finishing threat needs no assumptions about the Marshal's hand
export function canCloseByCapture(ctx, seat, others, gold) {
    if (!seat.ready) return false;
    return targets({...ctx, rivals: others}).some(({card, price}) =>
        price <= gold && ctx.api.canAddDistrict(seat.city, card.type, ctx.setup.rules) &&
        ctx.api.getCityDistrictCount([...seat.city, card]) >= ctx.room.citySize);
}

// One capture, one build and a single collection of military income can
// all occur in different orders. Compare the resulting cities, including
// the former owner's gold, before choosing the first command
export function marshalFinish(ctx, budget = ctx.me.gold, drafting = false) {
    const {me, api, room, player, rivals} = ctx;
    if (!ctx.final && me.left > 2) return;
    const canSeize = drafting || player.action === "marshal-action";
    const offers = canSeize ? targets(ctx) : [];
    if (canSeize && !offers.length) return;
    const standings = new Map();
    function strongest(target, tax) {
        // A tax from the proposed build may reach the Collector before
        // the final comparison. A capture itself never adds to the pot
        const key = (target ? target.p.slot + "/" + target.index : "-") + "/" + tax;
        if (standings.has(key)) return standings.get(key);
        const after = tax ? {...ctx, room: {...room, tax: (room.tax ?? 0) + tax}} : ctx;
        const best = rivals.reduce((top, p) => {
            const other = p === target?.p ? target : p;
            const score = drafting ? (other === p ? publicStanding(p) : changedStanding(ctx, p, other.city, other.gold))
                : lastReply(after, p, other.city, other.gold, p.cards);
            return !top || compareStanding(score, top) > 0 ? score : top;
        }, null);
        standings.set(key, best);
        return best;
    }
    let best;
    function consider(city, hand, gold, collect, target, first, build) {
        if (!ctx.final && api.getCityDistrictCount(city) < room.citySize) return;
        if (collect) gold += income(ctx, marshal, city);
        const {relief, court} = endTurnIncome(ctx, city, gold);
        gold += relief + court;
        const own = {...projectedScore(ctx, city, hand, gold), gold};
        const opponent = strongest(target, build?.taxes ?? 0);
        const result = Math.sign(compareStanding(own, opponent));
        if (result < 0) return;
        const lead = own.total - opponent.total;
        if (best && (best.result > result || best.result === result &&
            (best.lead > lead || best.lead === lead && compareStanding(best.own, own) >= 0))) return;
        best = {first, result, lead, own, target: target?.p.slot, captured: target?.card.type, builds: build?.builds ?? []};
    }
    function search(city, hand, gold, collect, target, first, build) {
        consider(city, hand, gold, collect, target, first, build);
        if (target && build) return;
        if (!target) for (const offer of offers) {
            if (offer.price > gold || !api.canAddDistrict(city, offer.card.type, ctx.setup.rules)) continue;
            const move = {event: "seize-district", args: [offer.p.slot, offer.index]};
            search([...city, offer.card], hand, gold - offer.price, collect, offer, first ?? move, build);
            // The seized reserve can finance a build only after payment
            // Keep the line without a withdrawal for tax and relief
            if (api.getCatacombsGold(offer.card) && (drafting || offer.card.actionsUsed?.catacombs !== room.turnId)) {
                const spent = {...offer.card, catacombsGold: api.getCatacombsGold(offer.card) - 1,
                    actionsUsed: {...offer.card.actionsUsed, catacombs: room.turnId}};
                search([...city, spent], hand, gold - offer.price + 1, collect, offer, first ?? move, build);
            }
        }
        if (!build && hand.length) {
            // Recompute the legal builds after a capture, including the
            // Mirror Hall's new source indices and the duplicate limit
            const state = target ? {...ctx, me: {...me, city, gold},
                rivals: rivals.map(p => p === target.p ? {...p, city: target.city, gold: target.gold} : p)} : ctx;
            for (const step of firstBuilds(state, gold, marshal, drafting ? 1 : room.buildDistricts)) {
                if (step.warrant?.chance) continue;
                search(step.city, step.hand, step.gold, collect, target, first ?? step.first, step);
            }
        }
        const extra = collect && income(ctx, marshal, city);
        if (extra) search(city, hand, gold + extra, false, target,
            first ?? collectGold(ctx), build);
    }
    search(me.city, player.hand, budget, drafting || room.incomeAction, null, null, null);
    return best;
}

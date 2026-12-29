import {banditRecipient, possibleRoles, rivalCanAct} from "./characters.mjs";

// Exact public tie breakers, in the order used by GameState.getWinners
export function compareStanding(a, b) {
    return a.total - b.total || a.nominal - b.nominal || a.gold - b.gold;
}

export function publicStanding(p) {
    return {total: p.points, nominal: p.city.reduce((sum, c) => sum + c.cost, 0), gold: p.gold};
}

// Preserve existing bonuses unrelated to the district, including points
// already earned by the Moneylender. No assumption about a secret vault
export function changedStanding(ctx, p, city, gold, cards = p.cards, king = ctx.room.king) {
    const score = (districts, balance, count, crown) => ctx.api.calculateDistrictScore(districts, {
        gold: balance, handCount: count, crowned: crown === p.slot,
        allColorsBonus: ctx.setup.rules.bonuses.allColors
    });
    return {gold, nominal: city.reduce((sum, c) => sum + c.cost, 0),
        total: p.points + score(city, gold, cards, king) - score(p.city, p.gold, p.cards, ctx.room.king)};
}

// Apply only future transfers. The public score already contains all
// payments actually received, including Treasury and Map Room points
export function withBanditGain(ctx, gold, cards = 0) {
    if (!gold && !cards) return ctx;
    const recipient = banditRecipient(ctx.room);
    if (recipient == null || recipient === ctx.me.slot) return ctx;
    return {...ctx, rivals: ctx.rivals.map(p => {
        if (p.slot !== recipient) return p;
        const after = changedStanding(ctx, p, p.city, p.gold + gold, p.cards + cards);
        return {...p, points: after.total, gold: after.gold, cards: p.cards + cards};
    })};
}

export function endRoundStanding(ctx, p, city = p.city, gold = p.gold) {
    const final = ctx.api.endRoundCity(city);
    return final === p.city && gold === p.gold ? publicStanding(p) : changedStanding(ctx, p, final, gold);
}

// A shared first place is preferable to a loss, but an outright win
// still beats it. Include the recipient when pricing a confiscation
export function endRoundResult(ctx, own, recipient) {
    const worst = Math.min(...ctx.rivals.map(p => compareStanding(own,
        recipient && ctx.room.playerCharacter[p.slot].includes("1_3") ? recipient : endRoundStanding(ctx, p))));
    return worst > 0 ? 1 : worst === 0 ? 0.5 : 0;
}

// After an earlier rank the same reply is possible if every intervening
// character is known to be out of play. Unknown discards do not count
export function rankNineNext(ctx) {
    const {room} = ctx;
    if (room.currentCharacter?.[0] === "8") return true;
    if (room.phase !== 2 || ctx.players < 4 || !room.characterInGame[8]) return false;
    const index = room.characterInGame.indexOf(room.currentCharacter);
    const possible = possibleRoles(ctx);
    return index >= 0 && index < 7 && room.characterInGame.slice(index + 1, 8)
        .every(role => !possible.includes(role) || role === room.assassined);
}

export function margin(ctx, own, target, changed) {
    const ninth = rankNineNext(ctx);
    const rivals = ctx.rivals.map(p => {
        if (p === target) return changed;
        if (ninth && ctx.room.playerCharacter[p.slot].includes(0))
            return lastReply(ctx, p, p.city, p.gold, p.cards);
        return endRoundStanding(ctx, p);
    });
    const best = rivals.reduce((a, b) => compareStanding(a, b) >= 0 ? a : b);
    return {lead: own.total - best.total, result: Math.sign(compareStanding(own, best))};
}

// The second decoration earns a pair bonus. The first can be neutral
// or even lose a Basilica point, so compare the whole sequence to a pass
export function decorations(city, gold, remaining, evaluate) {
    let best = {...evaluate(city, gold), gold};
    function search(current, balance, left, first) {
        if (!left || !balance) return;
        for (const [i, card] of current.entries()) {
            const next = current.with(i, {...card, decoration: Number(card.decoration || 0) + 1});
            const result = {...evaluate(next, balance - 1), gold: balance - 1};
            if (compareStanding(result, best) > 0) best = {...result, index: first ?? i};
            search(next, balance - 1, left - 1, first ?? i);
        }
    }
    search(city, gold, remaining);
    return best;
}

// After rank eight a single unrevealed seat can still spend its resource
// before scoring. With a hidden assassination the seat might never act
export function hasLastReply(ctx, player) {
    const {room} = ctx;
    const last = room.characterInGame[8];
    if (!last || !rankNineNext(ctx) || room.witched === last) return false;
    const possible = possibleRoles(ctx);
    const possibleKill = possible.includes(room.assassined) && !ctx.player.character.includes(room.assassined);
    return !possibleKill && rivalCanAct(ctx, last, player, possible);
}

export function lastReply(ctx, player, city, gold, cards) {
    const {room, api} = ctx;
    const evaluate = (districts, balance) => changedStanding(ctx, player, api.endRoundCity(districts), balance, cards);
    if (!hasLastReply(ctx, player)) return evaluate(city, gold);
    const last = room.characterInGame[8];
    const coins = api.getResourceGold(city, ctx.setup.rules);
    const budget = gold + (room.banditShareSlot === player.slot ? Math.ceil(coins / 2) : coins);
    if (last === "9_1") return decorations(city, budget, 2, evaluate);
    const neighbor = ctx.pickOrder.indexOf(player.slot);
    const adjacent = [ctx.pickOrder.at(neighbor - 1), ctx.pickOrder[(neighbor + 1) % ctx.players]];
    const queen = last === "9_2" && adjacent.some(slot => room.playerCharacter[slot].includes(room.characterInGame[3]));
    const extra = last === "9_3" ? room.tax : queen ? 3 : 0;
    return evaluate(city, budget + (room.banditShareSlot === player.slot ? Math.ceil(extra / 2) : extra));
}

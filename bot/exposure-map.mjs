import { context } from "./position.mjs";
import { draftTree } from "./scenarios.mjs";
import { replyHands } from "./replies.mjs";
import { targets } from "./roles.mjs";
import { bit } from "./network.mjs";
const floor = 0.14;
const first = 1.3;
const second = 1.5;
const prior = 0.08;
// Reconstruct a possible attack from the attacker's public position,
// candidate offer and one legal hand sample. Blend it with the population
// forecast, since we cannot see their actual cards or chosen target
export function hazards(ctx, ranking) {
    const { room, setup, api, player, pickOrder, slot, draftPosition, weights } = ctx;
    const roles = room.characterInGame;
    const cache = new Map(),
        seat = new Map();
    if (!ranking.every((o) => o.table)) return;
    const useOne = first && ["1_1", "1_2", "1_3"].includes(roles[0]);
    const useTwo = second && ["2_1", "2_2"].includes(roles[1]);
    if (!useOne && !useTwo) return;
    function scenario(index, mask, rank) {
        const actor = pickOrder[index];
        const key = (index * 512 + mask) * 4 + rank;
        if (cache.has(key)) return cache.get(key);
        const role = roles[rank - 1],
            choose = roles.filter((r) => mask & bit(r));
        const face = room.characterFace;
        if (!seat.has(actor)) {
            const p = ctx.rivals.find((r) => r.slot === actor);
            const hand = replyHands(ctx, p, 1)[0].hand;
            const knownHands = ctx.seenBy?.[actor] ? { [slot]: ctx.seenBy[actor] } : {};
            const base = context(api, {
                room,
                setup,
                player: { hand, character: [], choose, action: "choose" },
                slot: actor,
                knownHands,
            });
            seat.set(actor, base);
        }
        const base = seat.get(actor);
        const hiddenDiscards = index === 0 ? roles.filter((r) => !(bit(r) & mask) && !face.includes(r)) : [];
        const unusedRole = index === 4 ? choose.find((r) => r !== role) : undefined;
        const turn = {
            ...base,
            weights: {
                ...weights,
                cityIncome: base.closest <= 1 || base.me.left <= 2 ? 0 : 1.2,
                cityGrowth: base.closest <= 1 || base.me.left <= 2 ? 1.8 : 0,
            },
            room: { ...room, currentPlayer: actor },
            player: { ...base.player, choose },
        };
        const tree = draftTree(turn, [], role)?.get(role);
        const action = {
            "1_1": "assassin-action",
            "1_2": "witch-action",
            "1_3": "magistrate-action",
            "2_1": "thief-action",
            "2_2": "blackmailer-action",
        }[role];
        const character = Object.fromEntries(pickOrder.map((s) => [s, [s === actor ? role : 0]]));
        const next = {
            ...turn,
            hiddenDiscards,
            unusedRole,
            room: {
                ...turn.room,
                phase: 2,
                currentCharacter: role,
                playerCharacter: character,
                assassined: null,
                witched: null,
                tookResource: true,
                buildDistricts: 1,
            },
            player: { ...base.player, action, character: [role] },
        };
        if (tree) {
            next.scenario = tree.result;
            next.outlook = tree.outlook;
        }
        if (role === "1_1" || role === "1_2" || role === "1_3") {
            const at = context(api, {
                room: next.room,
                setup,
                slot: actor,
                player: next.player,
                knownHands: base.knownHands,
                hiddenDiscards,
                unusedRole,
            });
            Object.assign(next, at);
        }
        if (role === "1_2") next.me = { ...next.me, gold: next.me.gold + 2 };
        const draft = {
            offers: choose,
            before: pickOrder.slice(0, index),
            firstSlot: pickOrder[0],
            lastPickSlot: pickOrder[4],
        };
        const list = targets(next, draft, rank === 2);
        const prob = [];
        for (const [i, row] of list.entries())
            prob[bit(row.role)] =
                role === "2_2" && i < 2 ? 0.75 : role === "1_3" && i < 3 ? (i === 0 ? 0.6 : 0.2) : +(i === 0);
        cache.set(key, prob);
        return prob;
    }
    for (const o of ranking) {
        const k = bit(o.role),
            paths = o.table.paths;
        const t = paths.reduce((a, p) => a + p.mass, 0);
        const attacks = new Map();
        for (const z of paths) {
            let mask = z.held | z.rest;
            for (const [j, r] of z.who.entries()) {
                if (((r === 1 && useOne) || (r === 2 && useTwo)) && k > r) {
                    const key = (j * 512 + mask) * 4 + r;
                    const item = attacks.get(key) ?? { i: j, mask, r, p: 0, prob: r === 1 ? z.t1[k] : z.t2[k] };
                    item.p += z.mass / t;
                    attacks.set(key, item);
                }
                mask ^= r;
            }
        }
        let adjust = 0,
            tax = 0;
        for (const { i, mask, r, p, prob } of attacks.values()) {
            if (p < prior) continue;
            const pred = scenario(i, mask, r)[k] ?? 0;
            const change = (pred - (prob ?? 0)) * p * (1 - floor);
            if (r === 1) adjust += change;
            else tax += change;
        }
        o.table.predicted = o.table.hit + adjust;
        o.table.forecastTax = o.table.fee + tax;
        const w = ctx.closest === 1 ? 0.3 : ctx.closest === 2 ? 0.195 : 0.128;
        const risk = roles[0] === "1_1" ? 1 : roles[0] === "1_2" ? 0.82 : 0.45;
        const loss = roles[1] === "2_1" ? 0.26 * Math.min(4, ctx.me.gold) : 0.3 + 0.08 * ctx.me.gold;
        o.tableScore -= w * (first * risk * adjust + second * loss * tax);
    }
    return cache.size;
}

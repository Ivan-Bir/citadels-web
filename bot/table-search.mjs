import { transfer } from "./transfer.mjs";
import { houseDiscard, knownHouseDiscard } from "./observations.mjs";
import { team } from "./team.mjs";
import { incoming } from "./guard.mjs";
import { distributionValue } from "./tactics.mjs";
import { adjust } from "./paired.mjs";
import { hazards } from "./exposure-map.mjs";
import { rerank } from "./advantage.mjs";
import { spyExposure } from "./counterpick.mjs";
import { privateCards } from "./draft-features.mjs";
import { optionVector, tableBoard, actionShape } from "./table-features.mjs";
import { decodeNetwork, prepare, members, mask, bit, rankIndex, onehot, probabilities } from "./network.mjs";
import { pChoose, pStrike, tableQ } from "./table-policy-weights.mjs";

const choose = decodeNetwork(pChoose);
const strike = decodeNetwork(pStrike);
const gain = decodeNetwork(tableQ);
const pickTemp = 0.78;
// Condition each seat on the offer they would see. This gives us a joint
// distribution for role ownership rather than independent seat forecasts
function model(ctx, protectedDiscards) {
    const { room, me, rivals, setup, api, player, pickOrder, draftPosition: position } = ctx;
    const seats = pickOrder.map((s) => (s === me.slot ? me : rivals.find((p) => p.slot === s)));
    const roles = room.characterInGame;
    const face = mask(room.characterFace),
        pool = mask(roles) ^ face;
    const ours = mask(player.choose),
        missing = pool ^ ours;
    if (members[pool].length !== 7 || members[ours].length !== 6 - position) return;
    const pub = seats.map((p, i) => tableBoard(api, setup, room.roundNumber, room.buildingBan, room.tax, seats, i));
    const value = prepare(gain, [...pub[position], ...privateCards(api, setup, me, player.hand), ...onehot(face)]);
    const policy = pub.map((x) => prepare(choose, x)),
        attack = pub.map((x) => prepare(strike, x));
    const memory = new Map();
    function at(index, offer) {
        const key = index * 512 + offer;
        if (memory.has(key)) return memory.get(key);
        const values = probabilities(policy[index](actionShape(0, offer, face)), offer, pickTemp, 0.04);
        function target(rank) {
            const targets = pool & ~((rank << 1) - 1);
            if (!targets || !(offer & rank)) return [];
            return probabilities(attack[index](actionShape(rank, offer, face)), targets, 1, 0.07);
        }
        const result = { values, first: target(1), second: target(2) };
        memory.set(key, result);
        return result;
    }
    // A player cannot see the random discard. Sum over all ways that
    // the seats before us could have left exactly the observed offer
    const house = houseDiscard(room);
    const forced = knownHouseDiscard(ctx, house);
    let prior = [];
    for (const k of members[missing]) {
        const id = roles[rankIndex(k)];
        if (forced && id !== forced) continue;
        if (!house && (protectedDiscards.includes(id) || (setup.rules.preventRoyalDiscard && ["4_1", "4_3"].includes(id))))
            continue;
        // The first player has full information about the discarded card
        prior.push({ mass: 1, rest: pool ^ k, held: 0, who: [], t1: [], t2: [] });
    }
    function next(before, j, forced) {
        const after = [];
        for (const z of before) {
            const p = forced ? null : at(j, z.rest);
            for (const k of members[forced || z.rest]) {
                if (j < position && k & ours) continue;
                const mass = z.mass * (p ? p.values[k] : 1);
                if (mass < 1e-12) continue;
                const who = z.who.slice();
                who.push(k);
                after.push({
                    mass,
                    rest: z.rest ^ k,
                    held: z.held | k,
                    who,
                    t1: k === 1 && p ? p.first : z.t1,
                    t2: k === 2 && p ? p.second : z.t2,
                });
            }
        }
        return after;
    }
    for (let j = 0; j < position; j++) prior = next(prior, j);
    const total = prior.reduce((n, p) => n + p.mass, 0);
    if (!total) return;
    const markers = (held, a, b) => [
        ...onehot(held),
        a,
        b,
        a * Number(roles[0] === "1_1"),
        a * Number(roles[0] === "1_2"),
        a * Number(roles[0] === "1_3"),
        b * Number(roles[1] === "2_1"),
        b * Number(roles[1] === "2_2"),
        b * Number(roles[1] === "2_4"),
    ];
    return function price(option) {
        const k = bit(option.role);
        const input = optionVector(api, setup, me, option.role, option);
        let paths = next(prior, position, k);
        for (let j = position + 1; j < 5; j++) paths = next(paths, j);
        const outcomes = new Map();
        let hit = 0,
            fee = 0;
        const targets = new Map();
        for (const z of paths) {
            const mass = z.mass / total;
            const hazard = roles[0] === "1_4" ? 0 : z.t1[k] ?? 0;
            const tax = roles[1] === "2_3" ? 0 : (z.t2[k] ?? 0) * (roles[0] === "1_1" ? 1 - (z.t1[2] ?? 0) : 1);
            hit += hazard * mass;
            fee += tax * mass;
            const option = outcomes.get(z.held) ?? { mass: 0, a: 0, b: 0 };
            option.mass += mass;
            option.a += mass * hazard;
            option.b += mass * tax;
            outcomes.set(z.held, option);
            if (k < 4 || roles[1] === "2_3")
                for (let i = 0; i < 5; i++) {
                    const id = z.who[i];
                    if (id <= k && id !== 2) continue;
                    const p = targets.get(id) ?? { chance: 0, owners: [0, 0, 0, 0, 0] };
                    p.chance += mass;
                    p.owners[i] += mass;
                    targets.set(id, p);
                }
        }
        let expected = 0;
        for (const [held, { mass, a, b }] of outcomes) {
            if (mass < 1e-6) continue;
            const base = value([...input, ...markers(held, 0, 0)])[0];
            const attacked = a > 0 ? value([...input, ...markers(held, 1, 0)])[0] - base : 0;
            const taxed = b > 0 ? value([...input, ...markers(held, 0, 1)])[0] - base : 0;
            expected += mass * base + a * attacked + b * taxed;
        }
        const response = [...targets].map(([id, p]) => ({
            role: roles[rankIndex(id)],
            chance: p.chance,
            owners: Object.fromEntries(p.owners.map((x, i) => [seats[i].slot, x])),
        }));
        const result = { expected, hit, fee, response };
        Object.defineProperties(result, { paths: { value: paths }, order: { value: pickOrder } });
        return result;
    };
}
export function tableSearch(ctx, ranking, protectedDiscards) {
    if (
        ctx.players !== 5 ||
        ctx.room.conspiratorEffects?.length ||
        ctx.player.action !== "choose" ||
        Object.values(ctx.room.playerDistricts).some((city) => city.some((c) => c.type === "theater"))
    )
        return;
    const price = model(ctx, protectedDiscards);
    if (!price) return;
    for (const option of ranking) {
        option.table = price(option);
        const queen = option.role === "9_2" ? 0.05 : option.role === "9_4" ? 0.045 : 0;
        const spy = ctx.room.characterInGame[1] === "2_3" ? option.table.response.find((r) => r.role === "2_3") : null;
        const exposed = spy ? ctx.rivals.reduce((s, p) => s + spyExposure(ctx, p) * (spy.owners[p.slot] ?? 0), 0) : 0;
        option.tableScore = 0.2 * (option.table.expected - queen) + 0.8 * rerank(ctx, option) - 0.018 * exposed;
    }
    for (const o of ranking) adjust(ctx, o);
    for (const o of ranking) distributionValue(ctx, o);
    hazards(ctx, ranking);
    incoming(ctx, ranking);
    team(ctx, ranking);
    transfer(ctx, ranking);
    ranking.sort((a, b) => b.tableScore - a.tableScore);
}

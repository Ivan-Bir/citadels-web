import {draftBoard, choiceFeatures, pairFeatures, privateCards} from "./draft-features.mjs";
import {bit, bits, mask, members, rankIndex, decodeNetwork, prepare, probabilities} from "./network.mjs";
import {choose, strike, pair} from "./duel-policy-weights.mjs";
import {buildLimit, rivalCanAct} from "./characters.mjs";

const pickModel = decodeNetwork(choose);
const targetModel = decodeNetwork(strike);
const roundModel = decodeNetwork(pair);
const all = 255;

// A viewer can rely on the largest group of a single color even when
// subsequent draws are unknown. Each stolen coin also costs us one
export function spyExposure(ctx, observer) {
    const visible = ctx.seenBy?.[observer.slot] ?? [];
    const hits = Math.max(0, ...[4, 5, 6, 8, 9].map(k =>
        visible.filter(t => ctx.api.districts[t].type === k).length));
    if (!hits) return 0;
    const cards = Math.min(hits, ctx.room.districtDeckCount + ctx.room.districtDiscardCount);
    return cards * (observer.cards <= 1 ? 1.55 : 1) + 2 * Math.min(hits, ctx.me.gold);
}

function initiative(ctx, ours, theirs) {
    const {me, rivals: [other], room, player} = ctx;
    const roles = room.characterInGame;
    let value = 0;
    if (roles[0] === "1_2" && roles[3] === "4_1") {
        // The King gets the crown even if the Witch steals the turn
        const crown = Number(!!(ours & 8)) - Number(!!(theirs & 8));
        value += 0.09 * Math.min(1, ctx.closest / 2) * crown;
    }
    // The lowest set bit is the first character called. Acting early
    // matters when one or two builds can protect the city from rank eight
    if (!room.buildingBan && ctx.closest <= 2)
        value += 0.016 * (rankIndex(theirs & -theirs) - rankIndex(ours & -ours));
    if (roles[1] === "2_3" && (theirs & 2))
        value -= spyExposure(ctx, other) * 0.052 * (ours & 1 && roles[0] !== "1_2" ? 0.48 : 1);
    if (roles[2] === "3_2" && me.cards === 1 && (theirs & 4) && !(ours & 3) && player.hand[0]) {
        const card = player.hand[0];
        const priority = card.type === "dragon_gate" ? 9 : card.cost;
        if (priority >= 5) value -= (priority - 4) * 0.043;
    }
    if (room.buildingBan && roles[0] === "1_2" && (theirs & 1) && (ours & 128) &&
        roles[7] === "8_1" && me.city.length) value -= 0.12;
    return value;
}

function opponentPolicy(board) {
    const picks = prepare(pickModel, board);
    const attacks = prepare(targetModel, board);
    const cache = new Map();
    // Each mask occupies eight bits. The key exceeds the width of a JS
    // bitwise operation, so concatenate the fields with multiplication
    return (stage, pool, first, opener = 0, second = 0, ban = 0) => {
        const key = ((((stage * 256 + ban) * 256 + second) * 256 + opener) * 256 + first) * 256 + pool;
        if (!cache.has(key)) {
            const model = stage === 8 ? attacks : picks;
            const x = choiceFeatures(stage, pool, first, opener, second, ban);
            cache.set(key, probabilities(model(x), pool));
        }
        return cache.get(key);
    };
}

// Both the draft and the later call must pick one action across all
// indistinguishable branches. An attack cannot react to a hidden ban
function evaluateOffer(ctx, board, policy) {
    const roles = ctx.room.characterInGame;
    // A non-builder can hold a decoy but cannot trigger a confiscation
    const canHit = roles.map(role => roles[0] !== "1_3" || buildLimit(role) > 0);
    const score = prepare(roundModel, [...board, ...privateCards(ctx.api, ctx.setup, ctx.me, ctx.player.hand)]);
    const cache = new Map();
    function evaluate(ours, theirs, hit) {
        const key = (ours * 256 + theirs) * 512 + hit;
        if (!cache.has(key)) {
            const sign = Math.sign(hit);
            const effect = bits(Math.abs(hit)).map(v => v * sign);
            const delta = score([...pairFeatures(roles, ours, theirs), ...effect, sign])[0];
            cache.set(key, delta + initiative(ctx, ours, theirs));
        }
        return cache.get(key);
    }
    return branches => {
        let sum = 0, mass = 0;
        const gains = new Float64Array(8), odds = new Float64Array(8);
        for (const {p, ours, theirs, opener, second, ban, first, available} of branches) {
            if (p < 1e-9) continue;
            const raw = evaluate(ours, theirs, 0);
            sum += raw * p;
            mass += p;
            for (const k of members[theirs]) odds[rankIndex(k)] += p;
            if (ours & 1) {
                for (const k of members[theirs]) gains[rankIndex(k)] += p * (evaluate(ours, theirs, k) - raw);
            } else if (theirs & 1) {
                const risk = policy(8, available, first, opener, second, ban);
                for (const k of members[ours]) if (canHit[rankIndex(k)])
                    sum += 1.3 * p * (risk[k] ?? 0) * (evaluate(ours, theirs, -k) - raw);
            }
        }
        let named, bonus = -Infinity;
        for (let i = 0; i < 8; i++) if (canHit[i] && odds[i] > 0 && gains[i] > bonus) {
            bonus = gains[i];
            named = i;
        }
        return {value: (sum + (named == null ? 0 : bonus)) / mass, attack: branches[0].ours & 1 ? roles[named] : undefined,
            odds: [...odds].map(p => Math.round(100 * p / mass))};
    };
}

// The crown saw all seven cards and passed six. Either member of the
// missing pair could be the ban. The final chooser sees only two cards
function crownPlans(initial, opener, four, fixed, policy, evaluate) {
    const six = initial ^ opener;
    const missing = six ^ four;
    if (members[missing].length !== 2) return [];
    const first = policy(6, six, six);
    const earlier = members[missing].map(b => ({b, rejected: missing ^ b,
        p: first[b] * policy(5, six ^ b, six, b)[missing ^ b]}));
    const plans = [];
    for (const choice of members[four]) {
        if (fixed && fixed !== choice) continue;
        for (const ban of members[four ^ choice]) {
            const two = four ^ choice ^ ban;
            const cases = [];
            for (const {b, rejected, p} of earlier) {
                const last = policy(2, two, six, b, 0, rejected);
                for (const d of members[two]) cases.push({p: p * last[d], ours: opener | choice, theirs: b | d,
                    opener: b, second: d, ban: rejected, first: six, available: all ^ (missing | two)});
            }
            plans.push({choice, ban, ...evaluate(cases)});
        }
    }
    return plans;
}

// The other seat sees six, then two. Group histories by the final
// offer before choosing a response. The random discard and the crown's
// two picks are uncertain in both passes
function secondPlans(duel, initial, opener, last, policy, evaluate) {
    const missing = all ^ initial;
    if (members[missing].length !== 2) return [];
    const earlier = members[missing].filter(a => !duel.certain || a === bit(duel.certain))
        .map(a => ({a, first: initial | a, p: policy(7, initial | a, initial | a)[a]}));
    if (!earlier.length) return [];
    const plans = [];
    for (const b of members[initial]) {
        if (opener && opener !== b) continue;
        for (const ban of members[initial ^ b]) {
            if (last && bit(duel.ban) !== ban) continue;
            const four = initial ^ b ^ ban;
            const groups = new Map();
            for (const {a, first, p} of earlier) {
                const pick = policy(4, four, first, a);
                for (const c of members[four]) {
                    const discard = policy(3, four ^ c, first, a, c);
                    for (const v of members[four ^ c]) {
                        const two = four ^ c ^ v;
                        if (last && two !== last) continue;
                        if (!groups.has(two)) groups.set(two, []);
                        groups.get(two).push({p: p * pick[c] * discard[v], theirs: a | c, opener: a,
                            second: c, ban: v, first, available: first ^ (a | c | v)});
                    }
                }
            }
            let mass = 0, total = 0;
            for (const [two, group] of groups) {
                let best = -Infinity;
                for (const d of members[two]) {
                    for (const branch of group) branch.ours = b | d;
                    const result = evaluate(group);
                    if (last) plans.push({choice: d, ban, ...result});
                    best = Math.max(best, result.value);
                }
                const probability = group.reduce((sum, r) => sum + r.p, 0);
                mass += probability;
                total += probability * best;
            }
            if (!last && mass) plans.push({choice: b, ban, value: total / mass});
        }
    }
    return plans;
}

export function counterpick(ctx, ranking) {
    const {setup, room, player, duel, me, rivals: [other]} = ctx;
    const roles = room.characterInGame;
    if (ctx.players !== 2 || !duel?.first || setup.districts.unique.theater ||
        roles.length !== 8 || !["1_1", "1_2", "1_3"].includes(roles[0])) return;
    const n = player.choose.length;
    if (n === 7) {
        if (room.buildingBan && ["1_1", "1_2"].includes(roles[0])) {
            const index = ranking.findIndex(r => r.role === roles[0]);
            if (index > 0) ranking.unshift(...ranking.splice(index, 1));
        }
        return;
    }
    const crown = duel.first.length === 7;
    if (crown ? ![3, 4].includes(n) : duel.first.length !== 6 || ![2, 5, 6].includes(n)) return;
    const offer = mask(player.choose), initial = mask(duel.first);
    const opener = bit(player.character[0]), fixed = bit(player.character[1]);
    const discard = n === 5 || n === 3;
    if (discard && duel.savedPlan?.choice === (crown ? fixed : opener) && duel.savedPlan.ban & offer) {
        const index = ranking.findIndex(r => bit(r.role) === duel.savedPlan.ban);
        ranking.unshift(...ranking.splice(index, 1));
        ranking[0].response = duel.savedPlan;
        return;
    }
    const policy = opponentPolicy(draftBoard(ctx, other, me, !crown));
    const evaluate = evaluateOffer(ctx, draftBoard(ctx, me, other, crown), policy);
    const plans = crown ? crownPlans(initial, opener, offer | fixed, fixed, policy, evaluate)
        : secondPlans(duel, initial, opener, n === 2 ? offer : 0, policy, evaluate);
    for (const item of ranking) {
        const matches = plans.filter(p => (discard ? p.ban : p.choice) === bit(item.role));
        const best = matches.sort((a, b) => b.value - a.value)[0];
        if (!Number.isFinite(best?.value)) return;
        item.response = best;
    }
    ranking.sort((a, b) => b.response.value - a.response.value);
    duel.savedPlan = ranking[0].response;
}

export function predictedTarget(ctx, decision) {
    const plan = ctx.duel?.savedPlan;
    if (!plan?.attack || !["kill-character", "bewitch-character", "magistrate-character"].includes(decision.event) ||
        decision.event === "magistrate-character" && buildLimit(plan.attack) <= 0 ||
        !decision.weights?.some(item => item.role === plan.attack) || !rivalCanAct(ctx, plan.attack)) return decision;
    const args = [plan.attack, ...decision.args.filter(r => r !== plan.attack)].slice(0, decision.args.length);
    return {...decision, args, prediction: plan, reason: "Сравнить вероятные пары ролей и эффект попадания"};
}

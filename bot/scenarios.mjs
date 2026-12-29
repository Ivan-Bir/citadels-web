import {canCloseByCapture} from "./marshal.mjs";
import {characterProfile, income} from "./characters.mjs";
import {buildProspect, wizardOpening} from "./prospects.mjs";
import {replyHands, finishingReply} from "./replies.mjs";
import {pickPreference, publicPreference} from "./preferences.mjs";
import {publicTrade} from "./diplomat.mjs";

// A node belongs to an information set: everyone seeing the same offer
// and board uses the same policy regardless of which hidden path led to it
const width = 192;

function policy(options, temperature = 1) {
    if (!options.length) return [];
    const best = Math.max(...options.map(o => o.value));
    const weights = options.map(o => Math.exp((o.value - best) / temperature));
    const sum = weights.reduce((a, b) => a + b);
    return options.map((o, i) => ({...o, chance: 0.95 * weights[i] / sum + 0.05 / options.length}));
}

const sum = (items, fn) => items.reduce((total, item, i) => total + fn(item, i), 0);
const without = (roles, id) => roles.filter(r => r !== id);

function publicPlans(ctx, p, roles) {
    const {api, room, rivals, me} = ctx;
    const others = [me, ...rivals].filter(q => q !== p);
    const rich = Math.max(...others.map(q => q.gold));
    const money = api.getResourceGold(p.city, ctx.setup.rules);
    const draw = Math.min(room.districtDeckCount + room.districtDiscardCount, api.getResourceCardCount(p.city, ctx.setup.rules));
    const trade = roles.includes("8_2") && p.city.length ? publicTrade(ctx, p) : null;
    // A possession can cancel both tokens. The joint attack policy
    // prices that interaction explicitly, outside the fitted model
    const ordinary = ctx.weights.draftValue > 0 && !room.buildingBan && !ctx.beforeExchange &&
        !(roles.includes("1_2") && roles.includes("2_2"));
    const builds = new Map(), replies = new Map();
    const samples = p !== me && p.left > 0 && p.left <= 2 && !room.buildingBan ? replyHands(ctx, p) : null;
    function build(role, gold, seen) {
        const key = [characterProfile(role).buildLimit ?? 1, ["3_2", "5_4", "7_4"].includes(role) ? role : "", gold, seen].join("/");
        if (!builds.has(key)) builds.set(key, buildProspect(ctx, p, role, gold, seen));
        return builds.get(key);
    }
    function plan(role) {
        const profile = characterProfile(role);
        const color = profile.color ? api.getColorIncome(p.city, profile.color) : 0;
        const coins = income({...ctx, me: p}, role);
        const extra = coins + (profile.startGold ?? 0) + (role === "9_3" ? room.tax : 0);
        const cash = build(role, p.gold + money + extra, 0);
        const cards = draw && build(role, p.gold + extra, draw);
        const best = cards && cards.value > cash.value ? cards : cash;
        const key = profile.duplicates || profile.buildLimit != null || ["4_4", "5_4", "6_2", "6_3", "7_4", "9_3"].includes(role)
            ? role : extra;
        if (!replies.has(key)) replies.set(key, finishingReply(ctx, p, role, samples, p.gold + extra));
        const reply = replies.get(key);
        const capture = ctx.beforeExchange && role === "8_3" &&
            canCloseByCapture(ctx, p, others, p.gold + money + extra);
        const finish = capture ? 1 : reply?.finish ?? Math.max(cash.finish, cards?.finish ?? 0);
        // The same coins cannot pay for a district and remain in reserve
        const construction = 0.55 * best.value + finish * ctx.setup.rules.bonuses.firstCity;
        let ability = color * (profile.incomeMultiplier ?? 1) + (profile.startGold ?? 0);
        switch (role) {
            case "1_1": case "1_3": case "1_4": ability = 1 + Number(others.some(q => q.ready)); break;
            case "2_1": ability = rich / 2; break;
            case "2_2": ability = 0; break; // Depends on who can be threatened
            case "3_2": {
                const hand = Math.max(...others.map(q => q.cards));
                ability = hand ? 1 + (room.buildingBan ? 0 : Math.min(1, hand / 4)) : 0;
                break;
            }
            case "3_1": ability = Math.max(0, ...others.map(q => q.cards - p.cards)); break;
            case "4_1": case "4_3": ability += 1; break;
            case "4_2": ability += Number(others.some(q => q.slot !== room.king && (q.cards || q.gold))); break;
            case "5_2": ability += Number(rich > p.gold); break;
            case "6_2": ability = best.refund; break;
            case "7_1": case "7_3": case "7_4": ability += Math.min(2, p.left); break;
            case "7_2": {
                const cashNeed = Math.max(0, 6 - p.gold - money);
                const cardNeed = Math.max(0, Math.min(p.left, 2) - p.cards);
                ability = room.buildingBan ? 4 : Math.min(4, Math.max(cashNeed, cardNeed * 2));
                break;
            }
            case "8_2": ability += trade?.score ?? 0; break;
            case "9_3": ability = room.tax || 0; break;
        }
        let preference = pickPreference(ctx, p, others, role, roles, color, coins, best);
        if (preference != null && role === "3_2" && !p.city.length && !ctx.final)
            preference += wizardOpening(ctx, others, p.gold + money);
        const gain = (reply?.gain ?? (best.value + finish * ctx.setup.rules.bonuses.firstCity))
            + (role === "8_2" ? trade?.score ?? 0 : 0) + (role === "6_4" ? color : 0);
        const learned = ordinary ? publicPreference(ctx, p, others, role, roles) : null;
        return {role, learned, capture, value: construction + ability, ability, preference, finish, gain,
            build: best.value, trade: role === "8_2" ? trade : undefined};
    }
    return Object.fromEntries(roles.map(role => [role, plan(role)]));
}

// Predict the other seats from the offer the simulated chooser sees.
// Earlier picks compete with a hidden discard, later ones with a leftover
function opponentPolicy(ctx, seats, plans, roles, index, offer, returns) {
    const actor = seats[index];
    const mine = plans[index];
    const n = seats.length;
    const missing = roles.filter(r => !offer.includes(r));
    const candidates = roles.filter(r => r[0] > "1" && !(index === 0 && !returns && missing.includes(r))
        && !(index === n - 1 && offer.includes(r)));
    const seatWeights = role => {
        const later = offer.includes(role);
        const weights = seats.map((_, j) => {
            if (j === index || (j > index) !== later && !(returns && j === n - 1)) return 0;
            const appeal = plans[j][role];
            return 1 + Math.min(9, appeal.value) + Math.max(0, appeal.preference ?? 0);
        });
        const absent = later ? Number(!returns || index === n - 1) : Number(!returns || index < n - 1);
        const total = sum(weights, w => w) + absent;
        return weights.map(w => total ? w / total : 0);
    };
    const fourth = ctx.room.characterInGame[3];
    const adjacent = fourth && candidates.includes(fourth) ? seatWeights(fourth) : [];
    const queen = 3 * ((adjacent.at(index - 1) || 0) + (adjacent[(index + 1) % n] || 0));
    const proceeds = seats.filter(p => p !== actor).map(p => Math.floor(p.gold / 2)).sort((a, b) => b - a);
    const bribes = proceeds[0] + proceeds[1] / 2;
    const turns = role => mine[role].value + (role === "9_2" ? queen : 0);
    const shots = roles.includes("1_2") && (returns || index || offer.includes("1_2")) ? policy(candidates.map(role => {
        const owners = seatWeights(role);
        const chance = sum(owners, w => w);
        const loss = sum(owners, (w, j) => w * (1 + plans[j][role].value / (n - 1)));
        // Neither the Witch nor the holder of rank two can pay a token
        const take = role !== "2_2" ? 0 : sum(owners, (w, j) => {
            const victims = seats.filter((_, k) => k !== index && k !== j);
            return w * Math.max(...victims.map(p => Math.floor(p.gold / 2)));
        });
        // A lucrative exchange alone does not prove anyone took the
        // Diplomat. Victims with no cards have little use for a late
        // colour income unless it can cover a build after the draw
        const response = sum(owners, (w, j) => w * plans[j][role].gain);
        const pursuit = role === "6_2" && actor.cards && !ctx.room.buildingBan ? Math.min(actor.gold, 4) * 0.4 : 0;
        return {role, value: chance * (Math.min(6, turns(role)) + pursuit) + loss + take + 0.22 * response};
    }), ctx.room.buildingBan ? 0.8 : 1.75) : [];
    const spell = Object.fromEntries(shots.map(t => [t.role, t.chance]));
    const danger = candidates.filter(r => r[0] > "2").map(role => {
        const owners = seatWeights(role);
        return {role, value: sum(owners, (w, j) => w * (Math.floor(seats[j].gold / 2) + plans[j][role].value / n))};
    });
    const tokens = policy(danger);
    const highest = Math.max(...seats.map(p => p.points));
    const assassin = offer.includes("1_1") ? policy(candidates.map(role => {
        const owners = seatWeights(role);
        return {role, value: sum(owners, (w, j) => {
            const victim = seats[j], plan = plans[j][role];
            const priority = victim.ready || victim.points === highest;
            return w * ((priority ? 1.5 : 1) * (1 + 0.35 * plan.gain + 0.2 * plan.ability)
                + (role === "3_1" ? actor.cards * 0.3 : 0));
        })};
    })) : [];
    // A rival Witch assesses the prospective turn using her own city.
    // Do not assume the chooser's best role also attracts every other seat
    const enemyWitch = shots.length ? seatWeights("1_2") : [];
    const risk = {};
    for (const [j, weight] of enemyWitch.entries()) {
        if (!weight) continue;
        const rivalShots = policy(candidates.map(role => ({role, value: plans[j][role].value})));
        for (const shot of rivalShots) risk[shot.role] = (risk[shot.role] ?? 0) + weight * shot.chance;
    }
    const value = role => {
        if (role === "1_2") return Math.max(0, ...shots.map(t => t.value));
        if (role === "2_2") return mine[role].value + bribes;
        const vulnerable = roles.includes("2_2") && role[0] > "2" && !(index === 0 && !returns && missing.includes("2_2"));
        // Taking rank two protects the purse. An enchanted role is exempt
        // from both tokens, even if the Witch misses the role she wanted
        const fee = vulnerable ? Math.floor(actor.gold / 2) : 0;
        const caught = risk[role] ?? 0;
        return (1 - caught) * (turns(role) - fee * Math.min(1, (2 + fee) / Math.max(2, danger.length)));
    };
    // A prior from observed choices complements the concrete options on
    // this board. Preserve some support for a different playing style
    const choices = policy(offer.map(role => {
        const plan = mine[role];
        const utility = value(role);
        const prior = plan.preference;
        const specific = (role === "9_2" ? queen - 1 : 0) + (plan.trade?.score ?? 0) * 0.55;
        let weight = prior == null ? utility : 0.82 * prior + 0.18 * utility + specific;
        // A funded finish or a Blackmail fee can reverse the usual
        // preference. Give the explicit resource calculation more weight
        if (plan.learned != null) {
            const influence = ctx.closest <= 1 || roles.includes("2_2") ? 0.35 : 0.9;
            weight += influence * (plan.learned - weight);
        }
        // With no earlier rank left in this offer a later chooser
        // cannot spend their last card before the Magician trades
        if (role === "3_1" && !actor.cards && !ctx.room.buildingBan &&
            !offer.some(id => id[0] < "3") && !(returns && missing.some(id => id[0] < "3"))) {
            const longest = Math.max(...seats.map(p => p.cards));
            if (longest && seats.slice(index + 1).some(p => p.ready && p.cards === longest))
                weight += 1.5;
        }
        if (ctx.beforeExchange) {
            if (role === "1_3" && !ctx.room.buildingBan) weight += ctx.closest <= 2 ? 2 : 1;
            if (role === "8_3" && ctx.closest <= 3 && actor.left > 1) weight += 3;
            if (plan.capture) weight += actor.cards ? 1 : 5;
            if (role === "4_1" && index > 0 && ctx.closest >= 3 && roles.includes("1_3")) weight += 1.5;
        }
        return {role, value: weight};
    }));
    return {choices, spell, tokens, kill: Object.fromEntries(assassin.map(t => [t.role, t.chance]))};
}

function cut(nodes) {
    if (nodes.length <= width) return nodes;
    // Preserve at least one representative of every remaining offer and
    // the probability carried by that offer, including the final return
    const groups = new Map();
    const keep = [], rest = [];
    for (const node of nodes.sort((a, b) => b.mass - a.mass)) {
        const key = node.pool.join() + "/" + node.hidden;
        let group = groups.get(key);
        if (!group) {
            group = {total: 0, kept: 0};
            groups.set(key, group);
            keep.push(node);
        } else rest.push(node);
        group.total += node.mass;
        node.group = group;
    }
    keep.push(...rest.slice(0, Math.max(0, width - keep.length)));
    for (const node of keep) node.group.kept += node.mass;
    for (const node of keep) {
        node.mass *= node.group.total / node.group.kept;
        delete node.group;
    }
    return keep;
}

function paths(ctx, seats, plans, roles, returns, hidden) {
    const {player, draftPosition} = ctx;
    const cache = new Map();
    const own = new Set(player.choose);
    const last = seats.length - 1;
    const at = (index, offer) => {
        const key = index + ":" + offer.join();
        if (!cache.has(key)) cache.set(key, opponentPolicy(ctx, seats, plans, roles, index, offer, returns));
        return cache.get(key);
    };
    function expand(nodes, index, pick) {
        const next = [];
        for (const node of nodes) {
            const offer = returns && index === last ? [...node.pool, node.hidden] : node.pool;
            if (pick && (offer.length !== own.size || !offer.every(r => own.has(r)))) continue;
            const intent = pick ? null : at(index, offer);
            const choices = pick ? [{role: pick, chance: 1}] : intent.choices;
            for (const {role, chance} of choices) {
                if (index < draftPosition && own.has(role)) continue;
                next.push({pool: without(offer, role), hidden: node.hidden, mass: node.mass * chance,
                    picks: [...node.picks, role], assassin: role === "1_1" ? intent : node.assassin, witch: role === "1_2" ? intent : node.witch,
                    blackmail: role === "2_2" ? intent : node.blackmail});
            }
        }
        return index === last ? next : cut(next);
    }
    let prefix = hidden.map(id => ({hidden: id, pool: without(roles, id), picks: [], mass: 1 / hidden.length}));
    for (let i = 0; i < draftPosition; i++) prefix = expand(prefix, i);
    return pick => {
        let nodes = expand(prefix, draftPosition, pick);
        for (let i = draftPosition + 1; i <= last; i++) nodes = expand(nodes, i);
        return nodes;
    };
}

// The real token is placed first. The second cannot reuse its target.
// Integrate over the predicted Witch shot before either placement
function tokenChance(policy, role, excluded) {
    if (role === excluded || !policy) return 0;
    const cached = policy.tokenOdds ??= new Map();
    const key = role + "/" + excluded;
    if (cached.has(key)) return cached.get(key);
    const options = policy.tokens.filter(o => o.role !== excluded);
    const total = sum(options, o => o.chance);
    const target = options.find(o => o.role === role);
    if (!target) return 0;
    const first = target.chance / total;
    const result = Math.min(1, first + sum(options, o => o === target ? 0 :
        o.chance / total * target.chance / (total - o.chance)));
    cached.set(key, result);
    return result;
}

function likelihoods(seats, nodes, role, resourceGold) {
    const total = sum(nodes, node => node.mass);
    if (!total) return;
    const holders = {};
    const ninth = {};
    const witch = {taken: 0, risk: 0, holders: []};
    let blackmail = 0, claimed = 0, assassination = 0;
    for (const node of nodes) {
        const mass = node.mass / total;
        for (const [i, id] of node.picks.entries()) {
            const {slot} = seats[i];
            const odds = holders[id] ??= {};
            odds[slot] = (odds[slot] ?? 0) + mass;
            if (id[0] === "9") {
                const record = ninth[slot] ??= {chance: 0, neighbor: 0};
                record.chance += mass;
                if (node.picks.at(i - 1)[0] === "4" || node.picks[(i + 1) % seats.length][0] === "4")
                    record.neighbor += mass;
            }
        }
        assassination += mass * (node.assassin?.kill[role] ?? 0);
        const spell = node.witch?.spell;
        if (spell) {
            const actor = seats[node.picks.indexOf("1_2")];
            const holder = witch.holders[actor.slot] ??= {slot: actor.slot, budget: actor.gold + resourceGold, chance: 0, share: 0};
            const hit = spell[role] ?? 0;
            holder.chance += mass;
            holder.share += hit * mass;
            witch.taken += mass;
            witch.risk += hit * mass;
        }
        if (!node.blackmail || role < "3") continue;
        claimed += mass;
        if (!spell) blackmail += mass * tokenChance(node.blackmail, role);
        else for (const [target, prob] of Object.entries(spell)) {
            // If rank two is taken over the Witch chooses the tokens
            const actor = target === "2_2" ? node.witch : node.blackmail;
            blackmail += mass * prob * tokenChance(actor, role, target);
        }
    }
    for (const record of Object.values(ninth)) record.neighbor /= record.chance;
    witch.holders = witch.holders.filter(Boolean);
    for (const holder of witch.holders) holder.share /= holder.chance;
    const best = [...nodes].sort((a, b) => b.mass - a.mass).slice(0, 3)
        .map(({picks, hidden, mass}) => ({picks, hidden, probability: mass / total}));
    // A possessed Blackmailer cannot charge the original owner at rank two
    const thieves = holders["2_2"] ?? {};
    let captures = 0, receipts = 0;
    for (const actor of seats) {
        const weight = thieves[actor.slot] ?? 0;
        if (!weight || role !== "1_2") continue;
        const purses = seats.filter(p => p !== actor && !holders[role]?.[p.slot])
            .map(p => Math.floor(p.gold / 2)).sort((a, b) => b - a);
        captures += weight;
        receipts += weight * (purses[0] + (purses[1] ?? 0) / 2);
    }
    return {holders, ninth, witch, assassination, blackmail, claimed, paths: nodes.length, best,
        capturedBribes: captures ? receipts / captures : undefined};
}

// Condition the same paths on public reveals. Never use the game's private
// assignments, original discard, token identities or another seat's messages
export function conditionDraft(tree, ctx) {
    if (!tree) return;
    const {room} = ctx;
    let {nodes, seats, role} = tree;
    if (seats.length !== ctx.players || seats.some(p => !room.playerCharacter[p.slot])) return;
    // Revisit the offer if an unrevealed seat's ability to finance a
    // particular plan has changed by the time the tokens are placed
    if (["blackmailer-action", "assassin-action"].includes(ctx.player.action) && (room.buildingBan !== tree.ban ||
        seats.some(p => p.city !== room.playerDistricts[p.slot].map(c => c.type).join()) ||
        !!(room.districtDeckCount + room.districtDiscardCount) !== tree.canDraw ||
        seats.some(p => room.playerCharacter[p.slot]?.includes(0) &&
            (p.gold !== room.playerGold[p.slot] || p.cards !== room.playerHand[p.slot])))) {
        const updated = draftTree({...ctx, room: {...room, phase: 1},
            player: {...ctx.player, action: "choose", choose: tree.offer}}, tree.protectedDiscards)?.get(role);
        if (updated) nodes = updated.nodes;
    }
    const possible = nodes.filter(node => {
        if (!tree.returns && node.hidden === room.witched && node.picks[0] === "1_2") return false;
        return seats.every(({slot}, i) => {
            const visible = room.playerCharacter[slot]?.find(Boolean);
            if (visible) return node.picks[i] === visible;
            return !room.currentCharacter || node.picks[i] >= room.currentCharacter || node.picks[i] === room.assassined;
        });
    });
    return possible.length === nodes.length && nodes === tree.nodes ? tree.result : likelihoods(seats, possible, role, ctx.setup.rules.resourceGold);
}

import {houseDiscard, knownHouseDiscard} from "./observations.mjs";
export {houseDiscard};

export function draftTree(ctx, protectedDiscards = [], restrict) {
    if (Object.values(ctx.room.playerDistricts).some(city => city.some(c => c.type === "theater"))) return;
    return draftPaths(ctx, protectedDiscards, restrict);
}

// Only the first Theater sees the unmodified draft. The returned
// estimates must never condition attacks made after a possible swap
export function theaterDraft(ctx, protectedDiscards = []) {
    return draftPaths({...ctx, beforeExchange: true}, protectedDiscards);
}

function draftPaths(ctx, protectedDiscards, restrict) {
    const {room, setup, player, players, draftPosition, pickOrder} = ctx;
    if (players < 4 || room.phase !== 1 || player.action !== "choose") return;
    const forcedOut = houseDiscard(room);
    if (forcedOut && !ctx.beforeExchange) return;
    const roles = room.characterInGame.filter(id => !room.characterFace.includes(id));
    if (roles.includes("1_4") && !ctx.beforeExchange) return;
    const returns = roles.length === players + 1 && !forcedOut;
    if (roles.length !== players + 1 && roles.length !== players + 2) return;
    const lastReturn = returns && draftPosition === players - 1;
    if (player.choose.length !== roles.length - draftPosition - Number(!lastReturn)) return;
    const forced = !forcedOut && setup.rules.predictableDiscard && !room.characterFace.length ?
        room.characterInGame[(room.roundNumber - 1) % room.characterInGame.length] : knownHouseDiscard(ctx, forcedOut);
    const hidden = roles.filter(id => {
        if (player.choose.includes(id) !== lastReturn) return false;
        if (forced) return id === forced;
        if (forcedOut) return true;
        if (protectedDiscards.includes(id)) return false;
        return !setup.rules.preventRoyalDiscard || !["4_1", "4_3"].includes(id);
    });
    if (!hidden.length) return;
    const seats = pickOrder.map(slot => [ctx.me, ...ctx.rivals].find(p => p.slot === slot));
    const plans = seats.map(p => publicPlans(ctx, p, roles));
    const outlook = Object.fromEntries(seats.map((p, i) => [p.slot, plans[i]]));
    const search = paths(ctx, seats, plans, roles, returns, hidden);
    const trees = new Map();
    for (const role of player.choose) {
        if (restrict && restrict !== role) continue;
        const nodes = search(role);
        const result = likelihoods(seats, nodes, role, setup.rules.resourceGold);
        if (!result) continue;
        trees.set(role, {seats: seats.map(({slot, gold, cards, city}) => ({slot, gold, cards, city: city.map(c => c.type).join()})), nodes, role, result, returns,
            outlook, offer: [...player.choose], protectedDiscards, ban: room.buildingBan,
            canDraw: !!(room.districtDeckCount + room.districtDiscardCount)});
    }
    return trees;
}

// The effect on a particular plan is separate from the character's tactical group.
const growing = ["1_2", "2_3", "3_1", "3_3", "5_3", "8_3", "8_2", "9_3"];
const declining = ["1_4", "1_1", "2_2", "2_1", "2_4", "8_1", "9_2"];
const catchers = ["1_2", "2_2", "1_1", "2_1", "3_1"];
const disruptors = ["3_2", "3_3", "2_3", "2_4", "1_3", "1_4"];
const weakGold = ["6_3", "5_1", "5_3", "8_1", "4_1"];
const efficient = ["6_4", "8_2", "4_2", "6_1"];
// Initial utility discounts, not measured theft probabilities.
const handDiscount = {"3_1": 0.32, "3_2": 0.24, "3_4": 0.16, "3_3": 0.08};

// The same rules apply at draft time, on a normal turn and under the Witch.
// No decisions depend on which lineup provided a particular character.
const rules = {
    "1_2": {buildLimit: -1},
    "3_2": {duplicates: true, extraStolenBuild: true},
    "3_3": {buildLimit: 2},
    "4_3": {income: "cards"},
    "4_4": {income: "mixed"},
    "5_2": {income: "mixed"},
    "5_3": {income: "cards"},
    "5_4": {incomeMultiplier: 2},
    "6_1": {startGold: 1},
    "6_2": {income: "none", refund: true},
    "6_4": {startGold: 2, income: "points"},
    "7_1": {buildLimit: 3},
    "7_2": {buildLimit: -1, resourceChoice: 4},
    "7_3": {buildLimit: 2},
    "9_4": {buildLimit: -1}
};
const ordinary = Object.freeze({});

export function characterRules(role) {
    return rules[role] ?? ordinary;
}

export function buildLimit(role) {
    return characterRules(role).buildLimit ?? 1;
}

// Keep the Moneylender's guaranteed points in bot plans. All other roles
// can spend their flexible income on cards or on the planned build.
export function incomeKind(ctx, role, city = ctx.me.city) {
    const kind = characterRules(role).income;
    return kind !== "points" && ctx.api.canSplitIncome(city, role) ? "mixed" : kind;
}

export function collectGold(ctx) {
    const {currentCharacter, turnId} = ctx.room;
    return incomeKind(ctx, currentCharacter) === "mixed"
        ? {event: "mixed-income", args: [0, turnId]} : {event: "take-income", args: [turnId]};
}

export function characterProfile(role) {
    const rank = Number(role[0]);
    const profile = characterRules(role);
    return {
        ...profile,
        type: growing.includes(role) ? "А" : declining.includes(role) ? "Б" : "В",
        catcher: catchers.includes(role),
        disruptor: disruptors.includes(role),
        canCatch: rank === 1 || (rank === 2 && role !== "2_3"),
        color: [4, 5, 6, 8].includes(rank) && profile.income !== "none" ? rank : null,
        weakGold: weakGold.includes(role),
        efficient: efficient.includes(role)
    };
}

// Use only a publicly revealed recipient, including a possessed Bandit
export function banditRecipient(room) {
    const bandit = room.witched === "2_4" ? "1_2" : "2_4";
    const actor = room.roleHistory?.[bandit]?.actorSlot;
    if (actor != null) return actor;
    const seat = Object.keys(room.playerCharacter ?? {}).find(slot => room.playerCharacter[slot]?.includes(bandit));
    return seat == null ? undefined : Number(seat);
}

// Each payment is split separately. A marked second role can belong
// to the Bandit herself, in which case nothing leaves the seat
export function retained(ctx, amount) {
    const slot = ctx.me?.slot ?? ctx.slot;
    if (slot == null || ctx.room.banditShareSlot !== slot || amount < 2) return amount;
    return amount - ctx.api.banditShare(amount, banditRecipient(ctx.room) !== slot);
}

export function grossIncome(ctx, role, city = ctx.me.city) {
    if (["cards", "points"].includes(incomeKind(ctx, role, city))) return 0;
    return ctx.api.getCharacterIncome(city, role);
}

export function income(ctx, role, city = ctx.me.city) {
    return retained(ctx, grossIncome(ctx, role, city));
}

export function unused(ctx, role) {
    return role === ctx.unusedRole || !!ctx.hiddenDiscards?.includes(role);
}

// Use only exclusions known to this seat. In a full room the last chooser
// can get the hidden card back, even when the first chooser never saw it.
export function possibleRoles(ctx) {
    const {room, player, players, firstPick, duel, trio} = ctx;
    const hiddenKnown = firstPick && player.action === "choose" && room.characterInGame.length > players + 1;
    const pool = duel?.first?.length === 7 ? duel.first : trio?.first?.length === 8 ? trio.first : room.characterInGame;
    return pool.filter(role => role !== duel?.ban && !unused(ctx, role) && role !== ctx.excludedRole && !room.characterFace.includes(role) &&
        (!duel?.certain || duel.first?.length !== 6 || duel.first.includes(role) || role === duel.certain) &&
        (!hiddenKnown || player.choose.includes(role)));
}

// A reveal fixes the pick as well as the seat. With only a partial
// draft record, leave every explanation consistent with the offers open
export function matchesPick(ctx, slot, pass, role) {
    const {duel, trio, singlePick} = ctx;
    if (duel) {
        const {first, second} = duel;
        if (first?.length === 7 || second?.length === 4)
            return !second || second.includes(role) === (pass === 1);
        if (second?.includes(role)) return false;
        if (pass === 0 && duel.certain) return role === duel.certain;
        return !first || first.includes(role) === (pass === 1);
    }
    if (trio?.second) {
        const earlier = trio.order.indexOf(slot) < trio.order.indexOf(ctx.slot);
        if (pass === 0 && trio.first.includes(role) === earlier) return false;
        if (pass === 1 && !trio.first.includes(role)) return false;
        return trio.second.includes(role) === (pass === 1 && !earlier);
    }
    if (singlePick && singlePick.players === ctx.players) {
        // The Puppeteer publicly swaps two seats. Check the original
        // chooser against the offer as it stood before the crown moved
        const marks = ctx.room.puppeteerMarks;
        const origin = marks?.length === 2 && marks.some(m => m.slot === slot)
            ? marks.find(m => m.slot !== slot).slot : slot;
        if (origin === singlePick.returnsTo) return true;
        return singlePick.offers.includes(role) !== singlePick.before.includes(origin);
    }
    return true;
}

// Hard constraints only. A low forecast (or no matching rollout) never
// proves a role is out. A bewitched character acts for the Witch
export function rivalCanAct(ctx, role, actor, possible = possibleRoles(ctx)) {
    const {room, player, rivals} = ctx;
    if (!role || role === room.assassined || !possible.includes(role)) return false;
    const own = player.character.includes(role);
    if (room.phase < 2) return !own;
    if (role <= room.currentCharacter && !ctx.awaitingPossession) return false;
    const canHold = p => room.playerCharacter[p.slot].some((id, pass) =>
        !id && matchesPick(ctx, p.slot, pass, role));
    if (room.witched === role) {
        if (player.character.includes("1_2") || actor && !room.playerCharacter[actor.slot].includes("1_2")) return false;
        return own || rivals.some(canHold);
    }
    return !own && (actor ? canHold(actor) : rivals.some(canHold));
}

// An existing card can be lost before a late role acts. A newly drawn one
// is exposed this round only if the bot acts before the opposing rank three.
export function cardExposure(ctx, role = ctx.room.currentCharacter, drawn = 1) {
    const {room, setup, me, rivals} = ctx;
    const thief = setup.characters[2];
    const active = role !== thief && rivalCanAct(ctx, thief);
    const discount = active ? handDiscount[thief] || 0 : 0;
    const shortest = Math.min(...rivals.map(p => p.cards));
    // The Magician trades the entire hand. A smaller hand is less appealing,
    // while drawing to parity can remove that protection.
    const adjusted = count => {
        if (thief !== "3_1") return discount;
        if (count < shortest) return discount * 0.25;
        return discount * (1 + 0.1 * Math.min(3, count - shortest));
    };
    const beforeTurn = (room.phase === 1 || ctx.awaitingPossession) && role[0] > "3";
    const held = adjusted(me.cards);
    // Drawing can also expose cards we already held. Charge that change once
    // across the whole draw, rather than once per new card.
    const after = adjusted(me.cards + drawn);
    const marginal = after + (after - held) * me.cards / Math.max(1, drawn);
    return {thief, held: beforeTurn || role[0] < "3" ? held : 0,
        drawn: role[0] < "3" ? Math.min(1, marginal) : 0};
}

// A public discard, death or owning the Magician protects only this round.
// Compare projected hand sizes after paying for the planned buildings.
export function nextMagicianRisk(ctx, count) {
    if (ctx.final || ctx.setup.characters[2] !== "3_1") return 0;
    const largest = Math.max(...ctx.rivals.map(p => p.cards));
    if (count <= largest) return 0;
    const surplus = count - largest;
    const protectedDiscard = ctx.setup.rules.preventRepeatedRandomDiscard && ctx.room.characterFace.includes("3_1");
    const pressure = protectedDiscard ? 1 : 0.75;
    return handDiscount["3_1"] * pressure * (0.5 * count + 1.5 * surplus);
}

// The no-repeat rule can guarantee availability next round, not that
// someone will take the Blackmailer or hit our role.
export function nextBlackmailRisk(ctx, gold) {
    const {room, setup, rivals, players, me} = ctx;
    if (ctx.final || !setup.characters.includes("2_2") || gold < 2) return 0;
    const availability = setup.rules.preventRepeatedRandomDiscard && room.characterFace.includes("2_2")
        ? 1 : Math.min(1, players / setup.characters.length);
    const richer = rivals.filter(p => p.gold >= gold - 1).length;
    const choice = room.king === me.slot ? 0.5 : 0.8;
    return Math.floor(gold / 2) * availability * choice / (1 + richer);
}

export function tableFactors(ctx, profile) {
    const {players, competitive} = ctx;
    const direction = profile.type === "А" ? 1 : profile.type === "Б" ? -1 : 0;
    const size = 1 + direction * (players - 4) * 0.06;
    const contested = competitive.includes(profile.color);
    const color = profile.color ? (1 - (players - 2) * 0.035) * (contested ? 0.75 : 1) : 1;
    return {size, color, contested};
}

export function threatsToPlan(ctx, role, possible, build, upside, witchLoss = null, resource) {
    const {me, player, delay, firstPick} = ctx;
    const exposure = delay && firstPick ? 0.25 : delay ? 0.55 : 1;
    const turnLoss = 0.35 + 0.08 * upside + (me.ready && build?.closing ? 1 : 0);
    const handLoss = Math.min(me.cards, 4) * (build ? 0.18 : 0.08);
    const goldLoss = Math.min(me.gold, 6) * (build ? 0.18 : 0.1);
    const threats = [];
    for (const attacker of possible) {
        if (attacker[0] >= role[0] || player.character.includes(attacker)) continue;
        let loss;
        switch (attacker) {
            case "1_2":
                if (witchLoss) {
                    const {chance, lostTurn} = witchLoss;
                    if (chance && lostTurn) threats.push({attacker, catch: true, chance, loss: chance * lostTurn});
                    continue;
                }
                loss = turnLoss;
                break;
            case "1_1": {
                // Visible automatic gold makes a rich Merchant an obvious
                // target when rank one has already disappeared from the offer.
                const visibleIncome = role === "6_1" ? 1 + ctx.api.getColorIncome(me.city, 6) : 0;
                const exposed = visibleIncome >= 3 && !player.choose?.includes(attacker);
                loss = turnLoss + (exposed ? 0.2 * visibleIncome : 0);
                if (ctx.scenario) {
                    const chance = ctx.scenario.assassination;
                    const target = chance * Math.max(0, upside);
                    loss = exposed ? Math.max(loss, target) : 0.65 * loss + 0.35 * target;
                }
                break;
            }
            case "1_3": loss = build ? 0.55 * turnLoss : 0; break;
            case "1_4": loss = 0.5 * turnLoss; break;
            case "2_1": loss = goldLoss; break;
            case "2_2": {
                // A conspicuously rich seat is worth targeting even if
                // behind on points. Only ordinary resources precede payment.
                const richest = Math.max(...ctx.rivals.map(p => p.gold));
                const lead = Math.max(0, me.gold - richest);
                const balance = me.gold + (resource === "coins" ? ctx.api.getResourceGold(me.city, ctx.setup.rules) : 0);
                const fee = Math.floor(balance / 2);
                const base = 2 / Math.max(2, possible.filter(id => id[0] > "2").length);
                const chance = ctx.scenario?.blackmail ??
                    (ctx.blackmailerChance ?? 1) * (base + (1 - base) * Math.min(1, lead / 4));
                // A transfer also funds a rival. Average that impact over
                // the opposing seats until we know who has rank two.
                const loss = chance * fee * (1 + 1 / ctx.rivals.length);
                if (loss) threats.push({attacker, catch: true, chance, fee, loss});
                continue;
            }
            case "2_3": loss = me.cards ? 0.25 * goldLoss : 0; break;
            case "2_4": loss = (goldLoss + handLoss) * 0.35; break;
            case "3_1": case "3_2": case "3_3": case "3_4":
                loss = Math.min(me.cards, 4) * cardExposure(ctx, role).held * (build ? 1 : 0.5);
                if (attacker === "3_2" && ctx.players === 2 && me.cards >= 3 && build && !build.wins) {
                    const alternatives = player.hand.filter(card => card !== build.spentCard &&
                        card.type !== "secret_vault" && !ctx.api.getCharacterBuildRestriction(role, card) &&
                        ctx.api.canAddDistrict(me.city, card.type, ctx.setup.rules) &&
                        ctx.api.getBuildCost(me.city, card) <= me.gold + ctx.api.getResourceGold(me.city, ctx.setup.rules));
                    if (alternatives.length) loss /= 1 + alternatives.length;
                }
                // An empty-handed opponent can take every card needed for
                // the proposed build before a later role gets its turn.
                if (attacker === "3_1" && build && me.cards >= 2 && ctx.rivals.some(p => !p.cards) &&
                    ctx.rivals.every(p => p.cards <= me.cards)) {
                    const tied = ctx.rivals.filter(p => p.cards === me.cards).length;
                    loss += 0.6 * build.priority / (1 + tied);
                }
                break;
            default: continue;
        }
        if (role === "6_2" && attacker === "2_1" && me.gold && build?.refund)
            loss *= 1 + Math.min(me.gold, build.refund) / 4;
        if (loss > 0) threats.push({attacker, catch: characterProfile(attacker).canCatch, loss: exposure * loss});
    }
    const risk = threats.reduce((sum, t) => sum + t.loss, 0);
    const catchRisk = threats.reduce((sum, t) => sum + (t.catch ? t.loss : 0), 0);
    return {safe: possible[0] === role, threats, risk, catchRisk};
}

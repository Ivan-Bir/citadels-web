import {canAdd, context} from "./position.mjs";
import {districtCard, hitChance} from "./draw.mjs";
import {buildLimit, characterRules, income} from "./characters.mjs";

export {duelOffer} from "./observations.mjs";

// Sample without replacement from the observer's unseen pool. The same
// possible hands are used for every explanation of the draft
function* rivalHands({api, unseen}, rival, samples) {
    const known = rival.known.map(id => districtCard(api, id));
    const unknown = Math.min(unseen.total, rival.cards - known.length);
    if (unknown <= 0) {
        yield known;
        return;
    }
    const pool = Object.entries(unseen.counts).flatMap(([id, count]) => Array(count).fill(id));
    // Spread the first draw across the pool and keep the simulation
    // independent from the game's random source
    let seed = 371;
    for (let sample = 0; sample < samples; sample++) {
        const hand = [...known], remaining = [...pool];
        for (let i = 0; i < unknown; i++) {
            seed = seed * 16807 % 2147483647;
            const fraction = seed / 2147483647;
            const index = Math.floor((i ? fraction : (sample + fraction) / samples) * remaining.length);
            hand.push(districtCard(api, remaining.splice(index, 1)[0]));
        }
        yield hand;
    }
}

// Keep a uniform component so a different play style is always possible
function likelihood(ranking, role) {
    const best = Math.max(...ranking.map(r => r.score));
    const weights = ranking.map(r => Math.exp((r.score - best) / 1.5));
    const index = ranking.findIndex(r => r.role === role);
    return 0.9 * weights[index] / weights.reduce((a, b) => a + b, 0) + 0.1 / ranking.length;
}

// Only at the actual spell, after both picks and bans. Reconstruct every
// legal draft from this seat's offers and score the rival's decisions on
// the public board as it stood before the Witch collected her resource
export function witchDraft(ctx, rankRoles) {
    const {room, player, duel, api, setup, slot, rivals: [rival]} = ctx;
    if (room.phase !== 2 || !duel?.first || !duel.second || !duel.ban || duel.gold == null ||
        player.character.length !== 2) return;
    const {first, second, ban, certain} = duel;
    const crown = first.length === 7;
    const other = room.characterInGame.filter(id => !player.character.includes(id) && id !== ban);
    const removed = other.filter(id => first.includes(id) && !second.includes(id));
    const early = crown ? removed : other.filter(id => !first.includes(id));
    const late = crown ? other.filter(id => second.includes(id)) : removed;
    if (early.length !== 2 || late.length !== 2) return;
    const board = {...room, phase: 1, currentCharacter: "0", currentPlayer: rival.slot, tookResource: false,
        playerGold: {...room.playerGold, [slot]: duel.gold}, playerHand: {...room.playerHand, [slot]: duel.cards},
        playerScore: {...room.playerScore, [slot]: duel.points}, districtDeckCount: duel.deck, districtDiscardCount: duel.discard};
    const chances = new Map([...early, ...late].map(id => [id, 0]));
    const next = player.character.find(id => id !== "1_2");
    const repeat = crown && duel.lastPairs?.[late.join()];
    const similar = repeat && Math.abs(repeat.gold - rival.gold) <= 1 &&
        (repeat.cards === 0) === (rival.cards === 0);
    const before = new Map(chances);
    let total = 0;
    function addPair(x, y, mass) {
        chances.set(x, chances.get(x) + mass);
        chances.set(y, chances.get(y) + mass);
        // Possession only buys time if the other opposing role
        // cannot finish before our own second character
        if (x < next && y > next) before.set(x, before.get(x) + mass);
        if (y < next && x > next) before.set(y, before.get(y) + mass);
        total += mass;
    }
    // A second chooser may deliberately ban the more tempting target.
    // Prefer immediate value in a race to close, or when both candidates
    // could build twice. The final two-card offer has no accompanying ban
    const multi = id => buildLimit(id) > 1 || characterRules(id).extraStolenBuild;
    const bluff = crown && ctx.closest > 1 && !early.every(multi);
    for (const hand of rivalHands(ctx, rival, bluff ? 6 : 4)) {
        for (const x of early) {
            if (certain && x !== certain) continue;
            const opening = room.characterInGame.filter(id => crown
                ? first.includes(id) && id !== player.character[0] : first.includes(id) || id === x);
            const closing = crown ? late : first.filter(id => id !== player.character[0] && id !== ban);
            const rejected = early.find(id => id !== x);
            function rank(choose, character, action, memory) {
                const playerCharacter = {[slot]: Array(Number(crown) + Number(choose.length <= 4)).fill(0),
                    [rival.slot]: character.map(() => 0)};
                const view = {slot: rival.slot, room: {...board, playerCharacter}, setup,
                    observedWitchPass: !bluff || choose.length === 2,
                    player: {choose, hand, character, action}, duel: memory, weights: ctx.weights};
                // We already hold the Witch. Compare the rival's remaining
                // options conditional on their having let her through
                return rankRoles(context(api, view)).filter(item => item.role !== "1_2");
            }
            const memory = {first: opening, spells: duel.ownSpells, wizardCalls: duel.ownWizardCalls};
            let prior = likelihood(rank(opening, [], "choose", memory), x);
            if (crown) {
                const chosen = duel.pairs?.[early.join()];
                if (bluff) {
                    // Pressure from a previous spell is already in the rank.
                    // Treat an identical pair as weak additional evidence
                    if (chosen) prior *= chosen === x ? 1.6 : 0.8;
                } else {
                    if (chosen) prior *= chosen === x ? 4 : 0.5;
                    if (x === "3_2" && duel.cards && !room.buildingBan) prior *= 1 + Math.min(3, duel.cards);
                    for (const [pair, pick] of Object.entries(duel.pairs ?? {})) {
                        if (pair !== early.join() && pair.split(",").includes(x))
                            prior *= pick === x ? 2 : 0.3;
                    }
                }
                const bans = rank(opening.filter(id => id !== x), [x], "discard", memory);
                prior *= likelihood(bans, rejected);
                memory.ban = rejected;
            }
            memory.second = closing;
            const ranking = rank(closing, [x], "choose", memory);
            for (const y of late) {
                let mass = prior * likelihood(ranking, y);
                if (similar) mass *= repeat.taken === y ? 1.5 : 0.8;
                if (!crown) {
                    const bans = rank(closing.filter(id => id !== y), [x, y], "discard", memory);
                    mass *= likelihood(bans, late.find(id => id !== y));
                }
                addPair(x, y, mass);
            }
        }
    }
    if (!total) return;
    // The opponent need not share our bluff policy. Mix in the four
    // legal pairs uniformly when the model is unusually confident.
    // Two of the four contain the favorite. Keep timing consistent
    // with the new marginal probabilities and leave proven picks alone
    if (bluff) {
        const ceiling = 0.82;
        const excess = Math.max(...chances.values()) - ceiling * total;
        if (excess > 0) {
            const mass = excess / (4 * ceiling - 2);
            for (const x of early) for (const y of late) addPair(x, y, mass);
        }
    }
    for (const group of [early, late]) for (const id of group)
        chances.set(id, {chance: chances.get(id) / total, first: before.get(id) / total, alternative: group.find(other => other !== id)});
    return chances;
}

// A possessed Wizard spends the Witch's money, not the two coins
// taken by the victim. The stolen card can duplicate an existing one
function exposedCard(ctx, rival, resources) {
    const budget = rival.gold + resources * ctx.api.getResourceGold(rival.city, ctx.setup.rules);
    return Math.max(0, ...ctx.player.hand.filter(card => card.type !== "secret_vault" &&
        ctx.api.getBuildCost(rival.city, card) <= budget).map(card => card.cost));
}

// Two missing roles can mean either a pick or a ban. The second
// chooser can deliberately hide a profitable attack behind the other
export function pairPressure(ctx, role) {
    const {player, me, room, rivals: [rival], duel} = ctx;
    if (ctx.players !== 2 || !duel || ctx.observedWitchPass || ctx.final ||
        !room.characterInGame.includes("1_2") || ctx.setup.districts.unique.theater) return 0;
    const n = player.choose.length;
    const witch = player.character.includes("1_2");
    if (role === "1_2") {
        // In either opening seat a hit gives control over a third
        // character and can also protect the other turn from an attack
        if (n < 6 || room.buildingBan) return 0;
        const threats = player.choose.includes("2_2") || player.choose.includes("3_2");
        return threats ? 7 : 3;
    }
    const passed = duel.first?.length === 6 && !duel.first.includes("1_2") &&
        (!duel.certain || duel.certain === "1_2");
    const steal = room.buildingBan ? 0 : Math.min(3, me.cards) + Math.min(2, rival.cards);
    const wizard = role === "3_2" && (witch && n === 4 || n === 6 && !player.choose.includes("1_2") || n === 2);
    let value = wizard ? 1.5 * steal : 0;
    if (!passed || n !== 5 && n !== 6) return value;
    const {spells = {}} = duel;
    const casts = Object.values(spells).reduce((s, v) => s + v, 0);
    const purse = Math.min(5, Math.floor((me.gold + ctx.api.getResourceGold(me.city, ctx.setup.rules)) / 2) + 1);
    // If the rival has shown a preference for the Wizard, reverse
    // the decoy. Otherwise keep the Blackmailer out of both hands
    const reverse = (spells["3_2"] ?? 0) > (spells["2_2"] ?? 0);
    if (n === 5) {
        if (role === "2_2") return purse * 3;
        if (role === "3_2" && me.cards) {
            // The rival can combine the Witch's coins with the
            // Wizard's resource to pay for two districts in a row
            const exposed = exposedCard(ctx, rival, 2);
            return 2 * (exposed + steal + (rival.left <= 2 && rival.cards ? 4 : 0));
        }
        return 0;
    }
    const risk = ((spells[role] ?? 0) + (role === "2_2" ? 1 : 0.5)) / (casts + 2);
    if (role === "2_2" && !reverse) value -= purse * 2;
    // Prefer a Wizard decoy only when possession can transfer a major
    // build or this opponent has already called the Wizard in the pair
    const {wizard: direct = 0, other = 0} = duel.wizardCalls ?? {};
    // Against a Witch who names the partner instead, the theft is a
    // credible play again. Value it only if she actually has cards
    if (!room.buildingBan && other && player.choose.includes("3_2") && rival.cards) {
        const attention = other / (other + direct);
        if (role === "3_2") value += attention * (Math.min(3, rival.cards) + Math.min(3, me.cards));
        if (role === "2_2") value -= attention * purse;
    }
    if (!room.buildingBan && player.choose.includes("3_2") && me.cards &&
        (role === "2_2" || role === "3_2") && (direct || exposedCard(ctx, rival, 1) >= 4)) {
        const pressure = Math.max(0, (1 + direct - other) / (1 + direct + other));
        if (role === "3_2") value *= 1 - pressure;
        else value += pressure * (Math.min(4, rival.gold + ctx.api.getResourceGold(rival.city, ctx.setup.rules)) - value);
    }
    return value - risk * (role === "3_2" ? steal * 2 + 6 : 8);
}

// A first turn without a build can fund a finish on the second one.
// A card taken by the Wizard loses its special privileges after his turn
export function savedFinish(ctx, role) {
    const {players, me, player, api, room, unseen, rivals: [rival]} = ctx;
    if (players !== 2 || !me.ready || room.buildingBan || ctx.observedWitchPass ||
        player.action !== "choose" || player.character.length !== 1) return;
    const [early, late] = [role, player.character[0]].sort();
    if (buildLimit(late) < 1) return;
    const coins = api.getResourceGold(me.city, ctx.setup.rules);
    const cash = id => coins + income(ctx, id) + (characterRules(id).startGold ?? 0);
    const first = me.gold + cash(early);
    const budget = first + cash(late);
    const fits = (card, id, gold) => card.type !== "mirror_hall" && canAdd(ctx, card, id) &&
        !api.getCharacterBuildRestriction(id, card) && api.getBuildCost(me.city, card) <= gold &&
        api.getCityDistrictCount([...me.city, card]) >= room.citySize;
    if (buildLimit(early) > 0 && player.hand.some(c => fits(c, early, first))) return;
    const available = card => fits(card, late, budget) && !fits(card, late, me.gold + cash(late));
    if (player.hand.some(available)) return {late, budget, chance: 1};
    if (early !== "3_2" || !rival.cards) return;
    // Value the option to steal a district, without assuming which one
    // the rival holds or that the Witch will let the Wizard act
    const out = type => {
        const card = districtCard(api, type);
        return !fits(card, early, first) && fits(card, late, budget);
    };
    const hits = Object.entries(unseen.counts).reduce((n, [type, count]) => n + (count && out(type) ? count : 0), 0);
    const chance = rival.known.some(out) ? 1 : hitChance(unseen.total, hits, rival.cards - rival.known.length);
    return {late, budget, chance};
}

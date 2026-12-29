import {buildLimit, retained} from "./characters.mjs";
import {districtCard, drawSample, sampleOdds} from "./draw.mjs";

// Keep the payment card in hand. Only the result of construction changes.
export function* districtOptions(ctx, hand) {
    for (const [index, original] of hand.entries()) {
        yield {index, card: original, copy: []};
        if (original.type !== "mirror_hall") continue;
        for (const rival of ctx.rivals) {
            for (const [source, card] of rival.city.entries()) {
                if (card.type !== "theater") yield {index, card, copy: [rival.slot, source]};
            }
        }
    }
}

// Can this particular card fill the remaining space in one construction?
// The payment card and the resulting building can differ for a Mirror Hall.
function classify(ctx, original, spareCards) {
    const {api, room, setup, city, built, role, limit, budget, player, rivals, allowed, ignoreLimit, target} = ctx;
    const duplicate = built.has(original.type);
    const cost = api.getBuildCost(city, original);
    const deficit = cost - budget;
    const sale = role === "5_3" && (room.phase === 1 || player.action === "cardinal-action") &&
        rivals.some(other => other.gold >= deficit);
    const paid = deficit <= 0 || ((original.type === "den_of_thieves" || sale) && spareCards >= deficit);
    let blocked = true, expensive = !paid, finish = false;
    for (const {card} of districtOptions(ctx, [original])) {
        const legal = allowed && card.type !== "secret_vault" &&
            (limit > 0 || original.wizard || card.type === "stable" || api.hasUnlimitedColorBuild(role, card)) &&
            !api.getCharacterBuildRestriction(role, card, player.shamanForbiddenKind);
        if (!built.has(card.type) || ignoreLimit || api.canAddDistrict(city, card.type, setup.rules)) {
            blocked = false;
            if (legal && paid && api.getCityDistrictCount([...city, card]) >= target)
                return {duplicate, blocked, expensive, finish: true};
        }
        if (!legal || paid && !blocked || original.type !== "necropolis" && !built.has("framework")) continue;
        // Replacing a building usually leaves the size unchanged. A zero-size
        // Catacombs or a Monument can change that result.
        for (const [removeIndex, outgoing] of city.entries()) {
            if (original.type !== "necropolis" && outgoing.type !== "framework") continue;
            const next = city.filter((_, i) => i !== removeIndex);
            if (api.getCityDistrictCount([...next, card]) < target) continue;
            expensive = false;
            if (api.canAddDistrict(city, card.type, setup.rules, {ignoreLimit, removeIndex})) {
                blocked = false;
                finish = true;
                break;
            }
        }
    }
    return {duplicate, blocked, expensive, finish};
}

function construction(api, view, options, target) {
    const {room, player, slot} = view;
    const city = view.me?.city ?? room.playerDistricts[slot];
    const {role = room.currentCharacter, budget = room.playerGold[slot], seen = api.getResourceCardCount(city, view.setup.rules),
        limit = room.phase === 1 || role !== room.currentCharacter ? buildLimit(role) :
            room.buildDistricts ?? buildLimit(role)} = options;
    const rivals = view.rivals ?? Object.entries(room.playerDistricts).filter(([id]) => Number(id) !== slot)
        .map(([id, city]) => ({slot: Number(id), city, gold: room.playerGold[id]}));
    const built = new Set(city.map(card => card.type));
    const allowed = !room.buildingBan && limit >= 0 && api.getCityDistrictCount(city) < target;
    const ignoreLimit = role === "3_2" || built.has("quarry");
    return {api, room, setup: view.setup, player, city, built, rivals, role, budget, limit, allowed, ignoreLimit, target, seen};
}

export function oneBuildAway({me, api, room}) {
    return me.ready || me.left === 2 && api.getCityDistrictCount([...me.city, {type: "monument"}]) >= room.citySize;
}

// With a Library all retained cards are available for payment. An
// ordinary draw and a Scholar search keep one selected card instead
function drawBudget(api, view, options, ctx, sample) {
    const all = options.keepAll ?? (ctx.built.has("library") && view.player.action !== "scholar-response");
    const kept = options.kept ?? (all ? retained({...view, api}, sample.seen) : Math.min(1, sample.seen));
    const hand = view.player.hand;
    const spare = hand.length + kept - 1;
    const enabled = kept > 0 && hand.some(card => (card.type === "den_of_thieves" || ctx.role === "5_3") &&
        !classify(ctx, card, hand.length - 1).finish && classify(ctx, card, spare).finish);
    return {spare, enabled, random: all ? kept : sample.seen};
}

// Before a finish is possible, the target is one additional city space.
export function growthOdds(view, options) {
    const {api, me} = view;
    const ctx = construction(api, view, options, api.getCityDistrictCount(me.city) + 1);
    const sample = drawSample(view, ctx.seen);
    const {spare, enabled, random} = drawBudget(api, view, options ?? {}, ctx, sample);
    return sampleOdds(sample, type => enabled || classify(ctx, districtCard(api, type), spare).finish, random);
}

// This is a legal finish, independent of score, future turns and whether
// the bot would prefer to play a card it already holds.
export function finishDrawOdds(api, view, options = {}) {
    const ctx = construction(api, view, options, view.room.citySize);
    const {seen, budget, player} = ctx;
    const sample = drawSample(view, seen);
    const {spare, enabled, random} = drawBudget(api, view, options, ctx, sample);
    const outcomes = new Map();
    for (const [type, count] of Object.entries(sample.counts)) {
        if (count) outcomes.set(type, classify(ctx, districtCard(api, type), spare));
    }
    const odds = test => sampleOdds(sample, type => test(outcomes.get(type)), random);
    const {hits, chance, missChance} = odds(card => enabled || card.finish);
    // A short draw can still succeed, but does not constitute a full pair
    // (or a full seven-card search) for the reason breakdown.
    const all = test => !enabled && seen && sample.seen === seen ? odds(card => !test(card)).missChance : 0;
    const allTooExpensive = all(card => card.expensive);
    const allDuplicates = all(card => card.duplicate);
    const allBlockedDuplicates = all(card => card.blocked);
    const overlap = all(card => card.expensive && card.blocked);
    const costsOrDuplicates = all(card => card.expensive || card.blocked);
    return {total: sample.total, seen: sample.seen, budget, hits, finishChance: chance, impossibleChance: missChance,
        canFinishFromHand: player.hand.some(card => classify(ctx, card, player.hand.length - 1).finish),
        allTooExpensive, allDuplicates, allBlockedDuplicates, overlap,
        mixed: Math.max(0, costsOrDuplicates - allTooExpensive - allBlockedDuplicates + overlap),
        other: Math.max(0, missChance - costsOrDuplicates)};
}

import {context, cardValue, deckEstimate} from "./position.mjs";
import {rankRoles, withForecast} from "./roles.mjs";
import {play, chooseCard} from "./actions.mjs";
import {effectiveDraw} from "./economy.mjs";
import {drawProfile, drawSample, initialCounts} from "./draw.mjs";
import {finishDrawOdds} from "./finish-odds.mjs";
export {drawOdds, drawProfile, hitChance, unseenDistricts} from "./draw.mjs";
export {finishDrawOdds} from "./finish-odds.mjs";

export {isHighIncome, colorProfile} from "./position.mjs";
export {characterProfile} from "./characters.mjs";
export const defaultWeights = Object.freeze({handProtection: 1.2, roleRisk: 1, taxCost: 0.65, openingPriority: 1,
    witchPassRisk: 0.5,
    setupLoss: 2.5, taxExtra: 1, taxRichBonus: 0.1, resourceDrive: 0, economy: 0, safety: 0, crown: 0,
    cityGrowth: 0, citySetup: 0, cityIncome: 0, specialSynergy: 0,
    immediatePoints: 0, futureIncome: 1, conditionalLinks: 0, leaderPressure: 0});

export function evaluate(api, view) {
    const ctx = context(api, view);
    const {me, rivals, competitive, gap, delay, closest, incomeWeight, highIncome, multiBuild} = ctx;
    const {unseen} = ctx;
    const sample = drawSample(ctx, api.getResourceCardCount(me.city));
    return {me, rivals, competitive, gap, delay, closest, incomeWeight, highIncome, multiBuild,
        favoriteSlot: ctx.favoriteSlot, threatSlot: ctx.threatSlot,
        unseen, startingOdds: view.startingOdds ?? drawProfile(initialCounts(view.setup)),
        drawOdds: Object.fromEntries(Object.entries(sample.counts).map(([type, count]) =>
            [type, sample.chance(new Set([type]), count)])),
        finishOdds: me.ready ? finishDrawOdds(api, ctx) : undefined,
        randomEstimate: deckEstimate(ctx), resourceEstimate: deckEstimate(ctx, {source: "resource"}),
        effectiveDraw: effectiveDraw(ctx), handCard: cardValue(ctx, "hand"), randomCard: cardValue(ctx),
        resourceCard: cardValue(ctx, "resource"), scholarCard: cardValue(ctx, "scholar")};
}

// The client supplies per-seat hand observations. Draft memory stays local to this bot.
export function createBot(api, overrides = {}, adjustWeights) {
    for (const [key, weight] of Object.entries(overrides)) {
        if (!Object.hasOwn(defaultWeights, key) || !Number.isFinite(weight) || weight < 0)
            throw new RangeError("Invalid bot weight " + key);
    }
    const weights = Object.freeze({...defaultWeights, ...overrides});
    let draft, peek, turn;
    return {
        decide(view) {
            const {room, player, slot} = view;
            if (!room.phase || room.currentPlayer !== slot || !player?.hand) return null;
            const currentDraft = draft?.round === room.roundNumber ? draft : null;
            const unusedRole = room.phase === 1 ? undefined : currentDraft?.unusedRole;
            const ctx = {...context(api, {...view, unusedRole}), weights};
            if (adjustWeights) ctx.weights = adjustWeights(ctx, weights);
            // Observe our own starting city. A late join cannot infer it from
            // the current build limit (e.g. a Stable does not use that limit).
            if (room.phase === 1) turn = null;
            if (room.phase === 2 && (turn?.id !== room.turnId || turn?.slot !== slot))
                turn = {id: room.turnId, slot, size: room.tookResource ? null : api.getCityDistrictCount(ctx.me.city)};
            if (turn?.id === room.turnId && turn?.slot === slot) ctx.startCitySize = turn.size;
            const revision = room.stateRevision;
            if (room.phase === 2 && peek?.turn === room.turnId && peek?.revision + 1 === revision &&
                peek.count === room.districtDeckCount) ctx.peek = peek.cards;
            peek = room.phase === 3 && player.action === "district-peek"
                ? {turn: room.turnId, revision, count: room.districtDeckCount, cards: structuredClone(player.choose)} : null;
            if (room.phase === 1) {
                if (!player.choose?.length) return null;
                const discard = player.action === "discard";
                const ranking = rankRoles(ctx);
                if (!discard) draft = {round: room.roundNumber, offers: [...player.choose], lastPickSlot: ctx.lastPickSlot,
                    unusedRole: ctx.lastPickSlot === slot ? player.choose.find(role => role !== ranking[0].role) : undefined,
                    before: ctx.rivals.filter(p => room.playerCharacter[p.slot].length).map(p => p.slot)};
                return {revision, event: discard ? "discard-character" : "take-character", args: [ranking[0].index],
                    reason: discard ? "Убрать сильную альтернативу" : "Сравнение планов и рисков", ranking};
            }
            if (room.phase === 1.5)
                return {revision, event: "theater-action", args: [slot], reason: "Оставить выбранную роль"};
            const acting = withForecast(ctx, room.currentCharacter, currentDraft);
            const decision = room.phase === 3 ? chooseCard(acting) : play(acting, currentDraft);
            return {revision, ...decision};
        }
    };
}

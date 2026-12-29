import {duelDraft} from "./duel-draft.mjs";
import {prioritizePlans} from "./draft-value.mjs";
import {context, cardValue, deckEstimate} from "./position.mjs";
import {rankRoles, withForecast} from "./roles.mjs";
import {draftDiscards, observeDuel, observeTurn, rememberShaman} from "./observations.mjs";
import {draftTree, conditionDraft} from "./scenarios.mjs";
import {planTheater, useTheater} from "./theater.mjs";
import {play, chooseCard} from "./actions.mjs";
import {effectiveDraw} from "./economy.mjs";
import {drawProfile, drawSample, initialCounts} from "./draw.mjs";
import {finishDrawOdds, oneBuildAway} from "./finish-odds.mjs";
export {drawOdds, drawProfile, hitChance, unseenDistricts} from "./draw.mjs";
export {finishDrawOdds} from "./finish-odds.mjs";

export {isHighIncome, colorProfile} from "./position.mjs";
export {characterProfile} from "./characters.mjs";
export const defaultWeights = Object.freeze({handProtection: 1.2, roleRisk: 1, taxCost: 0.65, openingPriority: 1,
    witchPassRisk: 0.5, duelWitchValue: 1.1, openingWitchControl: 4, wizardInformation: 2, firstDistrict: 0.5,
    setupLoss: 2.5, taxExtra: 1, taxRichBonus: 0.1, resourceDrive: 0, economy: 0, safety: 0, crown: 0,
    cityGrowth: 0, citySetup: 0, cityIncome: 0, specialSynergy: 0,
    immediatePoints: 0, futureIncome: 1, conditionalLinks: 0, leaderPressure: 0, draftValue: 0});

export function evaluate(api, view) {
    const ctx = context(api, view);
    const {me, rivals, competitive, gap, delay, closest, incomeWeight, highIncome, multiBuild} = ctx;
    const {unseen} = ctx;
    const sample = drawSample(ctx, api.getResourceCardCount(me.city, ctx.setup.rules));
    return {me, rivals, competitive, gap, delay, closest, incomeWeight, highIncome, multiBuild,
        favoriteSlot: ctx.favoriteSlot, threatSlot: ctx.threatSlot,
        unseen, startingOdds: view.startingOdds ?? drawProfile(initialCounts(view.setup)),
        drawOdds: Object.fromEntries(Object.entries(sample.counts).map(([type, count]) =>
            [type, sample.chance(new Set([type]), count)])),
        finishOdds: oneBuildAway(ctx) ? finishDrawOdds(api, ctx) : undefined,
        randomEstimate: deckEstimate(ctx), resourceEstimate: deckEstimate(ctx, {source: "resource"}),
        effectiveDraw: effectiveDraw(ctx), handCard: cardValue(ctx, "hand"), randomCard: cardValue(ctx),
        resourceCard: cardValue(ctx, "resource"), scholarCard: cardValue(ctx, "scholar")};
}

// The client supplies per-seat hand observations. Draft memory stays local to this bot.
export function createBot(api, overrides = {}, adjustWeights, policy) {
    for (const [key, weight] of Object.entries(overrides)) {
        if (!Object.hasOwn(defaultWeights, key) || !Number.isFinite(weight) || weight < 0)
            throw new RangeError("Invalid bot weight " + key);
    }
    const weights = Object.freeze({...defaultWeights, ...overrides});
    const local = {};
    return {
        decide(view, memory = local, acceptedChoice) {
            let {draft} = memory;
            const {room, player, slot} = view;
            if (!room.phase || room.currentPlayer !== slot || !player?.hand) return null;
            const currentDraft = draft?.round === room.roundNumber && draft?.slot === slot ? draft : null;
            const unusedRole = room.phase === 1 ? undefined : currentDraft?.unusedRole;
            const hiddenDiscards = room.phase === 1 ? undefined : currentDraft?.hiddenDiscards;
            const duel = observeDuel(view, draft);
            const singlePick = room.phase >= 2 ? currentDraft?.singlePick : undefined;
            const ctx = {...context(api, {...view, unusedRole, hiddenDiscards, duel, trio: currentDraft?.trio, singlePick}), weights};
            if (ctx.players === 3 && (room.phase !== 1 || player.choose?.length) && !room.characterInGame.includes("1_4") && !ctx.setup.districts.unique.theater) {
                const previous = currentDraft?.trio;
                ctx.trio = room.phase !== 1 ? previous : player.character.length
                    ? previous && {...previous, second: [...player.choose]}
                    : {first: [...player.choose], order: ctx.pickOrder};
            }
            policy?.prepare?.(ctx);
            if (adjustWeights) ctx.weights = adjustWeights(ctx, weights);
            const revision = room.stateRevision;
            Object.assign(ctx, observeTurn(api, memory, view));
            if (room.phase === 1) {
                if (!player.choose?.length) return null;
                const discard = player.action === "discard";
                const previous = draft?.slot === slot && draft?.round === room.roundNumber - 1;
                const protectedRoles = previous && ctx.setup.rules.preventRepeatedRandomDiscard ? draft.randomDiscards : [];
                const trees = draftTree(ctx, protectedRoles);
                const ranking = rankRoles(ctx, trees);
                duelDraft(ctx, ranking);
                prioritizePlans(ctx, ranking);
                policy?.draft(ctx, ranking, protectedRoles);
                const theater = discard ? undefined : planTheater(ctx, ranking, protectedRoles);
                // On a cold worker, rebuild any search trees for the actual
                // accepted pick, even if browser floating point ties differ
                if (acceptedChoice != null) {
                    const at = ranking.findIndex(entry => entry.role === acceptedChoice);
                    if (at > 0) {
                        ranking.unshift(...ranking.splice(at, 1));
                        if (duel) duel.savedPlan = ranking[0].response;
                    }
                }
                if (discard && duel) draft = {...currentDraft, slot, round: room.roundNumber,
                    duel: {...duel, ban: ranking[0].role}};
                const {house, excluded, randomDiscards} = draftDiscards(view, ctx.firstPick, ctx.players);
                if (!discard) draft = {round: room.roundNumber, slot, duel, trio: ctx.trio, theater, offers: [...player.choose],
                    table: ranking[0].table, tree: trees?.get(ranking[0].role), randomDiscards,
                    firstSlot: ctx.pickOrder[0], lastPickSlot: ctx.lastPickSlot, hiddenDiscards: excluded,
                    unusedRole: ctx.lastPickSlot === slot || duel?.second?.length === 2 || ctx.trio?.second?.length === 2
                        ? player.choose.find(role => role !== ranking[0].role) : undefined,
                    before: ctx.rivals.filter(p => room.playerCharacter[p.slot].length).map(p => p.slot)};
                // A Theater can privately change owners after the draft
                // Keep the known discards, but drop seat restrictions
                if (!discard && ctx.players >= 4 && !Object.values(room.playerDistricts).some(city => city.some(c => c.type === "theater"))) {
                    draft.singlePick = {offers: draft.offers, before: draft.before, players: ctx.players,
                        returnsTo: !house && room.characterInGame.length === ctx.players + 1 ? ctx.lastPickSlot : null};
                }
                memory.draft = draft;
                return {revision, event: discard ? "discard-character" : "take-character", args: [ranking[0].index],
                    reason: ranking[0].response ? "Оценить пару ролей и ответ соперника после сброса"
                        : ranking[0].samples ? "Сравнить исходы раунда при разных скрытых ролях и руках"
                        : discard ? "Убрать сильную альтернативу" : theater?.swap ? "Подготовить обмен в Театре"
                        : "Сравнение планов и рисков", ranking};
            }
            if (room.phase === 1.5)
                return {revision, ...useTheater(ctx, currentDraft, acceptedChoice)};
            if (currentDraft?.tree && player.character.includes(currentDraft.tree.role)) {
                ctx.scenario = conditionDraft(currentDraft.tree, ctx);
                if (ctx.scenario) ctx.outlook = currentDraft.tree.outlook;
            }
            policy?.forecast?.(ctx, currentDraft);
            const acting = withForecast(ctx, room.currentCharacter, currentDraft);
            const special = room.phase === 2 ? policy?.turn?.(acting, currentDraft) : null;
            const decision = special ?? (room.phase === 3 ? chooseCard(acting) : play(acting, currentDraft));
            rememberShaman(memory, view, decision);
            return {revision, ...(policy ? policy.action(acting, decision) : decision)};
        }
    };
}

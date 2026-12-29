import {distribution, planAttack} from "./read-table.mjs";
import {tactics} from "./tactics.mjs";
import {fiveSeatPlayout} from "./rollout.mjs";
import {tableSearch} from "./table-search.mjs";
import {finance} from "./finance.mjs";
import {createBot} from "./index.mjs";
import {counterpick, predictedTarget} from "./counterpick.mjs";

// These profiles are independent of seat, deal and opponent identities.
export const strategies = [
    {id: "greedy", name: "Жадный", weights: {resourceDrive: 1.4, roleRisk: 0.2, taxCost: 0.4}},
    {id: "economical", name: "Экономный", weights: {economy: 1, taxCost: 1.15, roleRisk: 1.25}},
    {id: "safe", name: "Безопасный", weights: {safety: 1, roleRisk: 4, handProtection: 2.4}},
    {id: "crown", name: "Держатель короны", weights: {crown: 4.5}},
    {id: "balanced", name: "Сбалансированный", weights: {}}
];

export const strategyFactories = strategies.map(({weights}) => api => createBot(api, weights));

const greedy = strategies[0].weights;
const economical = strategies[1].weights;
const income = {...economical, cityIncome: 1.2};

// The second lineup varies one priority within each family. The hybrid
// uses the midpoint of the original greedy and economical weights.
export const variants = [
    {id: "greedy_cautious", name: "Осторожный жадный",
        weights: {...greedy, roleRisk: 1.6, handProtection: 2}},
    {id: "greedy_economical", name: "Жадный с экономией",
        weights: {resourceDrive: 0.7, economy: 0.5, taxCost: 0.775, roleRisk: 0.725}},
    {id: "economical_tempo", name: "Экономный — темп",
        weights: {...economical, cityGrowth: 1.8, citySetup: 3.5}},
    {id: "economical_income", name: "Экономный — доход", weights: income},
    {id: "economical_synergy", name: "Экономный — комбинации",
        weights: {...income, specialSynergy: 1.25}}
];

export const variantFactories = variants.map(({weights}) => api => createBot(api, weights));

// A and B are the original controls. Each new profile uses the same bot
// instance all game, changing preferences as the public position changes.
export const adaptive = [
    strategies[1], variants[3],
    {id: "late_tempo", name: "Доход → темп", weights: {...income, draftValue: 12}},
    {id: "selective", name: "Доход + комбинации", weights: {...income, conditionalLinks: 1.25}},
    {id: "dynamic", name: "Динамический", weights: income}
];

export function phaseWeights(id, ctx, base) {
    const {me, rivals, room, final, gap} = ctx;
    if (final) return {...base, cityIncome: 0, conditionalLinks: 0, futureIncome: 0};
    const dynamic = id === "dynamic";
    const size = room.citySize - me.left;
    const danger = rivals.some(p => p.ready);
    const late = me.left <= 2 || danger;
    const w = {...base};
    // Two opposing picks in a round make a disrupted turn particularly
    // costly. Reserve enough to score now before a second role intervenes
    if (id === "late_tempo" && (ctx.players === 3 || ctx.players === 2 && (!room.characterInGame.includes("1_2") || size >= 3)))
        Object.assign(w, {cityIncome: 0.4, immediatePoints: 0.6, economy: 0.5, roleRisk: 2.4});

    // One targeted attack covers a smaller fraction of a large
    // table. A leader in reach of a finish still needs protection
    if (id === "late_tempo" && ctx.players >= 6 && !room.characterInGame.includes("1_2") &&
        !me.ready && !danger) w.roleRisk *= 4 / ctx.players;
    if (dynamic && size >= 3 && !late) w.conditionalLinks = 1.25;
    if (late && (dynamic || id === "late_tempo" || danger)) {
        Object.assign(w, {futureIncome: 0.2, cityIncome: 0, conditionalLinks: 0,
            cityGrowth: 1.8, citySetup: 3.5, immediatePoints: 0.7});
    }
    if (dynamic && me.ready) {
        w.roleRisk = 3;
        w.handProtection = 2.4;
    }
    if (dynamic && gap > 4) w.leaderPressure = 1.5;
    return w;
}

export const adaptiveFactories = adaptive.map(({id, weights}, i) => (api, policy) =>
    createBot(api, weights, i < 2 ? undefined : (ctx, base) => phaseWeights(id, ctx, base),
        policy?.draft ? policy : undefined));

// Each format can supply its own draft search, round simulation and move
// evaluation. Unregistered sizes keep the general multi-player strategy
export function expertModels(rules) {
    return {
        2: {draft: counterpick, action: predictedTarget},
        5: {
            prepare(ctx) { ctx.fiveSeat = true; },
            draft: tableSearch,
            simulate: rules && fiveSeatPlayout(rules.createSimulation),
            forecast(ctx, draft) {
                if (draft?.table) ctx.seatOdds = distribution(ctx, draft.table);
            },
            turn(ctx, draft) { return tactics(ctx) ?? planAttack(ctx, draft); },
            action: finance
        }
    };
}

export function expertFactory(api, models = expertModels()) {
    const model = ctx => models[ctx.players];
    return adaptiveFactories[2](api, {
        prepare(ctx) { model(ctx)?.prepare?.(ctx); },
        draft(ctx, ranking, protectedRoles) {
            const format = model(ctx);
            format?.draft?.(ctx, ranking, protectedRoles);
            format?.simulate?.(ctx, ranking);
        },
        forecast(ctx, draft) { model(ctx)?.forecast?.(ctx, draft); },
        turn(ctx, draft) { return model(ctx)?.turn?.(ctx, draft); },
        action(ctx, decision) { return model(ctx)?.action?.(ctx, decision) ?? decision; }
    });
}

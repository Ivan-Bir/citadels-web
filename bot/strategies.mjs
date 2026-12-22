import {createBot} from "./index.mjs";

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
    {id: "late_tempo", name: "Доход → темп", weights: income},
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

export const adaptiveFactories = adaptive.map(({id, weights}, i) => api =>
    createBot(api, weights, i < 2 ? undefined : (ctx, base) => phaseWeights(id, ctx, base)));

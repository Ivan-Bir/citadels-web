import {shared, character} from "./draft-weights.mjs";
import {canAdd} from "./position.mjs";
import {possibleRoles} from "./characters.mjs";

const cap = (x, scale = 1) => Math.max(-1, Math.min(1, (x || 0) / scale));

function dot(weights, values) {
    let sum = 0;
    for (let i = 0; i < weights.length; i++) sum += weights[i] * values[i];
    return sum;
}

// Relative value within this offer. Training varied one of the five
// highest ranked plans and measured progress at the next two picks
// and the final result. No identity, deal or opponent hand is an input
export function prioritizePlans(ctx, ranking) {
    const {api, player, room, me, rivals, players, draftPosition, setup, weights} = ctx;
    if (!weights.draftValue || players < 3 || ranking.length < 2 || player.action !== "choose") return;
    // Leave forced finishes, bans and deliberate Theater transfers to
    // their tactical planners. Protect a valuable possession, extortion
    // or refund when its estimated payoff covers the risk of losing it
    const first = ranking[0];
    if (room.buildingBan || first.race || me.city.some(c => c.type === "theater")) return;
    if (["1_2", "2_2", "6_2"].includes(first.role) && first.ability >= 3 && first.ability > first.risk) return;
    const roles = room.characterInGame;
    const possible = possibleRoles(ctx);
    const active = id => possible.includes(id) && !player.character.includes(id);
    const lead = me.points - Math.max(...rivals.map(p => p.points));
    const rich = Math.max(...rivals.map(p => p.gold));
    const most = Math.max(...rivals.map(p => p.cards));
    const closest = Math.min(...rivals.map(p => p.left));
    const danger = closest <= 2 ? 0.85 : 0;
    const critical = Number(closest <= 1);
    const close = Number(me.left <= 2);
    const ready = Number(me.left <= 1);
    const {gold, cards, city} = me;
    const empty = Number(!cards);
    const budget = gold + api.getResourceGold(city, setup.rules);
    const affordable = player.hand.filter(c => canAdd(ctx, c, null) && api.getBuildCost(city, c) <= budget).length;
    // Public pressure, private resources, initiative and available counters
    const position = [
        1, Number(room.roundNumber === 1) * 0.65, danger, critical, close * 0.8, ready * 0.9,
        cap(lead, 8) * 0.65, cap(players - 5, 2) * 0.55, Number(players === 3),
        Number(player.character.length > 0) * 0.75, (2 * draftPosition / (players - 1) - 1) * 0.55,
        cap(gold - 2, 4), cap(cards - 2, 3) * 0.65, empty * 0.72, Number(gold <= 1) * 0.6,
        cap(rich - 3, 4) * 0.6, cap(most - 3, 3) * 0.6, Number(!affordable) * 0.68,
        Number(!!room.buildingBan), Number(roles[0] === "1_2") * 0.68, Number(roles[0] === "1_1") * 0.6,
        Number(roles[0] === "1_3") * 0.65, Number(roles[2] === "3_1") * 0.6, Number(roles[2] === "3_2") * 0.55,
        Number(roles[1] === "2_2") * 0.65, Number(roles[7] === "8_1") * 0.45,
        Number(roles[7] === "8_2") * 0.5, Number(roles[7] === "8_3") * 0.6
    ];
    const plans = ranking.slice(0, 5);
    for (const option of plans) {
        const {role, score, builds, race, risk, ability, resources, drawCount, scenario, reply} = option;
        const income = api.getCharacterIncome(city, role);
        const rank = Number(role[0]);
        const count = builds?.length ?? 0;
        const built = Number(count > 0);
        const cost = builds?.reduce((sum, id) => sum + (api.districts[id]?.cost ?? 0), 0) ?? 0;
        const margin = race?.total ? race.projected - me.points + lead : 0;
        const plan = [
            // Tactical value, construction, remaining resources and chance of finishing
            cap(score, 14) * 2, cap(score, 5), cap(score, 26) * 2, Number(!!option.safeFinish),
            Number(!!option.safeSearch), Number(!!option.safe), cap(ability, 6), cap(resources, 3),
            cap(drawCount, 3), cap(option.utility, 5), cap(risk, 3), cap(option.catchRisk, 3),
            Number(option.resource === "coins"), built, cap(count - 1, 2), cap(cost, 6),
            cap(option.extraIncome, 2), cap(option.taxes), Number(!!race?.total), cap(margin, 5),
            cap(margin, 12), cap(option.estimate?.chance), cap(option.finish?.chance), cap(option.growth?.chance),
            // Projected replies, attacks, hand exposure and income
            cap(reply?.pressure, 10), cap(reply?.damage, 5), cap(reply?.finishBefore), cap(reply?.adjustment, 3),
            cap(scenario?.assassination), cap(scenario?.witch?.taken), cap(scenario?.blackmail),
            cap(scenario?.capturedBribes, 4), cap(option.exchange?.score, 7), cap(option.nextRoundRisk, 3),
            cap(option.parkCards, 2), cap(option.secureBuild, 5), cap(option.continuation, 4),
            cap(option.crown?.score, 4), cap(option.possession?.score, 8), cap(option.upgrade?.expected, 2),
            cap(option.handCard, 3), cap(option.factors?.size - 1), cap(option.factors?.color - 1),
            Number(!!option.factors?.contested), cap(income, 3), Number(income === 0),
            // Timing matters differently when another city can finish first
            cap(rank - 5, 4) * critical, cap(rank - 5, 4) * ready, Number(count >= 2), cap(cost - 4, 4) * built,
            cap(ability, 8) * danger, cap(resources, 4) * danger, cap(score, 18) * danger, cap(risk, 4) * danger,
            cap(margin, 8) * critical, cap(income, 3) * close, built * danger, cap(cost, 6) * danger,
            cap(drawCount, 2) * cap(affordable, 3), empty * cap(drawCount, 2),
            Number(rank > 1 && active("1_2")), Number(rank > 1 && active("1_1")), Number(rank > 1 && active("1_3")),
            Number(rank > 2 && active("2_2")) * cap(gold, 4), Number(rank > 3 && active("3_2")) * cap(cards, 3),
            Number(rank > 3 && active("3_1")) * cap(cards, 3), Number(rank === 5 && !!city.length && active("8_1")),
            Number(role === "5_1" && !!city.length && active("8_2")), cap(ability, 8) * empty, cap(risk, 3) * close,
            role === "6_2" && built ? cap(cost, 5) : 0, role === "8_3" ? cap(ability, 4) : 0,
            role === "1_3" ? cap(ability, 3) : 0
        ];
        const specific = position.concat(cap(income, 3) * 1.1, cap(ability, 5) * 0.65, cap(ability, 4) * danger * 0.6,
            cap(cost, 6) * 0.6, built * 0.65, cap(drawCount, 3) * 0.6, cap(risk, 3) * 0.45, cap(resources, 4) * 0.7);
        option.draftValue = dot(shared, plan) + dot(character[role], specific);
        option.draftScore = score + weights.draftValue * option.draftValue;
    }
    // A proven finish takes precedence over the statistical estimate
    plans.sort((a, b) => Number(!!b.race?.overtakes) - Number(!!a.race?.overtakes) ||
        Number(!!b.safeFinish) - Number(!!a.safeFinish) || Number(!!b.safeSearch) - Number(!!a.safeSearch) ||
        b.draftScore - a.draftScore);
    ranking.splice(0, plans.length, ...plans);
}

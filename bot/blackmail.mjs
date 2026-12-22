import {context, cardValue, deckEstimate} from "./position.mjs";
import {buildLimit, characterRules, income} from "./characters.mjs";
import {goldUtility} from "./economy.mjs";
import {plan, projectedScore, leadsOnBoard, turnForecast} from "./plans.mjs";
import {emperorChoice} from "./emperor.mjs";
import {targets} from "./roles.mjs";
import {districtCard, drawSample} from "./draw.mjs";

// Reconstruct the attacker's incentives, without their hand, draft offer
// or hidden token. An isolated remaining token is not proof of anything.
function estimateThreat(ctx) {
    const {room, blackmail, api, setup} = ctx;
    const role = room.currentCharacter;
    const board = blackmail?.board ?? room;
    const other = board.blackmailed?.find(id => id !== role);
    // This signal overrides the initial target ranking. A deliberate
    // bluff against the second victim remains possible, but very rare.
    if (other && blackmail?.unopened === other) return {chance: 0.99, other, unopened: true};
    const actor = board.witched === "2_2" ? "1_2" : "2_2";
    const slot = blackmail?.board.currentPlayer ??
        ctx.rivals.find(p => board.playerCharacter[p.slot].includes(actor))?.slot;
    if (!other || slot == null) return {chance: 0.5, other};
    // On late join, hide roles that had not yet been revealed at rank two.
    const playerCharacter = Object.fromEntries(Object.entries(board.playerCharacter).map(([id, roles]) =>
        [id, roles.map(r => r > "2_2" ? 0 : r)]));
    const observer = context(api, {slot, setup, room: {...board, playerCharacter, currentCharacter: "2_2"},
        player: {action: "blackmailer-action", character: [actor], hand: []}});
    const estimates = targets({...observer, weights: ctx.weights}, undefined, true);
    const interest = id => estimates.find(t => t.role === id)?.score ?? 0;
    const own = interest(role), alternative = interest(other);
    const odds = (own + 1) / (alternative + 1);
    return {chance: odds / (1 + odds), other, own, alternative, unopened: false};
}

// Evaluate each continuation from the same starting point. Payment is
// resolved before the character can use its ability or collect income.
function continuation(ctx, payment, drawn) {
    const {room, me, api, player} = ctx;
    const role = room.currentCharacter;
    const limit = buildLimit(role);
    const collector = room.witched === "2_2" ? "1_2" : "2_2";
    const rivals = ctx.rivals.map(p => room.playerCharacter[p.slot].includes(collector)
        ? {...p, gold: p.gold + payment, points: p.points + payment * api.countDistricts(p.city, "imperial_treasury")} : p);
    let king = room.king;
    const left = me.gold - payment;
    const color = income(ctx, role);
    let bonus = characterRules(role).startGold ?? 0;
    if (role === "9_3") bonus = room.tax;
    if (role === "9_2") {
        const fourth = room.characterInGame[3];
        const neighbors = [ctx.pickOrder[(ctx.draftPosition + 1) % ctx.players], ctx.pickOrder.at(ctx.draftPosition - 1)];
        if (room.assassined !== fourth && neighbors.some(slot => room.playerCharacter[slot].includes(fourth))) bonus = 3;
    }
    if (role === "5_2") bonus = Number(rivals.some(p => p.gold > left));
    if (role === "4_2") {
        const crown = emperorChoice({...ctx, rivals}, {budget: left + color, limit});
        bonus = Number(crown?.payment === "coin");
        king = crown?.slot ?? king;
    }
    const budget = left + color + bonus;
    const next = {...ctx, me: {...me, gold: budget}, rivals,
        room: {...room, phase: 2, king, tookResource: true, incomeAction: false, buildDistricts: limit}};
    const build = plan(next, budget, role, limit, 0, {incomeTaken: true});
    const score = build?.score ?? projectedScore(next, me.city, player.hand, budget);
    const gold = build ? build.gold + build.refund : budget;
    const wins = build?.wins ?? (ctx.final && leadsOnBoard(next, score, gold));
    // Priority is the gain relative to passing with *this* budget. Value
    // that budget once, without adding the remaining coins a second time.
    const reserve = goldUtility({...next, me: {...me, gold: 0}}, budget, role, build);
    const kept = drawn && (!build || build.hand.includes(drawn));
    const card = kept ? drawn.type === "secret_vault" ? 3 : cardValue(ctx, "known") : 0;
    const forecast = turnForecast(next, role, build, budget);
    const value = ctx.final ? score.total - Math.max(...rivals.map(p => p.points)) + (forecast?.value ?? 0)
        : reserve + (build?.priority ?? 0) + card + (forecast?.value ?? 0) - (build?.transferDelta ?? 0);
    return {budget, color, bonus, builds: build?.builds ?? [], gold, wins, score: score.total, value, forecast};
}

function outcomes(ctx, threat, drawn) {
    const gold = ctx.me.gold;
    const fee = Math.floor(gold / 2);
    const afterPayment = continuation(ctx, fee, drawn);
    const afterLoss = gold ? continuation(ctx, gold, drawn) : afterPayment;
    const afterBluff = fee ? continuation(ctx, 0, drawn) : afterPayment;
    const average = key => threat.chance * Number(afterLoss[key]) + (1 - threat.chance) * Number(afterBluff[key]);
    const refusal = average("value");
    const saveWin = afterPayment.wins && !afterLoss.wins;
    const riskForWin = ctx.final && !afterPayment.wins && afterBluff.wins;
    const pay = !fee || saveWin || (!riskForWin && afterPayment.value > refusal + 1e-9);
    return {threat, fee, afterPayment, afterLoss, afterBluff, refusal, pay,
        value: pay ? afterPayment.value : refusal, winChance: pay ? Number(afterPayment.wins) : average("wins")};
}

export function blackmailResponse(ctx) {
    const result = outcomes(ctx, estimateThreat(ctx));
    const {pay, fee, afterPayment, afterBluff, threat} = result;
    const reason = !fee ? "Снять угрозу бесплатно" :
        pay && afterPayment.wins ? "Сохранить победную постройку после откупа" :
        !pay && afterBluff.wins ? "Отказаться от выплаты ради шанса на победу" :
        pay && threat.unopened ? "Откупиться после невскрытой угрозы другому игроку" :
        pay ? "Сохранить более выгодный план после откупа" : "Рискнуть с учётом вероятности блефа";
    return {event: "blackmailed-response", args: [pay ? "yes" : "no"], reason, ...result};
}

function withCard(ctx, threat, card) {
    return outcomes({...ctx, player: {...ctx.player, hand: [...ctx.player.hand, card]},
        me: {...ctx.me, cards: ctx.me.cards + 1}}, threat, card);
}

function compare(a, b) {
    const win = a.winChance - b.winChance;
    return Math.abs(win) > 1e-9 ? win : a.value - b.value;
}

export function blackmailCard(ctx) {
    const threat = estimateThreat(ctx);
    const options = ctx.player.choose.map((c, index) => ({index, ...withCard(ctx, threat, c)}));
    const best = options.sort((a, b) => compare(b, a))[0];
    return {event: "take-card", args: [best.index], reason: "Выбрать карту с учётом откупа и риска потери золота", ...best};
}

// Price the best available card, sampling without replacement. Each
// hypothetical hand can make a different decision about paying the fee.
function drawValue(ctx, threat) {
    const {me, api} = ctx;
    const sample = drawSample(ctx, api.getResourceCardCount(me.city));
    const {counts, seen} = sample;
    if (!seen) return null;
    const options = [];
    for (const [type, copies] of Object.entries(counts)) {
        if (!copies) continue;
        const {value, winChance, afterPayment} = withCard(ctx, threat, districtCard(api, type));
        options.push({type, copies, value, winChance, afterPayment});
    }
    let hits = 0, chance = 0, value = 0, winChance = 0;
    const plans = new Map();
    const types = new Set();
    for (const card of options.sort((a, b) => compare(b, a))) {
        hits += card.copies;
        types.add(card.type);
        const cumulative = sample.chance(types, hits);
        const share = cumulative - chance;
        value += share * card.value;
        winChance += share * card.winChance;
        if (share > 0 && threat.unopened) {
            const {budget, builds} = card.afterPayment;
            const key = [budget, ...builds].join("/");
            const option = plans.get(key) ?? {budget, builds, chance: 0};
            option.chance += share;
            plans.set(key, option);
        }
        chance = cumulative;
    }
    // Library keeps the other cards too. Replan the full hand on receipt.
    if (api.countDistricts(me.city, "library"))
        value += (seen - 1) * (ctx.final ? api.countDistricts(me.city, "map_room") :
            deckEstimate(ctx, {count: seen - 1}).value);
    return {value, winChance, seen, fee: Math.floor(me.gold / 2),
        paidPlans: plans.size ? [...plans.values()].sort((a, b) => b.chance - a.chance) : undefined};
}

export function resourceBeforeBlackmail(ctx) {
    const {me, api} = ctx;
    const threat = estimateThreat(ctx);
    const gold = me.gold + 2 + api.countDistricts(me.city, "gold_mine");
    const coins = outcomes({...ctx, me: {...me, gold}}, threat);
    const draw = drawValue(ctx, threat);
    const cards = draw && compare(draw, coins) > 1e-9;
    return {event: "take-resources", args: [cards ? "card" : "coins"],
        reason: "Сравнить золото и добор с учётом ответа на шантаж", threat, coins, draw};
}

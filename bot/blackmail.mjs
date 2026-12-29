import {canAdd, context, cardValue, deckEstimate} from "./position.mjs";
import {buildLimit, characterRules, income} from "./characters.mjs";
import {goldUtility, laterBuild, resourcePlan} from "./economy.mjs";
import {plan, projectedScore, leadsOnBoard, turnForecast} from "./plans.mjs";
import {emperorChoice} from "./emperor.mjs";
import {targets} from "./roles.mjs";
import {districtCard, drawSample, sampleOdds} from "./draw.mjs";
import {nextFinish, wizardOpportunity} from "./wizard.mjs";
import {decorations, margin, rankNineNext} from "./standings.mjs";
import {marshalFinish} from "./marshal.mjs";
import {finishingExchange} from "./diplomat.mjs";

// Pairwise log odds fitted on 2,685 simulated responses. Columns
// correspond to the four successive choices, not character ranks
const threatWeights = {
    "3_2": [1.32, 0.81, -1.6, -0.07],
    "4_1": [1.83, -0.33, -1.38, 0.1],
    "5_1": [0.46, -0.1, -0.7, 0.34],
    "6_2": [0.96, 1.5, -0.2, 0.78],
    "7_4": [1.43, -1.22, -2.47, -0.98],
    "8_1": [1.79, 0.04, -1.43, -0.88]
};

// The victim remembers both offers. Even a card we know to have
// discarded can be the real target in the Blackmailer's view
function duelThreat({duel, players, setup}, board, role, other, prior) {
    if (players !== 2 || !duel?.opener || !duel.first || !duel.second ||
        !threatWeights[role] || !threatWeights[other] || board.characterInGame.length !== 8 ||
        !board.characterInGame.includes("1_2") || setup.districts.unique.theater) return prior;
    const stage = id => duel.first.length === 7 ?
        (!duel.first.includes(id) || id === duel.opener ? 0 : 2) : duel.second.includes(id) ? 3 : 1;
    const difference = threatWeights[other][stage(other)] - threatWeights[role][stage(role)];
    const signal = 1 / (1 + Math.exp(difference));
    return Math.max(0.1, Math.min(0.9, 0.65 * signal + 0.35 * prior));
}

// Adjust the public targeting odds for the victim's own identity
// A rich Alchemist or Magician can lose a funded turn, whereas a
// mixed-income role can still collect after responding to a bluff
function exposure(role) {
    if (role === "6_2" || role === "3_1") return 0.5;
    if (role === "4_4" || role === "5_2") return -0.45;
    return role === "7_3" ? -0.2 : 0;
}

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
    let odds = (own + 1) / (alternative + 1);
    if (ctx.players === 2 && ctx.duel?.extorted) {
        // Only an actual collection discloses the token. A paid fee is
        // compatible with either assignment, even if the price was zero
        const count = id => Math.min(2, ctx.duel.extorted[id] ?? 0);
        odds *= (1 + count(role) * 2) / (1 + count(other) * 2);
    }
    if (ctx.players < 4 || !blackmail?.board)
        return {chance: duelThreat(ctx, board, role, other, odds / (1 + odds)), other, own, alternative, unopened: false};
    // Never treat the gold just collected as visible at token placement
    const wealth = gold => Math.min(7, gold);
    const average = observer.rivals.reduce((sum, p) => sum + wealth(p.gold), 0) / observer.rivals.length;
    const surplus = wealth(board.playerGold[ctx.slot]) - average;
    // An earlier bluff can collect a fee before the genuine token opens
    // An earlier role still marked at our turn was skipped, not exposed
    const order = role < other ? -0.29 : room.blackmailed.length > 1 ? 0.58 : 0.23;
    odds *= Math.exp(0.22 * surplus + exposure(role) - exposure(other) + order);
    const chance = Math.max(0.15, Math.min(0.85, odds / (1 + odds)));
    return {chance, other, own, alternative, unopened: false};
}

// At the response prompt the engine has not activated the role yet
// Check the winning actions it will unlock after resolving this payment
function closingAbility(ctx, left, build) {
    const {room, player, me} = ctx;
    const role = room.currentCharacter;
    if (role === "9_1") {
        const decorate = (city, hand, gold) => decorations(city, gold, 2, (cards, balance) =>
            projectedScore(ctx, cards, hand, balance));
        let best = decorate(me.city, player.hand, left);
        // The Artist secures a winning pair before spending on a build
        const first = best.index != null && margin(ctx, best).result > 0;
        if (!first && build) best = decorate(build.city, build.hand, build.gold);
        if (best.index == null) return;
        const {lead, result} = margin(ctx, best);
        return {score: best.total, gold: best.gold, builds: first ? [] : build?.builds ?? [],
            value: lead, wins: result >= 0, decorations: (first ? left : build?.gold ?? left) - best.gold};
    }
    if (role !== "8_3" && role !== "8_2") return;
    // Start before military income. A new red district may increase it,
    // but the income cannot be collected twice
    const turn = {...ctx, me: {...me, gold: left}, room: {...room, incomeAction: true},
        player: {...player, action: role === "8_3" ? "marshal-action" : "diplomat-action"}};
    if (role === "8_3") {
        const raid = marshalFinish(turn);
        if (raid?.captured) return {score: raid.own.total, gold: raid.own.gold, builds: raid.builds,
            value: raid.lead, wins: raid.result >= 0, captured: raid.captured};
    } else {
        const trade = finishingExchange(turn);
        if (trade?.standing) return {score: trade.total, gold: trade.endGold, builds: trade.builds,
            value: trade.standing.lead, wins: trade.standing.result >= 0, received: trade.receive};
    }
}

// Evaluate each continuation from the same starting point. Payment is
// resolved before the character can use its ability or collect income.
function continuation(ctx, payment, drawn, later, chance) {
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
    // The opening order ranks districts against each other. Losing the
    // purse delays the build but does not discard the district itself
    const priced = {...next, weights: {...next.weights, openingPriority: 0}};
    const build = plan(priced, budget, role, limit, 0, {incomeTaken: true});
    const special = ctx.final && closingAbility(next, left, build);
    if (special) return {budget, color, bonus, ...special};
    const gold = build ? build.gold + build.refund + build.relief :
        budget || (ctx.final ? api.getPoorHouseIncome(me.city) : 0);
    const score = build?.score ?? projectedScore(next, me.city, player.hand, gold);
    // A build ahead of the visible scores can lose to rank nine
    const standing = ctx.final && rankNineNext(next) ? margin(next, {...score, gold}) : null;
    const wins = standing ? standing.result >= 0 : build?.wins ?? (ctx.final && leadsOnBoard(next, score, gold));
    // Priority is the gain relative to passing with *this* budget. Value
    // that budget once, without adding the remaining coins a second time.
    const reserve = goldUtility({...next, me: {...me, gold: 0}}, budget, role, build);
    const kept = drawn && (!build || build.hand.includes(drawn));
    let card = kept ? drawn.type === "secret_vault" ? 3 : cardValue(ctx, "known") : 0;
    // A blackmailed Navigator must resolve the ordinary resource first.
    // Reprice the ability after each possible payment, including a bluff
    let navigator;
    if (role === "7_2" && !ctx.final) {
        const choice = resourcePlan(next, {navigator: true});
        const cards = choice.resource === "card";
        // The shortfall bonus breaks a tie within the ability. It is
        // not additional income on top of the four available coins
        const payout = characterRules(role).resourceChoice;
        navigator = {resource: choice.resource, value: cards ? choice.draw : goldUtility(next, payout, role)};
        // The ordinary card competes with the four the Navigator will
        // keep. Value surplus only as selection unless it scores directly
        const extra = Math.min(payout, room.districtDeckCount + room.districtDiscardCount);
        if (cards && kept && drawn.type !== "secret_vault" && !api.countDistricts(me.city, "map_room") &&
            player.hand.length + extra > me.left)
            card *= 1 / (1 + 2 * (player.hand.length + extra - me.left));
    }
    const wizard = role === "3_2" ? wizardOpportunity(next, build) : 0;
    const forecast = turnForecast(next, role, build, budget);
    const value = ctx.final ? (standing?.lead ?? score.total - Math.max(...rivals.map(p => p.points)) + (forecast?.value ?? 0))
        : reserve + (build?.priority ?? 0) + card + wizard + (navigator?.value ?? 0) +
            (forecast?.value ?? 0) - (build?.transferDelta ?? 0);
    const follow = later && !wins ? secondPayment(ctx, later, chance, gold,
        build?.city ?? me.city, build?.hand ?? player.hand) : 0;
    return {budget, color, bonus, builds: build?.builds ?? [], gold, wins, score: score.total,
        value: value + follow, forecast, navigator, wizard};
}

// A bribe removes only this mark. Refusing a bluff leaves the real
// mark for our other character. A collection clears both marks
function secondPayment(ctx, role, chance, gold, city, hand) {
    const {api, room, setup} = ctx;
    const me = {...ctx.me, city, gold, cards: hand.length};
    const tax = income({...ctx, me}, role);
    const rebate = characterRules(role).refund;
    function buildValue(balance) {
        let best = 0;
        for (const card of hand) {
            if (["mirror_hall", "secret_vault"].includes(card.type) ||
                api.getCharacterBuildRestriction(role, card) || !api.canAddDistrict(city, card.type, setup.rules)) continue;
            const price = api.getBuildCost(city, card);
            if (price > balance + tax) continue;
            const end = api.getCityDistrictCount([...city, card]) >= room.citySize;
            const bonus = end ? setup.rules.bonuses.firstCity : 0;
            best = Math.max(best, 0.6 * card.cost + bonus + (rebate ? price * 0.55 : 0));
        }
        return best;
    }
    function resource(coins) {
        const amount = gold + coins;
        const fee = Math.floor(amount / 2);
        const paid = buildValue(amount - fee) - 1.5 * fee;
        const refuse = chance * (buildValue(0) - 1.5 * amount) + (1 - chance) * buildValue(amount);
        const value = coins ? 0.65 * coins : hand.length ? 0.9 : 1.6;
        return Math.max(paid, refuse) + value;
    }
    const cash = resource(api.getResourceGold(city, ctx.setup.rules));
    return room.districtDeckCount + room.districtDiscardCount > 0 ? Math.max(cash, resource(0)) : cash;
}

function outcomes(ctx, threat, drawn) {
    const gold = ctx.me.gold;
    const fee = Math.floor(gold / 2);
    const {room, player} = ctx;
    const other = threat.other;
    const later = ctx.players === 2 && !ctx.final && !room.buildingBan && !ctx.setup.districts.unique.theater &&
        room.characterInGame.join() === "1_2,2_2,3_2,4_1,5_1,6_2,7_4,8_1" &&
        other > room.currentCharacter && room.blackmailed?.includes(other) && player.character.includes(other) &&
        other !== room.witched && other !== room.assassined && buildLimit(other) > 0 && other;
    const afterPayment = continuation(ctx, fee, drawn, later, 1 - threat.chance);
    const afterLoss = gold ? continuation(ctx, gold, drawn, later, 0) : afterPayment;
    const afterBluff = fee ? continuation(ctx, 0, drawn, later, 0.99) : afterPayment;
    if (fee && !later) {
        for (const turn of [afterPayment, afterLoss, afterBluff]) {
            if (!turn.wins && !turn.builds.length) turn.value += laterBuild(ctx, turn.gold);
        }
        // A single retained coin can fund a high-value district next
        // round. The next role and the survival of the hand are uncertain
        if (ctx.players >= 4 && ctx.me.ready && !ctx.final && !afterPayment.builds.length &&
            !afterBluff.builds.length && !afterLoss.builds.length) {
            for (const turn of [afterPayment, afterLoss, afterBluff]) {
                const finish = Math.max(0, ...player.hand.map(c => nextFinish(ctx, ctx.me, c, turn.gold)));
                turn.value += ctx.incomeWeight * finish;
            }
        }
    }
    // The Architect receives two automatic draws only after answering
    if(ctx.fiveSeat && ctx.room.currentCharacter==='7_1' && !ctx.room.buildingBan && (ctx.final||ctx.closest===1)){
        const sample=drawSample(ctx,2)
        for(const turn of new Set([afterPayment,afterLoss,afterBluff])){
            if(turn.wins)continue
            const odds=sampleOdds(sample,type=>{
                const card=districtCard(ctx.api,type)
                if(ctx.api.getBuildCost(ctx.me.city,card)>turn.budget||!canAdd(ctx,card,'7_1'))return false
                const city=[...ctx.me.city,card]
                const balance=turn.budget-ctx.api.getBuildCost(ctx.me.city,card)
                const score=projectedScore(ctx,city,[...ctx.player.hand,card],balance)
                return (ctx.final||score.citySize>=ctx.room.citySize)&&leadsOnBoard(ctx,score,balance)
            })
            turn.drawChance=odds.chance
            turn.value+=odds.chance*7
        }
    }
    const average = key => threat.chance * Number(afterLoss[key]) + (1 - threat.chance) * Number(afterBluff[key]);
    const refusal = average("value");
    const saveWin = afterPayment.wins && !afterLoss.wins;
    const riskForWin = ctx.final && !afterPayment.wins && afterBluff.wins;
    // The ordinary resource is already held. Include the cost of handing
    // coins to the attacker when comparing a sure fee with a refusal
    const priceGift = ctx.players === 2 || ctx.players >= 4 || ctx.room.currentCharacter === "7_2";
    const transfer = priceGift && !ctx.final ? 1 / ctx.rivals.length : 0;
    // A prior collection is evidence that the opponent will open the
    // token. Allow less downside on another large purse, except when
    // the only winning line requires taking that risk
    const caution = ctx.players === 2 && gold >= 4 && !ctx.final && ctx.duel?.extorted &&
        Object.keys(ctx.duel.extorted).length ? 0.15 * gold : 0;
    const success=t=>Number(t.wins)||t.drawChance||0
    const gamble=threat.chance*success(afterLoss)+(1-threat.chance)*success(afterBluff)
    const difference=success(afterPayment)-gamble
    const preferOdds = (afterPayment.drawChance!=null||afterBluff.drawChance!=null)&&Math.abs(difference)>1e-9;
    const pay = !fee || (preferOdds ? difference>0 : saveWin || (!riskForWin && afterPayment.value - transfer * fee >
        refusal - transfer * threat.chance * gold - caution + 1e-9));
    return {threat, fee, afterPayment, afterLoss, afterBluff, refusal, pay,
        value: pay ? afterPayment.value - transfer * fee : refusal - transfer * threat.chance * gold,
        winChance: pay ? success(afterPayment) : gamble};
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
    const next = {...ctx, player: {...ctx.player, hand: [...ctx.player.hand, card]},
        me: {...ctx.me, cards: ctx.me.cards + 1}};
    if (["7_2", "3_2"].includes(ctx.room.currentCharacter) || ctx.fiveSeat && ctx.room.currentCharacter === "7_1") {
        // A kept card cannot be among the four drawn after the response
        const {room, api, me} = ctx;
        const pool = room.districtDeckCount + room.districtDiscardCount;
        const offered = room.phase === 3 ? ctx.player.choose.length : 0;
        const kept = api.countDistricts(me.city, "library") ? api.getResourceCardCount(me.city, ctx.setup.rules) : 1;
        const left = Math.max(0, pool + offered - kept);
        const deck = Math.min(left, Math.max(0, room.districtDeckCount - (offered ? 0 : api.getResourceCardCount(me.city, ctx.setup.rules))));
        next.room = {...room, districtDeckCount: deck, districtDiscardCount: left - deck};
        const {counts, total} = ctx.unseen;
        if (counts[card.type]) next.unseen = {counts: {...counts, [card.type]: counts[card.type] - 1}, total: total - 1};
    }
    return outcomes(next, threat, card);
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
    const sample = drawSample(ctx, api.getResourceCardCount(me.city, ctx.setup.rules));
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
    const gold = me.gold + api.getResourceGold(me.city, ctx.setup.rules);
    const coins = outcomes({...ctx, me: {...me, gold}}, threat);
    const draw = drawValue(ctx, threat);
    const cards = draw && compare(draw, coins) > 1e-9;
    return {event: "take-resources", args: [cards ? "card" : "coins"],
        reason: "Сравнить золото и добор с учётом ответа на шантаж", threat, coins, draw};
}

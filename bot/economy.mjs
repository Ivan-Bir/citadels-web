import {canAdd, cardValue, deckEstimate, spareGoldValue, usableCards} from "./position.mjs";
import {crownInvestment, frameworkOptionValue, handOrder, plan, turnForecast} from "./plans.mjs";
import {withBanditGain} from "./standings.mjs";
import {buildLimit, grossIncome, retained as retainedGain, characterRules, income, incomeKind, possibleRoles, nextMagicianRisk, nextBlackmailRisk} from "./characters.mjs";
export {income} from "./characters.mjs";
import {districtCard, drawSample, eachDrawGroup, followUpChance, hitChance, sampleOdds} from "./draw.mjs";
import {finishDrawOdds, oneBuildAway} from "./finish-odds.mjs";
import {wizardFinish} from "./wizard.mjs";
import {strategistValue} from "./strategist.mjs";
import {forgeDraw} from "./development.mjs";
import {moneylenderFinish} from "./philharmonic.mjs";

function kept(ctx, count) {
    const available = ctx.room.districtDeckCount + ctx.room.districtDiscardCount;
    const drawn = Math.min(available, count);
    return retainedGain(ctx, drawn);
}

// Capacity of a single draw. The Collector still needs matching cards in the deck.
export function roleDraw(ctx, role) {
    const rules = characterRules(role);
    if (["mixed", "cards"].includes(incomeKind(ctx, role)))
        return kept(ctx, ctx.api.getCharacterIncome(ctx.me.city, role));
    if (rules.resourceChoice) return kept(ctx, rules.resourceChoice);
    switch (role) {
        case "7_1": case "7_4": return kept(ctx, 2);
        case "7_3": return kept(ctx, 1);
        default: return 0;
    }
}

// The empty-hand check happens once, after construction. Each Park then
// draws its own pair, sharing with the Bandit if required.
export function parkDraw(ctx, city, remaining, role = ctx.room.currentCharacter) {
    if (remaining || role === "1_2") return 0;
    return kept(ctx, 2 * ctx.api.countDistricts(city, "park"));
}

export function parkValue(ctx, build, count, role = ctx.room.currentCharacter) {
    if (!count) return 0;
    const city = build?.city ?? ctx.me.city;
    if (ctx.final || build?.wins) return count * ctx.api.countDistricts(city, "map_room");
    const empty = {...ctx, player: {...ctx.player, hand: []},
        me: {...ctx.me, city, cards: 0, gold: build?.gold ?? ctx.me.gold}};
    return Math.max(0, count * deckEstimate(empty, {role, count, future: true}).value - nextMagicianRisk(ctx, count));
}

export function effectiveDraw(ctx) {
    const {me, api, room, player} = ctx;
    const options = [];
    const roles = room.phase === 1 ? possibleRoles(ctx) : ctx.setup.characters;
    for (const role of roles) {
        const count = roleDraw(ctx, role);
        if (count > 1) options.push({source: role, count});
    }
    const library = kept(ctx, api.getResourceCardCount(me.city, ctx.setup.rules));
    if (library > 1 && api.countDistricts(me.city, "library")) options.push({source: "library", count: library});
    const park = parkDraw(ctx, me.city, player.hand.length);
    if (park > 1) options.push({source: "park", count: park});
    const forge = me.city.findIndex(card => card.type === "forgery" &&
        (room.phase === 1 || card.actionsUsed?.forgery !== room.turnId));
    if (forge >= 0 && me.gold >= 2 && kept(ctx, 3) > 1)
        options.push({source: "forgery", count: kept(ctx, 3), index: forge});
    return options;
}

// This budget already includes existing district income. A build may earn
// more only if it is affordable before that income is collected.
function budgetPlan(ctx, budget, role, limit, deferredCoins = 0) {
    const included = ctx.room.phase === 1 || ctx.room.incomeAction ? income(ctx, role) : 0;
    const pending = deferredCoins && included > 0 && ctx.setup.characters.includes("9_3");
    // Compare building with cash on hand, collecting color income first,
    // and spending the full budget. Only the first order can defer both sources.
    const normal = plan(ctx, budget, role, limit, pending ? deferredCoins + included : deferredCoins,
        {budgetedIncome: included});
    if (!pending) return normal;
    const early = plan(withBanditGain(ctx, grossIncome(ctx, role) - included),
        budget, role, limit, deferredCoins, {incomeTaken: true});
    if (early?.buildBeforeGold && (!normal || early.priority > normal.priority ||
        early.priority === normal.priority && early.taxes < normal.taxes))
        return {...early, incomeFirst: true};
    return normal;
}

// Estimate a last build from a public empty hand. We only know the observer's
// unseen pool. Taking gold and choosing a card are mutually exclusive.
export function emptyHandFinish(ctx, p, role, unseen) {
    const {api, room} = ctx;
    const available = room.districtDeckCount + room.districtDiscardCount;
    if (!available || room.buildingBan || !p.ready || p.cards) return 0;
    const seat = {...ctx, me: p, slot: p.slot};
    const earnings = income(seat, role);
    const rules = characterRules(role);
    const bonus = role === "9_3" ? room.tax : rules.startGold ?? 0;
    const flexible = incomeKind(seat, role) === "mixed" ? earnings : 0;
    const ability = flexible ? 0 : role === "7_3" ? 7 : roleDraw(seat, role);
    const gold = api.getResourceGold(p.city, ctx.setup.rules);
    // Bound the resource before combining it with other draws. Even a
    // maximum-size request cannot see more than the two physical piles
    const cards = Math.min(available, api.getResourceCardCount(p.city, ctx.setup.rules));
    const forges = api.countDistricts(p.city, "forgery");
    const prices = new Map();
    const fills = card => canAdd(ctx, card, role, p.city) &&
        !api.getCharacterBuildRestriction(role, card) && api.getCityDistrictCount([...p.city, card]) >= room.citySize;
    const view = {...ctx, unseen};
    const pool = drawSample(view, ability + flexible + 3 * forges + cards);
    for (const [type, copies] of Object.entries(pool.counts)) {
        if (!copies) continue;
        const card = districtCard(api, type);
        if (type === "mirror_hall" ? ![ctx.me, ...ctx.rivals].some(other => other.slot !== p.slot &&
            other.city.some(c => c.type !== "theater" && fills(c))) : !fills(card)) continue;
        prices.set(type, api.getBuildCost(p.city, card));
    }
    let best = 0;
    function search(budget, sample) {
        if (budget < 0 || !sample) return;
        const odds = sampleOdds(drawSample(view, sample), type => prices.get(type) <= budget);
        best = Math.max(best, odds.chance);
    }
    for (let drawn = 0; drawn <= flexible; drawn++) {
        for (let count = 0; count <= forges; count++) {
            const budget = p.gold + bonus + earnings - drawn - 2 * count;
            const sample = ability + drawn + 3 * count;
            search(budget + gold, sample);
            search(budget, sample + cards);
        }
    }
    return best;
}

// Price only the part of an income that is likely to be spent soon at full
// value. A funded hand and an empty hand have different uses for more gold.
export function goldUtility(ctx, gold, role, build) {
    const {api, me} = ctx;
    if (!gold) return 0;
    const costs = usableCards(ctx, role).map(c => api.getBuildCost(me.city, c));
    const target = costs.length ? Math.max(...costs) : 6;
    let needed = Math.min(gold, Math.max(0, target - me.gold));
    // The last card can consume the entire treasury. Reserve enough to
    // spend the next resource on a card, just as for an already empty hand.
    if (build && !build.hand.length && !ctx.final && build.score.citySize < ctx.room.citySize) {
        const reserve = build.gold + build.refund + build.extraIncome;
        needed = Math.max(needed, Math.min(gold, 6 - Math.max(0, reserve - gold)));
    }
    const saved = api.countDistricts(me.city, "imperial_treasury") * (1 - ctx.incomeWeight);
    return needed + (gold - needed) * (saved + spareGoldValue * ctx.incomeWeight);
}

// Outside the closing search, a hand full of known duplicates still
// has uses as payment, exhibits or Map Room points
export function magicianExchange(ctx, hand = ctx.player.hand) {
    if (hand.some(c => c.type === "secret_vault")) return null;
    const price = cardValue(ctx, "transfer", "3_1");
    let best = null;
    for (const rival of ctx.rivals) {
        const gain = rival.cards - hand.length;
        if (gain <= 0) continue;
        if (rival.known.length === rival.cards &&
            !ctx.me.city.some(c => ["map_room", "museum", "laboratory", "flea_market", "quarry"].includes(c.type)) &&
            rival.known.every(type => !["secret_vault", "mirror_hall"].includes(type) &&
                !ctx.api.canAddDistrict(ctx.me.city, type, ctx.setup.rules))) continue;
        // The one player with the largest hand may build before rank three.
        // At execution time the current hand counts already reflect this.
        const actsEarlier = ctx.room.phase === 1 && rival.cards >= 3 &&
            ctx.rivals.every(other => other === rival || other.cards < rival.cards) &&
            !ctx.room.buildingBan && possibleRoles(ctx).some(id => id < "3_1" && id !== "1_2" &&
                ctx.player.choose.includes(id) !== !!ctx.room.playerCharacter[rival.slot].length);
        const expectedGain = actsEarlier ? gain - 1 : gain;
        if (expectedGain <= 0) continue;
        const tempo = (rival.canFinish ? 1.5 : 0) + (rival.slot === ctx.threatSlot ? 0.5 : 0);
        const value = expectedGain * price + tempo * (hand.length ? 0.5 : 1);
        if (value > (best?.value ?? 0)) best = {target: rival.slot, gain: expectedGain, value};
    }
    return best;
}

// Coins left over after building can bridge the gap to a known district
// next turn, even after allowing for the ordinary two-coin resource.
function reserveValue(ctx, now, funded, coins) {
    if (!now || !funded || ctx.final || funded.wins) return 0;
    const available = now.gold + now.refund;
    const saved = Math.min(coins, funded.gold + funded.refund - available);
    if (saved <= 0) return 0;
    const nextIncome = ctx.api.getResourceGold(funded.city, ctx.setup.rules);
    let shortfall = 0;
    for (const card of funded.hand) {
        if (!canAdd(ctx, card, null, funded.city)) continue;
        shortfall = Math.max(shortfall, ctx.api.getBuildCost(funded.city, card) - nextIncome - available);
    }
    return Math.min(saved, shortfall) * ctx.incomeWeight;
}

function drawCandidates(ctx, choices, requested = ctx.api.getResourceCardCount(ctx.me.city, ctx.setup.rules)) {
    if (choices) return {pool: choices, total: choices.length, seen: choices.length,
        chance: (_, hits) => Number(hits > 0)};
    const sample = drawSample(ctx, requested);
    const pool = Object.keys(sample.counts).filter(type => sample.counts[type]).map(type => districtCard(ctx.api, type));
    return {...sample, pool};
}

function bestDraw({total, seen, counts, pool, chance: probability}, outcomes, budget) {
    if (!outcomes.length) return null;
    outcomes.sort((a, b) => b.value - a.value);
    // The increase in cumulative probability is the chance that this is the
    // best available result. Two hits in one draw still buy just one build.
    const types = new Set();
    let hits = 0, chance = 0, expected = 0;
    for (const option of outcomes) {
        types.add(pool[option.index].type);
        hits += option.copies;
        const cumulative = probability(types, hits);
        expected += (cumulative - chance) * option.value;
        chance = cumulative;
    }
    return chance ? {total, seen, budget, hits, chance, expected, index: counts ? undefined : outcomes[0].index} : null;
}

// When even the gold resource would leave a turn without construction,
// compare the best build among the offered cards, not the average card.
export function growthDraw(ctx, role, limit, budget, choices) {
    const {me, room, player} = ctx;
    if (ctx.closest > 2 || me.left <= 1 || limit <= 0 || room.buildingBan) return null;
    const sample = drawCandidates(ctx, choices);
    if (!sample.seen || (choices && budgetPlan(ctx, budget, role, limit))) return null;
    const outcomes = [];
    for (const [index, card] of sample.pool.entries()) {
        const hand = [...player.hand, card];
        const build = budgetPlan({...ctx, player: {...player, hand}}, budget, role, limit);
        if (!build || build.score.citySize <= room.citySize - me.left || build.hand.includes(card)) continue;
        outcomes.push({index, value: build.priority, copies: sample.counts?.[card.type] ?? 1});
    }
    return bestDraw(sample, outcomes, budget);
}

// A replacement may leave the city at the same size. Compare the actual
// resulting district with the best plan already available on this budget.
export function frameworkDraw(ctx, role, limit, budget, choices, current, requested) {
    const {me, room, player, api} = ctx;
    if (limit < 0 || room.buildingBan || !api.countDistricts(me.city, "framework")) return null;
    const baseline = current === undefined ? budgetPlan(ctx, budget, role, limit) : current;
    if (baseline?.wins) return null;
    const sample = drawCandidates(ctx, choices, requested);
    if (!sample.seen) return null;
    const budgetedIncome = room.phase === 1 || room.incomeAction ? income(ctx, role) : 0;
    const outcomes = [];
    for (const [index, card] of sample.pool.entries()) {
        if (card.type === "framework" || card.type === "secret_vault") continue;
        const hand = [...player.hand, card];
        const next = {...ctx, player: {...player, hand}};
        const build = plan(next, budget, role, limit, 0, {budgetedIncome, frameworkIndex: player.hand.length});
        const gain = (build?.priority ?? 0) - (baseline?.priority ?? 0);
        if (gain > 0) outcomes.push({index, value: gain, copies: sample.counts?.[card.type] ?? 1});
    }
    return bestDraw(sample, outcomes, budget);
}

// Spend mixed income before using the build allowance. Price the best
// replacement from the actual number drawn, keeping a fallback on a miss.
export function frameworkIncome(ctx, best, afterIncome, exposure) {
    const {api, room, me} = ctx;
    const role = room.currentCharacter;
    const total = api.getCharacterIncome(me.city, role);
    const available = Math.min(total, room.districtDeckCount + room.districtDiscardCount);
    const acting = {...ctx, room: {...room, incomeAction: false}};
    const goldShare = amount => retainedGain(ctx, amount);
    const reserve = Math.max(best?.priority ?? 0, afterIncome?.priority ?? 0);
    let choice;
    for (let cards = 1; cards <= available; cards++) {
        const budget = me.gold + goldShare(total - cards);
        const fallback = plan(acting, budget);
        if ((best || afterIncome) && !fallback) continue;
        const seen = kept(ctx, cards);
        const upgrade = frameworkDraw(acting, role, room.buildDistricts, budget, undefined, fallback, seen);
        if (!upgrade) continue;
        const inventory = cardValue(ctx, "random", role, seen) * seen;
        const spent = goldShare(total) - goldShare(total - cards);
        const saved = exposure * upgrade.chance * frameworkOptionValue(ctx);
        const value = (fallback?.priority ?? 0) + inventory - spent + upgrade.expected + saved;
        if (value > (choice?.value ?? reserve))
            choice = {cards, upgrade, exposure, value, fallback: fallback?.builds ?? []};
    }
    return choice;
}

// Look for a winning out among the cards this seat has not accounted for.
// This is an opportunity, never a claim about the actual top of the deck.
export function finishingDraw(ctx, role, limit, budget, choices, sample = ctx.api.getResourceCardCount(ctx.me.city, ctx.setup.rules),
    winners = new Set(), keptCards) {
    const {me, room, player, api} = ctx;
    if (!oneBuildAway(ctx) || limit < 0 || room.buildingBan) return null;
    const draw = drawCandidates(ctx, choices, sample);
    const {total, seen} = draw;
    if (!seen) return null;
    // Unlike a selection of one from many, the Library receives the
    // entire draw before the Bandit takes a random subset
    const kept = Math.min(keptCards ?? 1, seen);
    const random = keptCards != null;
    if (random) ctx = withBanditGain(ctx, 0, seen - kept);
    const colors = new Set();
    let best, hits = 0, rainbow = 0;
    function evaluate(cards, index, weight) {
        const hand = player.hand.concat(cards);
        // For large or partially known draws we price one candidate at a
        // time. Count unmodelled payment cards once, on a single Den
        if (cards.length < kept) {
            const i = hand.findIndex(c => c.type === "den_of_thieves");
            if (i >= 0) hand[i] = {...hand[i], buildDiscount: (hand[i].buildDiscount || 0) + kept - cards.length};
        }
        const build = budgetPlan({...ctx, player: {...player, hand}, me: {...me, cards: hand.length}}, budget, role, limit);
        if (!build?.wins || build.score.citySize < room.citySize) return;
        const type = cards.find(c => !build.hand.includes(c))?.type ?? cards[0].type;
        winners.add(type);
        hits += weight;
        if (build.score.bonuses.some(b => b.id === "all_colors")) {
            colors.add(type);
            rainbow += weight;
        }
        if (build.score.total > (best?.score ?? -Infinity))
            best = {index, type, score: build.score.total};
    }
    // Evaluate small hands jointly. A pair with two winning cards is
    // still only one outcome, and a duplicate can pay for a held Den
    if (kept > 1) {
        let exact = true;
        if (choices && kept === seen) evaluate(choices, 0, 1);
        else if (choices) {
            // A Tower preview contains at most three physical cards
            for (let i = 0; i < seen; i++) evaluate(choices.toSpliced(i, 1), 0, 1 / seen);
        } else exact = eachDrawGroup(api, draw, kept, (cards, probability) => evaluate(cards, 0, probability));
        if (exact) return best ? {...best, total, seen, budget, chance: Math.min(1, hits),
            rainbowChance: Math.min(1, rainbow)} : null;
    }
    const hasFramework = api.countDistricts(me.city, "framework") > 0;
    const canPay = role === "5_3" || player.hand.some(c => c.type === "den_of_thieves");
    for (const [index, card] of draw.pool.entries()) {
        if (!canPay && !hasFramework && !["den_of_thieves", "necropolis"].includes(card.type) &&
            api.getBuildCost(me.city, card) > budget) continue;
        if (!canPay && card.type !== "mirror_hall" && !canAdd(ctx, card, role)) continue;
        evaluate([card], index, draw.counts?.[card.type] ?? 1);
    }
    const chance = (types, n) => choices && random ? hitChance(seen, n, kept)
        : draw.chance(types, n, random ? kept : seen);
    const probability = chance(winners, hits);
    return best && probability ? {...best, total, hits, seen, budget, chance: probability,
        rainbowChance: chance(colors, rainbow)} : null;
}

// Architect and Scholar see their ability cards before selecting a resource.
// If all miss at the funded price, a cheaper out may still appear in the next
// ordinary draw. Do not sample the ability again once the turn has started.
function roleSearch(ctx, role, limit, budget, coins, ordinary, abilitySeen, affordable) {
    if (ctx.room.phase !== 1) return null;
    if (role === "3_2") {
        const steal = wizardFinish(ctx);
        return steal && (!ordinary || steal.chance >= ordinary.chance) ? steal : null;
    }
    if (!abilitySeen || !oneBuildAway(ctx)) return null;
    const funded = new Set();
    const first = finishingDraw(ctx, role, limit, budget + coins, null, abilitySeen, funded);
    if (first?.chance === 1) return first;
    const width = ctx.api.getResourceCardCount(ctx.me.city, ctx.setup.rules);
    const seen = Math.min(abilitySeen, ctx.room.districtDeckCount + ctx.room.districtDiscardCount);
    // A known discard may become reachable only in the second search.
    const crosses = ctx.knownDiscard?.length && width <= ctx.room.districtDeckCount &&
        seen + width > ctx.room.districtDeckCount;
    const later = crosses ? finishingDraw(ctx, role, limit, budget, null, seen + width, affordable) : ordinary;
    if (!later) return first;
    const fallback = followUpChance(ctx, seen, funded, width, affordable, role === "7_3" ? seen - 1 : 0);
    if (!first) return fallback ? {...later, fallback, chance: fallback, rainbowChance: 0} : null;
    return {...first, fallback, chance: first.chance + (1 - first.chance) * fallback};
}

// Compare the additional draw unlocked by taking money. If both lines
// can activate the same Forge, its value already belongs to both plans.
export function fundedForge(ctx, {role = ctx.room.currentCharacter, limit = ctx.room.buildDistricts,
    budget = ctx.me.gold, coins, now, funded}) {
    const {room, player, me} = ctx;
    const available = city => city.some(card => card.type === "forgery" &&
        (room.phase === 1 || card.actionsUsed?.forgery !== room.turnId));
    const city = funded?.city ?? me.city;
    if (!available(city) || role === "1_2" || (room.witched === role && room.witchedstate === 2)) return;
    const gold = funded?.gold ?? budget + coins;
    if (available(now?.city ?? me.city) && (gold < 2 || (now?.gold ?? budget) >= 2)) return;
    const hand = funded?.hand ?? player.hand;
    if (gold < 2 && hand.length > 1) return;
    return forgeDraw(ctx, {city, hand, gold}, role, funded?.limit ?? limit);
}

// Reassess the real hand after the Navigator's ability. Cheap fillers and
// illegal duplicates alone are a reason to look for a better district
function navigatorHand(ctx, coins) {
    const {api, me} = ctx;
    const growth = card => api.getCityDistrictCount([...me.city, card]) > ctx.room.citySize - me.left;
    const promising = card => growth(card) && (card.cost >= 3 || api.getDistrictType(card) === 9);
    const options = usableCards(ctx, null).filter(growth);
    const prices = options.map(c => api.getBuildCost(me.city, c)).sort((a, b) => b - a);
    const target = prices.slice(0, Math.min(me.left, 2)).reduce((s, price) => s + price, 0);
    const potential = options.some(promising);
    const search = !potential && sampleOdds(drawSample(ctx, api.getResourceCardCount(me.city, ctx.setup.rules)), type => {
        const card = districtCard(api, type);
        return promising(card) && canAdd(ctx, card, null) && api.getBuildCost(me.city, card) <= me.gold + 2 * coins;
    }).chance > 0;
    return {usable: options.length, left: me.left, target, potential, search};
}

// A second character can spend coins left after a forced pass
// Apply only the later role's own permissions
export function laterBuild(ctx, balance) {
    const {room, me, player, api} = ctx;
    if (ctx.final || room.buildingBan || ctx.players !== 2 || !room.characterInGame.includes("1_2") ||
        ctx.setup.districts.unique.theater) return 0;
    const role = player.character.find(id => id > room.currentCharacter && id !== room.witched &&
        id !== room.assassined && buildLimit(id) > 0);
    if (!role) return 0;
    const cash = balance + api.getResourceGold(me.city, ctx.setup.rules) + income(ctx, role);
    let best = 0;
    for (const card of player.hand) {
        if (card.type === "mirror_hall" || api.getCharacterBuildRestriction(role, card, player.shamanForbiddenKind) ||
            !canAdd(ctx, card, role) || api.getBuildCost(me.city, card) > cash) continue;
        best = Math.max(best, card.cost);
    }
    return best * 0.6;
}

// Compare ordinary gold with a draw before its identity is known
export function resourcePlan(ctx, {role = ctx.room.currentCharacter, limit = ctx.room.buildDistricts,
    budget = ctx.me.gold + (ctx.room.incomeAction ? income(ctx, role) : 0), navigator = false, extraCards = 0} = {}) {
    const {me, api, final} = ctx;
    const gross = navigator ? characterRules(role).resourceChoice : api.getResourceGold(me.city, ctx.setup.rules);
    const coins = retainedGain(ctx, gross);
    const keepAll = navigator || api.countDistricts(me.city, "library") > 0;
    const keep = kept(ctx, navigator ? gross : keepAll ? api.getResourceCardCount(me.city, ctx.setup.rules) : 1);
    const width = api.getResourceCardCount(me.city, ctx.setup.rules);
    // The Tower shows three cards. Only a fully known resource draw can
    // be evaluated as an exact hand. drawSample handles partial previews.
    const drawSize = Math.min(width, ctx.room.districtDeckCount + ctx.room.districtDiscardCount);
    const resourcePeek = ctx.peek?.length >= drawSize && drawSize ? ctx.peek.slice(0, drawSize) : undefined;
    const abilitySeen = ctx.room.phase === 1 && (role === "7_1" || role === "7_3") ? (role === "7_3" ? 7 : 2) : 0;
    const finishOdds = oneBuildAway(ctx) && !navigator ? finishDrawOdds(api, ctx, {role, limit,
        keepAll: abilitySeen ? role === "7_1" : keepAll,
        budget: abilitySeen ? budget + coins : budget, seen: abilitySeen || width}) : undefined;
    const estimate = deckEstimate(ctx, {source: keepAll ? "random" : "resource", role, count: keep,
        seen: keepAll ? keep : width, budget, limit, finishOdds: abilitySeen ? undefined : finishOdds});
    const wantCards = !usableCards(ctx, role).length && !extraCards && (estimate.chance > 0 || !me.ready);
    const grossDraw = final && role === "7_2"
        ? keep * api.countDistricts(me.city, "map_room")
        : keep * estimate.base / (1 + extraCards * 0.3);
    const treasury = api.countDistricts(me.city, "imperial_treasury") * (1 - ctx.incomeWeight);
    const now = budgetPlan(ctx, budget, role, limit);
    const defer = navigator ? 0 : coins;
    const cash = withBanditGain(ctx, gross - coins);
    let funded = budgetPlan(cash, budget + coins, role, limit, defer);
    if (role === "6_4" && !now?.wins && !funded?.wins) {
        funded = moneylenderFinish(cash, role, budget + coins, limit) ?? funded;
    }
    const retained = (now?.hand.length ?? me.cards) + extraCards;
    const nextRoundRisk = now?.wins ? 0 : (1 + ctx.weights.safety) *
        (nextMagicianRisk(ctx, retained + keep) - nextMagicianRisk(ctx, retained));
    let draw = grossDraw - nextRoundRisk;
    if (resourcePeek && !navigator) {
        const choices = handOrder(ctx, resourcePeek).slice(-keep);
        const hand = ctx.player.hand.concat(choices.map(({index}) => resourcePeek[index]));
        const preview = budgetPlan({...ctx, player: {...ctx.player, hand}}, budget, role, limit);
        const improvement = Math.max(0, (preview?.priority ?? 0) - (now?.priority ?? 0));
        // The Shaman already kept one card. With a playable hand a
        // second card can delay funding either of our next two builds
        const reserve = ctx.shamanRow && ctx.players === 2 && !final && usableCards(ctx, role).length
            ? Math.max(0, 3 - me.gold) : 0;
        draw = improvement + choices.reduce((sum, item) => sum + item.value * 0.4, 0) - nextRoundRisk - reserve;
    }
    const gain = (funded?.priority ?? 0) - (now?.priority ?? 0);
    const upgrade = !navigator && keep && !funded?.wins && !now?.wins
        ? frameworkDraw(ctx, role, limit, budget, resourcePeek, now) : null;
    // On a successful exchange the resource coins are a reserve. They
    // were not needed to enable construction. Apply that distinction to
    // both the cash valuation and the economical profile's build incentive.
    const unfunded = now ? 0 : 1 - (upgrade?.chance ?? 0);
    const goldValue = treasury + (final ? 0 : budget >= 5 ? 0.4 : 0.4 + 0.6 * unfunded);
    // A deliberate pass can also bridge a shortfall. Count only coins the
    // King needs to pay for the planned upgrade on the next safe pick.
    const saving = !funded && crownInvestment(ctx, role, budget + coins);
    let reserve = treasury ? 0 : saving ? Math.max(0, saving.reserve - budget) * ctx.incomeWeight
        : reserveValue(ctx, now, funded, coins) * (1 - (upgrade?.chance ?? 0));
    // The Navigator cannot build now. After drawing four, money for the
    // next two builds can be worth more than another random card.
    let navigatorPlan;
    if (role === "7_2" && ctx.room.phase === 2 && !navigator && !final && !treasury &&
        ctx.room.witched !== role) {
        navigatorPlan = navigatorHand(ctx, coins);
        reserve = Math.min(coins, Math.max(0, navigatorPlan.target - budget));
    }
    // A resource draw would leave an extra card. Taking coins instead can
    // empty the hand even when both alternatives build the very same card.
    const city = funded?.city ?? me.city;
    const pending = ctx.room.incomeAction && incomeKind(ctx, role, city) === "cards"
        ? api.getColorIncome(city, Number(role[0])) : 0;
    const remaining = (funded?.hand.length ?? ctx.player.hand.length) + extraCards + pending;
    const parkCards = parkDraw(ctx, city, remaining, role);
    const resources = coins * goldValue + reserve * (1 - goldValue) + parkValue(ctx, funded, parkCards, role)
        + ctx.weights.economy * reserve * 0.75;
    // With cards already in hand a modest pending income can cover one cheap
    // build but leave us broke again. Keep a cash reserve for the next turn.
    const rebuildCash = !navigator && !me.gold && me.cards >= 2 && keep === 1 &&
        (!final ? budget < 4 : !budget && !api.countDistricts(me.city, "map_room"));
    let coinValue = (rebuildCash ? Math.max(coins, gain + resources) : gain + resources) +
        (funded && !final ? unfunded * (ctx.weights.economy + ctx.weights.resourceDrive * 0.5) : 0);
    const forge = !navigator && !parkCards && !extraCards && !now?.closing && !funded?.closing
        ? fundedForge(ctx, {role, limit, budget, coins, now, funded}) : undefined;
    // The building and the reserve are already priced. Spending the coins
    // on a draw is an alternative use, not another source of free gold.
    const forgeGain = forge ? Math.max(0, forge.net * (forge.deferred ? ctx.incomeWeight : 1) - coinValue) : 0;
    coinValue += forgeGain;
    const affordable = new Set();
    const ordinary = !navigator && keep && !funded?.wins && !now?.wins
        ? finishingDraw(ctx, role, limit, budget, resourcePeek, width, affordable, keepAll ? keep : undefined) : null;
    const automatic = funded?.wins || now?.wins ? null :
        roleSearch(ctx, role, limit, budget, coins, ordinary, abilitySeen, affordable);
    const finish = automatic || ordinary;
    const growth = !navigator && keep && !now && !funded && !finish && !extraCards && !parkCards && !rebuildCash
        ? growthDraw(ctx, role, limit, budget, resourcePeek) : null;
    if (!growth && !upgrade && !finish && !ctx.peek && !(final && role === "7_2"))
        draw += keep * (estimate.value - estimate.base) / (1 + extraCards * 0.3);
    if (growth) {
        // Price a saved construction turn at one gold. On a hit the card
        // becomes the district, so only misses keep the full hand value.
        draw = growth.expected + growth.chance + grossDraw * (1 - growth.chance / keep)
            - nextRoundRisk * (1 - growth.chance);
    }
    if (upgrade && !finish) {
        // On a hit the new card is spent, unless it replaces a play from hand.
        // Keep the better search estimate when both growth and exchange are possible.
        const spent = now ? 0 : upgrade.chance;
        draw = Math.max(draw, upgrade.expected + (grossDraw - nextRoundRisk) * (1 - spent / keep));
    }
    if (!final && !ctx.peek && !parkCards && !funded?.wins && !treasury)
        draw += ctx.weights.resourceDrive * (1.2 * keep - coins) * 0.5;
    const forecasts = ctx.forecast && {
        coins: turnForecast(ctx, role, funded, budget + coins, extraCards + parkCards),
        card: turnForecast(ctx, role, now, budget, extraCards + keep)
    };
    // Build priority already includes the change relative to passing.
    const cashEffect = (forecasts?.coins?.value ?? 0) - (funded?.transferDelta ?? 0);
    const drawEffect = (forecasts?.card?.value ?? 0) - (now?.transferDelta ?? 0);
    const risk = (build, amount, spent = 0) => build?.closing ? 0 :
        nextBlackmailRisk(ctx, (build ? build.gold + build.refund + build.extraIncome : amount) - spent);
    const spent = forge && !forge.deferred ? 2 : 0;
    const blackmailRisk = risk(funded, budget + coins, spent) - risk(now, budget);
    coinValue += cashEffect - blackmailRisk;
    // The reserve is checked before spending on construction. Only
    // credit a better return unlocked by taking coins instead of cards
    const reserveGain = role === "8_4" && (ctx.room.phase === 1 || ctx.player.action === "strategist-action")
        ? strategistValue(ctx, budget + coins) -
            strategistValue(ctx, budget) : 0;
    coinValue += reserveGain;
    if (ctx.room.phase === 2 && role === ctx.room.currentCharacter && !navigator && !now && !funded &&
        !finish && !forge && !upgrade && !ctx.peek && role !== "1_2" && !ctx.room.witchedstate &&
        !ctx.room.blackmailed?.includes(role) && !ctx.room.magistrated?.includes(role))
        coinValue += laterBuild(ctx, budget + coins) - laterBuild(ctx, budget);
    draw += drawEffect;
    // After a forced resource (blackmail or possession), four more cards
    // may leave a full hand with no construction affordable next turn
    if (navigator && ctx.room.tookResource && !final && keep && !api.countDistricts(me.city, "map_room")) {
        const future = usableCards(ctx, null);
        const shortfall = future.length && Math.min(...future.map(c => api.getBuildCost(me.city, c)))
            - budget - api.getResourceGold(me.city, ctx.setup.rules);
        if (shortfall > 0 && shortfall <= coins && future.length + keep > me.left)
            coinValue += Math.min(shortfall, future.length + keep - me.left);
    }
    const finance = navigatorPlan?.potential && reserve > 0 && !api.countDistricts(me.city, "map_room");
    const cards = !automatic && keep > 0 && (!!ordinary || navigatorPlan?.search || !finance &&
        ((!ctx.peek && !parkCards && !forge && !rebuildCash && !reserveGain && wantCards && !funded && !final && !treasury) ||
        (!funded?.wins && draw > coinValue)));
    return {resource: cards ? "card" : "coins", build: cards ? now : funded, draw, coinValue, nextRoundRisk, parkCards, keptCards: keep,
        forecast: forecasts?.[cards ? "card" : "coins"], forecasts, estimate, finish, finishOdds, growth, upgrade, blackmailRisk, forge, navigatorPlan,
        resourceValue: cards ? draw : resources + forgeGain + cashEffect - blackmailRisk};
}

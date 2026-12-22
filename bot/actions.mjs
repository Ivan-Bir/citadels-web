import {canAdd, deckEstimate, setupLoss, usableCards} from "./position.mjs";
import {diplomatOptions} from "./diplomat.mjs";
import {emperorChoice} from "./emperor.mjs";
import {blackmailCard, blackmailResponse, resourceBeforeBlackmail} from "./blackmail.mjs";
import {crownInvestment, handOrder, plan, projectedScore} from "./plans.mjs";
import {pendingRoles, restoration, targets, witchResource} from "./roles.mjs";
import {effectiveDraw, emptyHandFinish, finishingDraw, frameworkDraw, growthDraw, income, magicianExchange, parkDraw, parkValue, resourcePlan} from "./economy.mjs";
import {unseenDistricts} from "./draw.mjs";
import {weakCards} from "./opening.mjs";
import {buildLimit, characterRules} from "./characters.mjs";
import {wizardBuild, wizardFinish} from "./wizard.mjs";

function command(event, args, reason) {
    return {event, args, reason};
}

// A planned build consumes both its district and any payment cards. Only
// cycle cards that survive the whole plan, then replan after the real draw.
function marketBeforeBuild(ctx, build) {
    const {player, me, room, api} = ctx;
    if (!build || build.wins || !build.hand.length || !room.districtDeckCount && !room.districtDiscardCount) return;
    const source = me.city.findIndex(c => c.type === "flea_market" && c.actionsUsed?.flea_market !== room.turnId);
    if (source < 0) return;
    const choices = handOrder(ctx).filter(({index}) => {
        const c = player.hand[index];
        return build.hand.includes(c) && c.type !== "secret_vault" && !c.wizard;
    });
    const weak = weakCards(ctx, player.hand, me.city, room.currentCharacter);
    const spare = choices.find(({index}) => !canAdd(ctx, player.hand[index], room.currentCharacter, build.city))
        ?? choices.find(({index}) => weak.has(index))
        ?? choices.find(({index, value}) => {
            const card = player.hand[index];
            const price = api.getBuildCost(me.city, card);
            return value < 2.5 && (card.cost < 5 || price > me.gold + 2 || ctx.final);
        });
    if (spare) return {...command("flea-market-action", [spare.index, source],
        "Обменять лишнюю карту до строительства и проверить новый вариант"), builds: build.builds};
}

function chooseResource(ctx, navigator = false) {
    const {resource, draw, coinValue, nextRoundRisk, build, parkCards, estimate, finish, finishOdds, growth, upgrade, forecasts, blackmailRisk} = resourcePlan(ctx, {navigator});
    if (finish) return {...command("take-resources", ["card"], "Искать квартал для победного завершения города"), finish, finishOdds, estimate};
    if (resource === "coins" && build?.incomeFirst)
        return {...takeIncome(ctx, true), reason: "Получить доход и построить под ноль до взятия ресурса",
            builds: build.builds, taxes: build.taxes, draw, coinValue, nextRoundRisk};
    if (resource === "coins" && build?.buildBeforeGold)
        return marketBeforeBuild(ctx, build) ?? {...build.first, reason: "Построить под ноль до получения золота",
            builds: build.builds, taxes: build.taxes, draw, coinValue, nextRoundRisk};
    const improves = resource === "coins" ? ["gold_mine"] : ["library", "observatory"];
    if (!navigator && improves.includes(build?.builds[0])) {
        const now = plan(ctx);
        if (now?.builds[0] === build.builds[0])
            return marketBeforeBuild(ctx, now) ?? {...now.first, reason: "Построить квартал до получения усиленного ресурса",
                builds: now.builds, taxes: now.taxes};
    }
    return {...command(navigator ? "navigator-resources" : "take-resources", [resource],
        resource === "coins" && parkCards ? "Взять золото и оставить пустую руку для Парка"
            : resource === "card" && upgrade && !growth ? "Найти выгодную замену Строительным лесам"
            : resource === "card" && growth ? "Найти квартал на доступный бюджет, чтобы не пропустить стройку"
            : ctx.peek ? "Выбор ресурса после просмотра Башней" : resource === "card" ? "Поиск квартала"
            : nextRoundRisk > 0 && draw + nextRoundRisk > coinValue
            ? "Не оставлять Магу самую большую руку" : "Золото для плана строительства"),
        draw, coinValue, nextRoundRisk, parkCards, estimate, finishOdds, growth, upgrade, forecasts, blackmailRisk};
}

function takeIncome(ctx, goldOnly = false) {
    const {room, me, api} = ctx;
    if (characterRules(room.currentCharacter).income === "mixed") {
        if (goldOnly) return command("mixed-income", [0, room.turnId], "Взять весь доход золотом");
        const count = api.getColorIncome(me.city, Number(room.currentCharacter[0]));
        const need = Math.max(0, me.left - usableCards(ctx).length);
        const candidate = me.gold >= 4 ? Math.min(need, count) : count && !usableCards(ctx).length ? 1 : 0;
        const estimate = candidate && deckEstimate(ctx, {count: candidate, budget: me.gold + count - candidate});
        const cards = estimate && (estimate.chance || !me.ready) &&
            (estimate.value > 1 || !usableCards(ctx).length) ? candidate : 0;
        return command("mixed-income", [Math.min(cards, room.districtDeckCount + room.districtDiscardCount), room.turnId],
            "Смешанный доход");
    }
    return command("take-income", [room.turnId], "Доход уже построенных кварталов");
}

function diplomaticExchange(ctx, build) {
    const exchange = diplomatOptions(ctx, build);
    if (!exchange) return;
    if (exchange.buildFirst)
        return marketBeforeBuild(ctx, build) ?? {...exchange.buildFirst, exchange, builds: exchange.builds, extraIncome: build.extraIncome,
            score: build.score.total, taxes: build.taxes, reason: "Построить квартал до обмена Дипломата"};
    if (exchange.collectFirst)
        return {...takeIncome(ctx), exchange, reason: "Получить воинский доход до обмена Дипломата"};
    return {...command("exchange-districts", exchange.args, exchange.after > exchange.before
        ? "Увеличить воинский доход до его получения" : "Сравнить очки и бонусы обоих городов при обмене"), exchange};
}

function destructionDamage(ctx, rival, index) {
    const {api, setup, room, final, incomeWeight} = ctx;
    const city = rival.city;
    const card = city[index];
    const after = city.filter((_, i) => i !== index);
    const options = {handCount: rival.cards, gold: rival.gold, crowned: room.king === rival.slot &&
        (final || rival.canFinish || rival.slot === ctx.threatSlot),
        allColorsBonus: setup.rules.bonuses.allColors};
    const points = api.calculateDistrictScore(city, options) - api.calculateDistrictScore(after, options);
    const sizeAfter = api.getCityDistrictCount(after);
    const size = api.getCityDistrictCount(city) - sizeAfter;
    const lostSetup = setupLoss(ctx, rival, sizeAfter);
    const timing = !final && size > 0 && !rival.ready && rival.canFinish ? 4 : 0;
    let future = 0;
    if (card.type === "flea_market") future = rival.cards ? 2 : 1;
    if (card.type === "laboratory") future = rival.cards ? 2 : 0.5;
    if (card.type === "framework") future = rival.frameworkGain || (rival.cards ? 1 : 0);
    if (card.type === "park") future = rival.cards <= 1 ? 2 : 0.5;
    if (["library", "factory", "gold_mine", "forgery"].includes(card.type)) future = 1.5;
    return {damage: points + lostSetup + timing + future * incomeWeight, size, points, lostSetup};
}

// Spending our reserve on a distant opponent can cost our next build.
function destructionCost(ctx, payment, courtIncome) {
    if (!payment || ctx.final) return payment;
    const {me, api} = ctx;
    const nextBudget = me.gold - payment + courtIncome + 2 + api.countDistricts(me.city, "gold_mine");
    const target = Math.max(0, ...usableCards(ctx).map(card => api.getBuildCost(me.city, card)));
    if (ctx.delay && target > nextBudget && target <= nextBudget + payment) return Infinity;
    return payment + Math.min(payment, Math.max(0, target - nextBudget)) * ctx.incomeWeight;
}

function pendingDraws(ctx, draft) {
    const chances = new Map();
    if (ctx.room.buildingBan || !ctx.rivals.some(p => p.ready && !p.cards)) return chances;
    const unseen = ctx.unseen ?? unseenDistricts(ctx);
    for (const {p, role, share} of pendingRoles(ctx, draft)) {
        if (!p.ready || p.cards) continue;
        const chance = emptyHandFinish(ctx, p, role, unseen);
        chances.set(p.slot, (chances.get(p.slot) ?? 0) + share * chance);
    }
    return chances;
}

function attack(ctx, build, draft) {
    const {me, room, rivals, api, setup, player, delay} = ctx;
    if (player.action === "diplomat-action") {
        const exchange = diplomaticExchange(ctx, build);
        if (exchange) return exchange;
    }
    const arsenal = me.left ? me.city.findIndex(card => card.type === "arsenal") : -1;
    if (arsenal < 0 && !["warlord-action", "marshal-action", "strategist-action"].includes(player.action)) return;
    const withoutArsenal = arsenal < 0 ? null : projectedScore(ctx, me.city.filter((_, i) => i !== arsenal),
        player.hand, me.gold);
    const ownSetupLoss = withoutArsenal ? setupLoss(ctx, me, withoutArsenal.citySize) : 0;
    const arsenalLoss = withoutArsenal ? projectedScore(ctx, me.city, player.hand, me.gold).total -
        withoutArsenal.total + ownSetupLoss : 0;
    const preserveSetup = withoutArsenal && !ctx.final && me.ready && withoutArsenal.citySize < room.citySize - 1 &&
        rivals.every(p => p.points <= me.points);
    const doubleGrowth = build && build.score.citySize > api.getCityDistrictCount(me.city) + 1;
    const draws = arsenal < 0 ? null : pendingDraws(ctx, draft);
    // The Court adds to the next round's reserve, never to cash available now.
    const courtIncome = !build && ctx.startCitySize != null && api.getCityDistrictCount(me.city) <= ctx.startCitySize
        ? api.countDistricts(me.city, "artisans_court") : 0;
    let bestArsenal;
    const options = [];
    for (const p of rivals) {
        if (!p.left) continue;
        const priority = (p.slot === ctx.threatSlot && (ctx.final || p.left <= 2 || p.cards > 0)) ||
            (p.ready && rivals.every(other => other.points <= p.points));
        const threat = p.canFinish || priority && (delay || me.ready);
        p.city.forEach((card, index) => {
            const cost = card.cost + Number(card.decoration || 0);
            const wall = api.getGreatWallCount(p.city);
            const compensation = card.type === "old_chest" ? 3 * Math.max(ctx.incomeWeight,
                api.countDistricts(p.city, "imperial_treasury")) : 0;
            const {damage, size, points, lostSetup} = destructionDamage(ctx, p, index);
            if (damage <= 0) return;
            const impact = damage + (priority ? 4 : 0) + (p.slot === ctx.threatSlot ? ctx.weights.leaderPressure : 0);
            const args = [p.slot, index];
            if (arsenal !== -1) {
                // An empty-handed rival can draw and use role income on their turn.
                // Removing a card may leave city size unchanged (e.g. Monument).
                const drawChance = draws.get(p.slot) ?? 0;
                const bonus = setup.rules.bonuses[ctx.final ? "otherCities" : "firstCity"];
                const expectedBonus = size > 0 ? drawChance * bonus : 0;
                // A long shot still counts in the score. Reserve first priority
                // for a held build or at least one expected completion point.
                const stopsFinish = size > 0 && (p.canFinish || expectedBonus >= 1);
                const score = impact - compensation - arsenalLoss + expectedBonus;
                if ((!(preserveSetup || doubleGrowth) || stopsFinish) && (threat || expectedBonus > 0) && score > 0 && (!bestArsenal ||
                    (stopsFinish !== bestArsenal.stopsFinish ? stopsFinish : score > bestArsenal.score)))
                    bestArsenal = {score, stopsFinish, drawChance, points, lostSetup, ownSetupLoss,
                        event: "arsenal-destroy", args: [...args, arsenal]};
            }
            if (api.getRankEightProtection(room, p.slot) || api.getKeepProtection(p.city, index)) return;
            const payment = cost - 1 + wall;
            if (player.action === "warlord-action" && payment <= me.gold) {
                const upgrade = card.type === "framework" && priority && !ctx.final ? p.frameworkGain : 0;
                const urgent = p.canFinish || (ctx.final && priority);
                // Spending the same coin on destruction instead of tax can
                // preserve the entire build. Replan after each real command.
                const after = payment === 1 && build?.taxes ? plan(ctx, me.gold - payment) : null;
                const savesTax = after && after.taxes < build.taxes && after.priority >= build.priority &&
                    after.score.total >= build.score.total && after.score.citySize >= build.score.citySize;
                // Poor House pays only at turn end. It cannot fund destruction
                // or another action, and later income would cancel the payout.
                const poorHouse = payment && payment === me.gold && !build && !room.incomeAction
                    ? Math.min(payment, api.countDistricts(me.city, "poor_house")) : 0;
                const outlay = payment - poorHouse;
                const cost = savesTax ? 0 : urgent ? outlay : destructionCost(ctx, outlay, courtIncome);
                const net = damage - compensation;
                // When the reserve penalty exactly offsets the damage, breaking
                // the leader's pace is worth the tie if we still have gold.
                const slowsLeader = priority && delay && size > 0 && outlay > 0 && me.gold > outlay && net === cost;
                if (urgent || slowsLeader || (net > cost && (!outlay || priority || savesTax)))
                    options.push({score: impact - compensation - cost, points, lostSetup, courtIncome,
                        event: "destroy", args, damage: net, payment, poorHouse, urgent, upgrade, savesTax, slowsLeader});
            }
            if (player.action === "marshal-action" && cost <= 3 && cost + wall <= me.gold &&
                api.canAddDistrict(me.city, card.type, setup.rules))
                options.push({score: impact + cost, event: "seize-district", args});
            if (player.action === "strategist-action" && threat &&
                !api.getStrategistTarget(p.city, index, me.gold, room.citySize).reason)
                options.push({score: impact - cost, event: "strategist-return", args: [...args, room.stateRevision]});
        });
    }
    if (bestArsenal) options.push(bestArsenal);
    const best = options.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent) ||
        (b.upgrade ?? 0) - (a.upgrade ?? 0) ||
        Number(!!b.savesTax) - Number(!!a.savesTax) ||
        b.score - a.score || (a.payment ?? 0) - (b.payment ?? 0))[0];
    if (best?.score > 0) return {...best, reason: best.savesTax ? "Потратить монету на разрушение до стройки под ноль"
        : best.poorHouse ? "Потратить остаток на разрушение и получить выплату Богадельни в конце хода"
        : best.slowsLeader ? "Сократить город лидера и сохранить часть золота"
        : best.stopsFinish ? "Снизить размер города до хода возможного финишёра"
        : best.upgrade ? "Не дать лидеру заменить Леса на известный квартал" : "Замедлить соперника или усилить город"};
}

function convertCard(ctx, existing) {
    const {room, player, me, api} = ctx;
    if (!player.hand.length) return;
    const unused = type => me.city.findIndex(c => c.type === type && c.actionsUsed?.[type] !== room.turnId);
    const lab = unused("laboratory"), museum = unused("museum"), market = unused("flea_market");
    if (Math.max(lab, museum, market) < 0) return;
    const choices = handOrder(ctx).filter(({index}) => player.hand[index].type !== "secret_vault");
    if (!choices.length) return;
    const maps = api.countDistricts(me.city, "map_room");
    const treasury = api.countDistricts(me.city, "imperial_treasury");
    const park = api.countDistricts(me.city, "park") > 0;
    const {index, value} = choices[0];
    const card = player.hand[index];
    const spare = !canAdd(ctx, card) || player.hand.filter(c => c.type === card.type).length > 1
        || player.hand.length > me.left;

    // Try each sacrifice, not just the cheapest card: the cheap one may be
    // the only affordable build after gaining the two coins.
    if (lab >= 0) {
        const gold = me.gold + (room.banditShareSlot === me.slot ? 1 : 2);
        let best;
        for (const choice of choices) {
            const hand = player.hand.filter((_, i) => i !== choice.index);
            const next = {...ctx, player: {...player, hand}, me: {...me, gold, cards: hand.length}};
            const build = hand.length ? plan(next) : null;
            const refill = parkDraw(ctx, build?.city ?? me.city, (build?.hand ?? hand).length);
            const points = (gold - me.gold) * treasury - maps;
            if (!build && !refill && points <= 0) continue;
            const score = (build?.priority ?? 0) + points + parkValue(ctx, build, refill) - (ctx.final ? 0 : choice.value * 0.25);
            if (score > (best?.score ?? 0)) best = {score, index: choice.index, refill};
        }
        const keep = existing && parkDraw(ctx, existing.city, existing.hand.length);
        if (best && (!existing || best.score > existing.priority + parkValue(ctx, existing, keep) + 0.5))
            return command("laboratory-action", [best.index, lab], best.refill
            ? "Освободить руку для добора Парка" : "Получить золото на постройку или в Казну");
        if (!existing && spare && !ctx.final && !maps && me.gold < 5)
            return command("laboratory-action", [index, lab], "Обменять лишнюю карту на золото");
    }
    if (existing) return;
    if (museum >= 0 && !maps && (spare || ctx.final || (park && player.hand.length === 1)))
        return command("museum-action", [index, museum], "Добавить экспонат");
    if (market >= 0 && room.districtDeckCount + room.districtDiscardCount > 0) {
        const canSearch = room.buildDistricts > 0 && !room.buildingBan && me.gold > 0;
        if ((spare || value < 2.5 || (canSearch && value < 3.5)) && (!ctx.final || canSearch))
            return command("flea-market-action", [index, market], "Обменять малополезную карту на Барахолке");
    }
}

// Only the Wizard sees this offer. Try each actual card as an extra build
// in the normal planner. The server grants the real flag on transfer.
function wizardCard(ctx) {
    const {player} = ctx;
    let best;
    for (const {index} of handOrder(ctx, player.choose).reverse()) {
        const build = wizardBuild(ctx, player.choose[index]);
        if (!build) continue;
        if (!best || (build.wins !== best.wins ? build.wins : build.priority > best.priority))
            best = {index, wins: build.wins, priority: build.priority};
    }
    if (best) return command("wizard-choose-card", [best.index], "Взять карту для дополнительной постройки");
}

export function chooseCard(ctx) {
    const {player, room} = ctx;
    if (player.action === "spy-cards") return command("spy-cards-end", [], "Завершить просмотр");
    if (player.action === "district-peek") return command("district-peek-close", [], "Завершить просмотр");
    if (player.action === "wizard-card-action") {
        const move = wizardCard(ctx);
        if (move) return move;
    }
    if (player.chooseSource === "districtDeck") {
        if (room.blackmailed?.includes(room.currentCharacter)) return blackmailCard(ctx);
        const scholar = player.action === "scholar-response";
        const budget = ctx.me.gold + (room.incomeAction ? income(ctx, room.currentCharacter) : 0)
            + (scholar && !room.tookResource ? 2 + ctx.api.countDistricts(ctx.me.city, "gold_mine") : 0);
        const finish = finishingDraw(ctx, room.currentCharacter, room.buildDistricts, budget, player.choose);
        if (finish) return command(scholar ? "scholar-response" : "take-card", [finish.index],
            "Завершить город с учётом доступного дохода");
        const growth = !scholar && growthDraw(ctx, room.currentCharacter, room.buildDistricts, budget, player.choose);
        const upgrade = frameworkDraw(ctx, room.currentCharacter, room.buildDistricts, budget, player.choose);
        if (upgrade && (!growth || upgrade.expected > growth.expected))
            return command(scholar ? "scholar-response" : "take-card", [upgrade.index], "Выбрать замену Строительным лесам");
        if (growth) return command("take-card", [growth.index], "Выбрать квартал для строительства в этот ход");
    }
    const choices = handOrder(ctx, player.choose);
    const best = choices.at(-1).index;
    if (["shaman-card", "shaman-return", "shaman-keep"].includes(player.action))
        return command(player.action, [player.action === "shaman-return" ? choices[0].index : best, room.turnId], "Обмен Шамана");
    const event = {"scholar-response": "scholar-response", "wizard-card-action": "wizard-choose-card"}[player.action];
    return command(event || "take-card", [best], "Ценность карты для своего города");
}

function ability(ctx, draft) {
    const {room, player, me, rivals} = ctx;
    switch (player.action) {
        case "puppeteer-action": {
            const eligible = rivals.filter(p => room.playerCharacter[p.slot].length === 1);
            if (eligible.length >= 2) return command("puppeteer-swap",
                [room.turnId, [eligible[0].slot, eligible.at(-1).slot]], "Поменять роли лидера и отстающего");
            break;
        }
        case "puppeteer-predict": {
            const mark = room.puppeteerMarks.find(m => !m.predicted);
            const source = room.puppeteerMarks.find(m => m !== mark);
            const other = rivals.find(p => p.slot === source.slot);
            const guess = targets({...ctx, rivals: [other]}, draft, false)
                .find(t => !player.puppeteerGuesses.some(g => g.guess === t.role));
            if (guess) return command("puppeteer-guess", [room.turnId, mark.slot, guess.role], "Прогноз роли до обмена");
            break;
        }
        case "bandit-action": {
            const first = player.banditDraft || room.banditMarks.tribute;
            const target = targets(ctx, draft, true).find(t => t.role !== first && ctx.api.canBanditMark(room, t.role));
            if (target) return command("bandit-mark", [room.turnId, "select", target.role], "Отметить вероятную цель Разбойницы");
            if (player.banditDraft) return command("bandit-mark", [room.turnId, "apply", first], "Оставить одну метку");
            break;
        }
        case "assassin-action": case "thief-action": case "witch-action":
        case "magistrate-action": case "blackmailer-action": {
            const [event, count] = {
                "assassin-action": ["kill-character", 1], "thief-action": ["rob-character", 1],
                "witch-action": ["bewitch-character", 1], "magistrate-action": ["magistrate-character", 3],
                "blackmailer-action": ["threat-character", 2]
            }[player.action];
            const weights = targets(ctx, draft, room.currentCharacter[0] === "2");
            if (weights.length >= count) return {...command(event, weights.slice(0, count).map(x => x.role),
                "Оценка целей по выбору ролей и городам"), weights};
            break;
        }
        case "magician-action": {
            const exchange = hand => {
                const trade = magicianExchange(ctx, hand);
                if (trade && (!hand.length || trade.gain >= 2 || trade.value > 2)) return trade;
            };
            const build = plan(ctx);
            if (!room.tookResource && player.hand.length) {
                const coins = 2 + ctx.api.countDistricts(me.city, "gold_mine");
                const funded = plan(ctx, me.gold + coins, room.currentCharacter, room.buildDistricts, coins);
                if (funded && !funded.buildBeforeGold && funded.priority > (build?.priority ?? 0) && exchange(funded.hand))
                    return command("take-resources", ["coins"], "Оплатить постройку перед обменом Мага");
            }
            if (build && exchange(build.hand))
                return marketBeforeBuild(ctx, build) ?? {...build.first, reason: "Построить до обмена и передать меньше карт", builds: build.builds,
                    taxes: build.taxes};
            const trade = exchange(player.hand);
            if (trade)
                return command("exchange-hand", [trade.target], "Пополнить руку и сократить выбор соперника");
            // Spend useful cards before cycling. Keep a cheap missing color
            // for a reachable rainbow and never throw away the Secret Vault.
            if (!build && room.tookResource && room.districtDeckCount + room.districtDiscardCount > 0) {
                const weak = weakCards(ctx, player.hand, me.city, room.currentCharacter);
                const discard = [...weak].filter(i => {
                    const card = player.hand[i];
                    const color = ctx.api.getDistrictType(card);
                    if (!canAdd(ctx, card) || player.hand.findIndex(c => c.type === card.type) < i) return true;
                    if (ctx.final || me.ready || (me.canCompleteRainbow && me.missing.length <= 2 &&
                        me.missing.includes(color))) return false;
                    return !me.dominant.includes(color) || ctx.competitive.includes(color);
                });
                if (discard.length) return command("exchange-hand", [me.slot, discard], "Заменить повторки и слабые карты Мага");
            }
            break;
        }
        case "spy-action": {
            const target = rivals.filter(p => p.cards).sort((a, b) => b.cards - a.cards)[0];
            if (target) return command("spy-choose-player", [target.slot, 6], "Проверить большую руку на торговые карты");
            break;
        }
        case "shaman-target": {
            const target = rivals.find(p => p.cards);
            if (target) return command("shaman-target", [target.slot, room.turnId], "Обмен Шамана");
            break;
        }
        case "wizard-player-action": {
            const finish = wizardFinish(ctx);
            if (finish) return {...command("wizard-choose-player", [finish.slot],
                "Искать победную постройку в руке соперника"), finish};
            const target = rivals.find(p => p.cards);
            if (target) return command("wizard-choose-player", [target.slot], "Взять карту соперника");
            break;
        }
        case "seer-action":
            if (rivals.some(p => p.cards)) return command("seer-action", [], "Улучшить руку");
            break;
        case "scholar-action": return command("scholar-action", [], "Выбор Учёного из семи карт");
        case "collector-search": return command("collector-search", [me.missing.length ? "city" : "special", room.turnId],
            "Поиск недостающих цветов");
        case "navigator-action": return chooseResource(ctx, true);
        case "abbat-action": {
            const richest = rivals.reduce((a, b) => a.gold >= b.gold ? a : b);
            if (richest.gold > me.gold) return command("abbat-steal", [richest.slot], "Золото у богатейшего соперника");
            break;
        }
        case "restorer-action": {
            const best = restoration(ctx);
            if (best) return command("restore-district", best.args, "Увеличить счёт бесплатной заменой");
            break;
        }
    }
}

function useWorkshop(ctx, best) {
    const {api, me, player, room} = ctx;
    if (ctx.final || me.gold < 3 || me.left < 4 || player.hand.length < 4 ||
        api.countDistricts(me.city, "imperial_treasury")) return;
    const source = me.city.findIndex(c => c.type === "architects_workshop" &&
        c.actionsUsed?.architects_workshop !== room.turnId);
    if (source < 0 || usableCards(ctx).filter(c => api.getBuildCost(me.city, c) > 0).length <= 3) return;
    const hand = player.hand.map(c => ({...c, buildDiscount: (c.buildDiscount || 0) + 1}));
    const reduced = plan({...ctx, player: {...player, hand}}, me.gold - 3);
    if (best && (!reduced || reduced.priority < best.priority)) return;
    return command("architects-workshop-action", [source], "Снизить плату за четыре или больше доступных построек");
}

export function play(ctx, draft) {
    const {player, room, rivals, me} = ctx;
    switch (player.action) {
        case "magistrate-open":
            return command("magistrate-open", [player.trueMagistrated === room.currentCharacter ? "yes" : "no"],
                "Проверить подлинность ордера");
        case "blackmailed-response": return blackmailResponse(ctx);
        case "blackmailed-open":
            return command(player.action, [player.trueBlackmailed === room.currentCharacter ? "yes" : "no"],
                "Вскрыть только настоящую угрозу");
        case "emperor-action": case "emperor-nores-action": {
            const crown = emperorChoice(ctx, {collect: player.action === "emperor-action"});
            // The server requires a resource argument even for a free transfer.
            return {...command("emperor-crown", [crown.slot, crown.payment ?? "coin"],
                crown.nextPick ? "Передать корону с учётом платы и очереди выбора" : "Передать корону перед подсчётом очков"),
                crown};
        }
        case "seer-return": return command("seer-return", [handOrder(ctx)[0].index], "Вернуть наименее полезную карту");
    }
    if (player.action === "witch-action" && !room.tookResource) {
        const choice = witchResource(ctx, draft);
        return {...command("take-resources", [choice.resource], "Взять ресурс с учётом зачарованной роли"), ...choice};
    }
    if (!room.tookResource && room.blackmailed?.includes(room.currentCharacter))
        return resourceBeforeBlackmail(ctx);
    if (room.buildDistricts === -1 && !room.tookResource && player.action !== "navigator-action")
        return chooseResource(ctx);
    const special = ability(ctx, draft);
    if (special) return special;
    if (!room.tookResource) {
        const tower = me.city.findIndex(c => c.type === "divination_tower" &&
            c.actionsUsed?.divination_tower !== room.turnId);
        if (tower >= 0 && !ctx.peek && room.districtDeckCount > 0 && room.currentCharacter !== "1_2" &&
            !(room.witched === room.currentCharacter && room.witchedstate === 2) &&
            !room.blackmailed?.includes(room.currentCharacter))
            return command("divination-tower-action", [tower], "Посмотреть карты перед выбором ресурса");
        return chooseResource(ctx);
    }
    if (room.currentCharacter !== "1_2") {
        const best = plan(ctx);
        const availableIncome = room.incomeAction ? income(ctx, room.currentCharacter) : 0;
        // Once there is no current build to collect after, compare all targets
        // with the real proceeds before committing the Warlord's only attack.
        if (!best && player.action === "warlord-action" && availableIncome) return takeIncome(ctx);
        const afterIncome = availableIncome ? plan({...ctx, room: {...room, incomeAction: false}},
            me.gold + availableIncome) : null;
        if (me.ready && !best?.wins && afterIncome?.wins) return takeIncome(ctx);
        const disruption = attack(ctx, best, draft);
        if (disruption?.exchange && !best?.wins) return disruption;
        if (disruption?.savesTax) return disruption;
        if (disruption?.upgrade && !best?.wins && disruption.upgrade > (best?.priority ?? 0)) return disruption;
        if (disruption && !disruption.poorHouse && !best?.wins && (ctx.delay || rivals.some(p => p.canFinish)) &&
            (!best || disruption.event !== "destroy" || disruption.urgent)) return disruption;
        if (!best?.wins) {
            const workshop = useWorkshop(ctx, best);
            if (workshop) return workshop;
            if (best && ctx.api.countDistricts(me.city, "laboratory")) {
                const conversion = convertCard(ctx, best);
                if (conversion) return conversion;
            }
        }
        if (best) {
            if (availableIncome) {
                if (!best.wins && !afterIncome && crownInvestment(ctx, room.currentCharacter, me.gold + availableIncome))
                    return takeIncome(ctx);
                if (afterIncome && afterIncome.priority > best.priority + 1) return takeIncome(ctx);
            }
            return marketBeforeBuild(ctx, best) ?? {...best.first, reason: best.extraIncome > 0 ? "Построить до получения цветного дохода" : "План строительства",
                builds: best.builds, score: best.score.total, taxes: best.taxes, extraIncome: best.extraIncome,
                forecast: best.forecast};
        }
        if (room.incomeAction) return takeIncome(ctx);
        const conversion = convertCard(ctx);
        if (conversion) return conversion;
        const draws = effectiveDraw(ctx);
        const forge = draws.find(option => option.source === "forgery");
        if (forge && !draws.some(option => option.source === "park") &&
            forge.count * deckEstimate(ctx, {count: forge.count, budget: me.gold - 2}).value > 2 &&
            (!ctx.final || ctx.api.countDistricts(me.city, "map_room") || room.buildDistricts > 0) &&
            !ctx.api.countDistricts(me.city, "imperial_treasury"))
            return command("forgery-action", [forge.index], "Кузница даёт эффективный добор за два золотых");
        if (player.action === "artist-action" && player.artistAction && me.gold && me.city.length &&
            (ctx.final || me.gold > 3) && !ctx.api.countDistricts(me.city, "imperial_treasury"))
            return command("beautify", [me.slot, 0], "Потратить свободное золото на украшение");
        if (disruption) return disruption;
        const chamber = me.city.findIndex(c => c.type === "judicial_chamber" && !c.judicialUsed);
        if (chamber >= 0 && !ctx.final && !room.nextRoundBuildingBan && !me.ready &&
            rivals.some(p => p.ready || ctx.delay && p.left <= 2))
            return command("judicial-chamber-action", [chamber], "Задержать завершение города соперника на раунд");
    }
    return command("end-turn", [], ctx.delay ? "Сохранить ресурсы и отложить завершение" : "Доступные действия исчерпаны");
}

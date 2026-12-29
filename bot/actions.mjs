import {catalog, preferences, shamanSelection} from "./private-choice.mjs";
import {withBanditGain, changedStanding, margin, lastReply, decorations} from "./standings.mjs";
import {canAdd, deckEstimate, setupLoss, usableCards} from "./position.mjs";
import {diplomatOptions, frameworkExposure, publicTrade} from "./diplomat.mjs";
import {marshalFinish} from "./marshal.mjs";
import {strategistAction, strategistCoins} from "./strategist.mjs";
import {siege} from "./warlord.mjs";
import {availableCatacombs, production, theaterValue} from "./production.mjs";
import {emperorChoice} from "./emperor.mjs";
import {blackmailCard, blackmailResponse, resourceBeforeBlackmail} from "./blackmail.mjs";
import {crownInvestment, handOrder, keepValue, plan, projectedScore} from "./plans.mjs";
import {canBuildForAlms, pendingRoles, restoration, targets, witchResource} from "./roles.mjs";
import {effectiveDraw, emptyHandFinish, finishingDraw, frameworkDraw, frameworkIncome, fundedForge, growthDraw, income, magicianExchange, parkDraw, parkValue, resourcePlan} from "./economy.mjs";
import {drawOdds, unseenDistricts} from "./draw.mjs";
import {drawChoice, drawResource, magicianPlan, marketUpgrade} from "./draw-plan.mjs";
import {weakCards} from "./opening.mjs";
import {banditRecipient, buildLimit, grossIncome, retained, incomeKind, possibleRoles, rivalCanAct} from "./characters.mjs";
import {rivalCard, wizardCard, wizardFinish, wizardTargets} from "./wizard.mjs";
import {spyTarget} from "./spy.mjs";
import {philharmonicIncome} from "./philharmonic.mjs";

function command(event, args, reason) {
    return {event, args, reason};
}

// A planned build consumes both its district and any payment cards. Only
// cycle cards that survive the whole plan, then replan after the real draw.
function marketBeforeBuild(ctx, build) {
    const {player, me, room, api} = ctx;
    if (!build || build.followUp || build.wins || !build.hand.length || !room.districtDeckCount && !room.districtDiscardCount) return;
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
            return value < 2.5 && (card.cost < 5 || price > me.gold + api.getResourceGold(me.city, ctx.setup.rules) || ctx.final);
        });
    if (spare) return {...command("flea-market-action", [spare.index, source],
        "Обменять лишнюю карту до строительства и проверить новый вариант"), builds: build.builds};
}

// With the Vizier in a duel the crown passes to the opposite seat
// at the start of the next round. Keep the card that a first pick
// could actually finish with, using today's public scores
function savedDistrict(ctx, balance) {
    const {api, me, room, setup} = ctx;
    if (ctx.players !== 2 || !me.ready || ctx.final || room.king === ctx.slot ||
        room.nextRoundBuildingBan || room.buildingBan || !room.characterInGame.includes("1_3") ||
        !room.characterInGame.includes("4_4") || setup.districts.unique.theater ||
        setup.rules.predictableDiscard && room.characterInGame[room.roundNumber % room.characterInGame.length] === "1_3") return;
    const gold = balance + api.getResourceGold(me.city, ctx.setup.rules);
    const build = plan(ctx, gold, "1_3", 1, 0, {incomeTaken: true});
    if (build?.wins && build.closing && build.builds.length === 1 && build.first.event === "build")
        return build.spentCard;
}

// Exchange a spare card while gold is still an option. Compare this
// one-card draw against the entire unfunded ordinary selection
function marketForFinish(ctx, finish) {
    const {room, me, player, api} = ctx;
    if (ctx.players !== 2 || !me.ready || ctx.peek || !room.districtDeckCount || player.hand.length < 2 ||
        room.currentCharacter === "1_2" || room.banditShareSlot === ctx.slot || room.buildDistricts < 1) return;
    const source = me.city.findIndex(c => c.type === "flea_market" && c.actionsUsed?.flea_market !== room.turnId);
    if (source < 0) return;
    const budget = finish.budget + api.getResourceGold(me.city, ctx.setup.rules);
    const saved = savedDistrict(ctx, budget);
    const spare = handOrder(ctx).find(({index}) => {
        const card = player.hand[index];
        return card !== saved && !card.wizard && card.type !== "secret_vault";
    });
    if (!spare) return;
    const hand = player.hand.toSpliced(spare.index, 1);
    const draw = finishingDraw({...ctx, player: {...player, hand}, me: {...me, cards: hand.length}},
        room.currentCharacter, room.buildDistricts, budget, null, 1);
    if (draw?.chance > finish.chance) return command("flea-market-action", [spare.index, source],
        "Проверить Барахолку до выбора ресурса и оставить золото на завершение города");
}

function chooseResource(ctx, navigator = false) {
    if (ctx.room.witched === "3_2" && ctx.room.witchedstate === 2 && ctx.room.currentCharacter === "3_2" &&
        !ctx.player.hand.length && !ctx.api.countDistricts(ctx.me.city, "library"))
        return command("take-resources", ["coins"], "Оставить Ведьму без цели для кражи Волшебником");
    const {resource, draw, coinValue, nextRoundRisk, build, parkCards, estimate, finish, finishOdds,
        growth, upgrade, forecasts, blackmailRisk, forge, navigatorPlan} = resourcePlan(ctx, {navigator});
    if (ctx.fiveSeat && !navigator && resource==='coins' && !finish && !ctx.peek && ctx.me.gold>=5 && ctx.room.buildDistricts>0 &&
        !ctx.me.treasury && !ctx.room.buildingBan && !build?.wins && ctx.room.districtDeckCount>0 &&
        (!build||build.builds.length===1 && ctx.api.districts[build.builds[0]].cost<=3) && ctx.player.hand.length<4)
        return command("take-resources",["card"],"Искать дорогую постройку на уже накопленное золото")
    if (finish && !navigator) {
        const market = marketForFinish(ctx, finish);
        if (market) return market;
        if (finish.chance < 0.1 && !ctx.peek && ctx.room.banditShareSlot !== ctx.slot &&
            savedDistrict(ctx, finish.budget + ctx.api.getResourceGold(ctx.me.city, ctx.setup.rules)) &&
            !savedDistrict(ctx, finish.budget))
            return command("take-resources", ["coins"], "Сохранить золото на завершение города после перехода короны");
    }
    if (finish) return {...command("take-resources", ["card"], "Искать квартал для победного завершения города"), finish, finishOdds, estimate};
    if (resource === "coins" && ctx.players === 2 && ctx.room.currentCharacter === "6_2" &&
        ctx.me.gold >= 6 && !ctx.me.treasury && !ctx.final && !build?.closing &&
        ctx.api.getResourceCardCount(ctx.me.city, ctx.setup.rules) > 2 && !ctx.peek && !ctx.room.buildingBan &&
        ctx.room.districtDeckCount + ctx.room.districtDiscardCount > 0 && build?.builds.length === 1 &&
        build.refund <= ctx.me.gold && !parkCards && !forge)
        return command("take-resources", ["card"], "Использовать усиленный добор при полной оплате стройки Алхимика");
    if (resource === "coins" && build?.incomeFirst)
        return {...takeIncome(ctx, true), reason: "Получить доход и построить под ноль до взятия ресурса",
            builds: build.builds, taxes: build.taxes, draw, coinValue, nextRoundRisk};
    if (resource === "coins" && build?.buildBeforeGold)
        return marketBeforeBuild(ctx, build) ?? {...build.first, reason: "Построить под ноль до получения золота",
            builds: build.builds, taxes: build.taxes, draw, coinValue, nextRoundRisk};
    if (resource === "coins" && ctx.player.action === "abbat-action" && canBuildForAlms(ctx, build))
        return marketBeforeBuild(ctx, build) ?? {...build.first, reason: "Построить до получения ресурса и собрать милостыню",
            builds: build.builds, taxes: build.taxes};
    const improves = resource === "coins" ? ["gold_mine"] : ["library", "observatory"];
    if (!navigator && improves.includes(build?.builds[0])) {
        const now = plan(ctx);
        if (now?.builds[0] === build.builds[0])
            return marketBeforeBuild(ctx, now) ?? {...now.first, reason: "Построить квартал до получения усиленного ресурса",
                builds: now.builds, taxes: now.taxes};
    }
    return {...command(navigator ? "navigator-resources" : "take-resources", [resource],
        resource === "card" && navigatorPlan?.search ? "Поискать более сильный квартал после способности Навигатора"
            : resource === "coins" && navigatorPlan?.potential ? "Оставить золото для строительства по картам на руке"
            : resource === "coins" && parkCards ? "Взять золото и оставить пустую руку для Парка"
            : resource === "coins" && forge ? (forge.deferred ? "Построить Кузницу для добора на следующем ходу"
                : "Оставить две монеты на добор Кузницы")
            : resource === "card" && upgrade && !growth ? "Найти выгодную замену Строительным лесам"
            : resource === "card" && growth ? "Найти квартал на доступный бюджет, чтобы не пропустить стройку"
            : ctx.shamanRow ? "Выбор ресурса с учётом возвращённых Шаманом карт"
            : ctx.peek ? "Выбор ресурса после просмотра Башней" : resource === "card" ? "Поиск квартала"
            : nextRoundRisk > 0 && draw + nextRoundRisk > coinValue
            ? "Не оставлять Магу самую большую руку" : "Золото для плана строительства"),
        draw, coinValue, nextRoundRisk, parkCards, estimate, finishOdds, growth, upgrade, forecasts, blackmailRisk, forge, navigatorPlan};
}

function takeIncome(ctx, goldOnly = false) {
    const {room, me, api} = ctx;
    if (!goldOnly) {
        const split = philharmonicIncome(ctx);
        if (split) return split;
    }
    if (incomeKind(ctx, room.currentCharacter) === "mixed") {
        if (goldOnly) return command("mixed-income", [0, room.turnId], "Взять весь доход золотом");
        const count = api.getCharacterIncome(me.city, room.currentCharacter);
        const useful = usableCards(ctx).filter(card => card.type !== "catacombs").length;
        const need = Math.max(0, me.left - useful);
        const candidate = me.gold >= 4 ? Math.min(need, count) : count && !useful ? 1 : 0;
        if (candidate && me.gold + count - candidate < 2 && fundedForge(ctx, {coins: income(ctx, room.currentCharacter)}))
            return command("mixed-income", [0, room.turnId], "Получить золото на добор Кузницы");
        const estimate = candidate && deckEstimate(ctx, {count: candidate, budget: me.gold + count - candidate});
        const cards = estimate && (estimate.chance || !me.ready) &&
            (estimate.value > 1 || !useful) ? candidate : 0;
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
        return {...takeIncome(ctx, true), exchange, reason: "Получить воинский доход до обмена Дипломата"};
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
    if (card.type === "theater") future = theaterValue(ctx, city);
    if (["catacombs", "poor_house", "masons_guild", "philharmonic"].includes(card.type))
        future = production(ctx, city, card, rival.cards);
    if (["library", "factory", "gold_mine", "forgery"].includes(card.type)) future = 1.5;
    return {damage: points + lostSetup + timing + future * incomeWeight, size, points, lostSetup};
}

// Spending our reserve on a distant opponent can cost our next build.
function destructionCost(ctx, payment, courtIncome) {
    if (!payment || ctx.final) return payment;
    const {me, api} = ctx;
    const nextBudget = me.gold - payment + courtIncome + api.getResourceGold(me.city, ctx.setup.rules);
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
    const arsenal = me.city.findIndex(card => card.type === "arsenal");
    if (arsenal < 0 && !["warlord-action", "marshal-action"].includes(player.action)) return;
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
        const threat = p.canFinish || priority && (ctx.final || delay || me.ready);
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
                const deniesSwap = card.type === "theater" && theaterValue(ctx, p.city) > 0;
                // After their last turn a duelist with the crown may
                // complete before we get another chance to destroy
                const picksFirst = room.characterInGame.includes("4_4") ? room.king === me.slot : room.king === p.slot;
                const nextRound = ctx.players === 2 && picksFirst && !ctx.final && !room.nextRoundBuildingBan &&
                    !room.playerCharacter[p.slot].includes(0) && p.ready && !me.ready &&
                    p.points >= me.points && size > 0 && points > arsenalLoss + compensation;
                if ((!(preserveSetup || doubleGrowth) || stopsFinish) &&
                    (threat || expectedBonus > 0 || deniesSwap || nextRound) && score > 0 && (!bestArsenal ||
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
                    ? api.getPoorHouseIncome(me.city) : 0;
                const outlay = Math.max(0, payment - poorHouse);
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
                api.canAddDistrict(me.city, card.type, setup.rules)) {
                const reserve = card.type === "catacombs" ? production(ctx, me.city, card, me.cards) * ctx.incomeWeight : 0;
                options.push({score: impact + cost + reserve, event: "seize-district", args});
            }
        });
    }
    if (ctx.fiveSeat && !ctx.final && ctx.closest>1)for(const o of options) {
        if(o.event==='destroy'&&o.payment&&!o.savesTax&&!o.poorHouse&&!o.urgent&&me.gold-o.payment<2&&o.damage<o.payment*2.3)o.rejected=true
    }
    if (bestArsenal) options.push(bestArsenal);
    // A capture can end the game immediately. Compare the new standings
    // against passing, including the payment to a potential winner
    if (ctx.final || player.action === "marshal-action") {
        const pass = margin(ctx, projectedStanding(me.city, me.gold));
        function projectedStanding(city, gold) {
            return {...projectedScore(ctx, city, player.hand, gold), gold};
        }
        for (const option of options) {
            const [slot, index] = option.args;
            const target = rivals.find(p => p.slot === slot);
            const card = target.city[index];
            const seize = option.event === "seize-district";
            const city = seize ? [...me.city, card.type === "winery" ? {...card, wineAge: 0} : card]
                : option.event === "arsenal-destroy" ? me.city.filter((_, i) => i !== arsenal) : me.city;
            if (!ctx.final && (!seize || api.getCityDistrictCount(city) < room.citySize)) continue;
            const price = seize ? card.cost + Number(card.decoration || 0) + api.getGreatWallCount(target.city)
                : option.payment ?? 0;
            const received = seize ? price : card.type === "old_chest" ? 3 : 0;
            const theirs = lastReply(ctx, target, target.city.filter((_, i) => i !== index),
                target.gold + received, target.cards);
            const own = projectedStanding(city, me.gold - price + (option.poorHouse || 0));
            const after = margin(ctx, own, target, theirs);
            // Only charge the loss of protection if an opposing rank
            // eight could still use it. Keep a settled win intact
            if (option.event === "arsenal-destroy" && !me.left && after.result <= pass.result) {
                const eighth = room.characterInGame[7];
                const exposed = withoutArsenal.citySize < room.citySize &&
                    !(eighth === "8_2" && setup.rules.diplomatCompleteCity) &&
                    !api.getRankEightProtection(room, me.slot, id => player.character.includes(id)) &&
                    rivalCanAct(ctx, eighth);
                if (exposed || rivals.every(p => !room.playerCharacter[p.slot].includes(0))) {
                    option.rejected = true;
                    continue;
                }
            }
            if (ctx.final ? after.result < pass.result : after.result < 0) {
                option.rejected = true;
                continue;
            }
            option.outcome = after.result;
            if (ctx.final && after.result === pass.result && after.lead < pass.lead)
                option.rejected = true;
        }
    }
    const best = options.filter(o => !o.rejected).sort((a, b) => (b.outcome ?? 0) - (a.outcome ?? 0) ||
        Number(!!b.urgent) - Number(!!a.urgent) ||
        (b.upgrade ?? 0) - (a.upgrade ?? 0) ||
        Number(!!b.savesTax) - Number(!!a.savesTax) ||
        b.score - a.score || (a.payment ?? 0) - (b.payment ?? 0))[0];
    if (best?.score > 0) return {...best, reason: best.savesTax ? "Потратить монету на разрушение до стройки под ноль"
        : best.poorHouse ? "Потратить остаток на разрушение и получить выплату Богадельни в конце хода"
        : best.slowsLeader ? "Сократить город лидера и сохранить часть золота"
        : best.stopsFinish ? "Снизить размер города до хода возможного финишёра"
        : best.upgrade ? "Не дать лидеру заменить Леса на известный квартал" : "Замедлить соперника или усилить город"};
}

// Each new exhibit would travel with the Museum. Only withhold it
// if the remaining opposing character can be identified and can
// afford a profitable exchange of this Museum on the public board
function exposedMuseum(ctx) {
    const {room, me, rivals: [rival]} = ctx;
    if (ctx.players !== 2 || !ctx.duel?.second || !me.left || room.currentCharacter >= "8_2" ||
        ctx.setup.districts.unique.theater || room.characterInGame.includes("1_4") ||
        !room.characterInGame.includes("8_2")) return false;
    const pending = [...pendingRoles(ctx)].some(r => r.role === "8_2" && r.share > 0.999);
    if (!pending) return false;
    const trade = publicTrade(ctx, rival);
    return trade?.receive === "museum" && trade.give !== "museum" &&
        me.city.filter(c => c.type === "museum").length === 1;
}

// The Shaman's ban lasts through our next character. If the rival can
// finish, try the Market before spending our construction budget on
// an exchange. Collecting income later may also pay for a new red card
function marketAfterShaman(ctx, budget) {
    const {api, me, player, room} = ctx;
    const kind = player.shamanForbiddenKind;
    if (kind == null || ctx.players !== 2 || ctx.rivals[0].left > 1 || room.buildingBan ||
        room.buildDistricts < 1 || room.currentCharacter !== "8_2" || !player.hand.length ||
        !player.hand.every(c => api.getDistrictType(c) === kind)) return;
    const source = me.city.findIndex(c => c.type === "flea_market" && c.actionsUsed?.flea_market !== room.turnId);
    if (source < 0) return;
    const spare = handOrder(ctx).find(({index}) => player.hand[index].type !== "secret_vault");
    if (!spare) return;
    const {chance} = drawOdds(api, ctx, {seen: 1, match: card =>
        !api.getCharacterBuildRestriction(room.currentCharacter, card, kind) &&
        canAdd(ctx, card) && api.getBuildCost(me.city, card) <= budget});
    if (chance >= 0.25) return {...command("flea-market-action", [spare.index, source],
        "Найти разрешённый квартал до обмена Дипломата"), chance};
}

function convertCard(ctx, existing) {
    const {room, player, me, api} = ctx;
    if (!player.hand.length) return;
    const unused = type => me.city.findIndex(c => c.type === type && c.actionsUsed?.[type] !== room.turnId);
    const lab = unused("laboratory"), museum = unused("museum"), market = unused("flea_market");
    if (Math.max(lab, museum, market) < 0) return;
    const saved = market >= 0 && !existing ? savedDistrict(ctx, me.gold) : null;
    const choices = handOrder(ctx).filter(({index}) => player.hand[index].type !== "secret_vault" &&
        player.hand[index] !== saved);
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
    const refill = park && parkDraw(ctx, me.city, player.hand.length - 1);
    if (museum >= 0 && (!maps || refill) && (spare || ctx.final || refill || ctx.fiveSeat&&ctx.rivals.some(p=>p.canFinish)&&!me.ready) && !exposedMuseum(ctx))
        return command("museum-action", [index, museum], "Добавить экспонат");
    if (market >= 0 && room.districtDeckCount + room.districtDiscardCount > 0) {
        const canSearch = room.buildDistricts > 0 && !room.buildingBan && me.gold > 0;
        if ((spare || value < 2.5 || (canSearch && value < 3.5)) && (!ctx.final || canSearch))
            return command("flea-market-action", [index, market], "Обменять малополезную карту на Барахолке");
    }
}

// A sole unplayable card will go to the Bandit before our next role
// acts. An intervening role or a way to spend the card changes that
function tributeCard(ctx, budget) {
    const {room, me, player, rivals, api} = ctx;
    const tribute = room.banditMarks?.tribute;
    if (!tribute || !player.character.includes(tribute) || player.hand.length ||
        room.characterInGame.indexOf(tribute) !== room.characterInGame.indexOf(room.currentCharacter) + 1 ||
        room.assassined === tribute || me.city.some(c => ["laboratory", "museum", "flea_market", "forgery", "park"]
            .includes(c.type) && c.actionsUsed?.[c.type] !== room.turnId)) return;
    const bandit = rivals.find(p => p.slot === room.roleHistory?.["2_4"]?.actorSlot);
    if (!bandit) return;
    const target = {...bandit, gold: bandit.gold + Number(budget > 0)};
    let best;
    for (const [index, card] of player.choose.entries()) {
        const next = {...ctx, player: {...player, hand: [card]}, me: {...me, cards: 1}};
        if (plan(next, budget)) return;
        const legal = canAdd(ctx, card, null, target.city);
        const gain = changedStanding(ctx, target, [...target.city, card], target.gold).total - target.points;
        const cost = card.type === "secret_vault" ? 3 : legal ? Math.max(0, gain) : 0;
        if (!best || cost < best.cost) best = {index, cost};
    }
    return best;
}

// Compare delaying construction until our other character acts with
// and without the offered card. Only spend guaranteed resources here
function shamanFollowUp(ctx) {
    const {player, room, api, setup, me} = ctx;
    const role = player.character.find(id => id > room.currentCharacter && id !== room.assassined && id !== room.witched);
    if (!role || room.buildingBan || buildLimit(role) < 1) return () => 0;
    const coins = api.getResourceGold(me.city, setup.rules);
    const incomeGold = income(ctx, role);
    const gold = me.gold + (room.tookResource ? 0 : coins) + coins + incomeGold;
    const next = {...room, currentCharacter: role, incomeAction: true, buildDistricts: buildLimit(role)};
    function value(hand) {
        const state = {...ctx, room: next, me: {...me, cards: hand.length}, player: {...player, hand}};
        const build = plan(state, gold, role, next.buildDistricts, coins, {budgetedIncome: incomeGold});
        return build ? build.score.total - projectedScore(state, me.city, hand, gold).total : 0;
    }
    const baseline = value(player.hand);
    return card => Math.max(0, value(player.hand.concat(card)) - baseline);
}

// A duplicate can be cheap for us to build but worthless to its owner
// During a construction ban, compare upgrades for the next round too
function shamanTake(ctx, choices, cards) {
    const {api, room, player} = ctx;
    const target = ctx.rivals.find(p => p.slot === room.targetSlot);
    const hand = cards ?? player.choose;
    const base = [], withFrame = [];
    if (ctx.players !== 2 || !target) {
        if (!cards) return choices.at(-1).index;
        for (const {index, value} of choices) base[index] = value;
        return preferences(base, base);
    }
    const hasFrame = [...target.city, ...hand].some(c => c.type === "framework");
    const cash = target.gold + api.getResourceGold(target.city, ctx.setup.rules);
    // A second opposing character can use the remaining hand before
    // the next draft. Price an immediate scoring threat in full
    const closing = target.left <= 2 && room.playerCharacter[target.slot].includes(0);
    const followUp = shamanFollowUp(ctx);
    let best;
    for (const {index, value} of choices) {
        const card = hand[index];
        const usable = canAdd(ctx, card, null, target.city);
        const price = api.getBuildCost(target.city, card);
        const discounted = card.type !== "framework" && api.getDistrictType(card) === 9;
        const gain = changedStanding(ctx, target, [...target.city, card], Math.max(0, cash - price)).total - target.points;
        const denial = usable ? Math.max(0, gain) * (room.buildingBan || closing ? 1 : 0.4) : 0;
        const own = value + followUp(card);
        base[index] = own + denial * (price <= cash ? 1 : 0.5);
        withFrame[index] = discounted ? own + denial : base[index];
        const score = hasFrame ? withFrame[index] : base[index];
        if (!best || score >= best.score) best = {index, score};
    }
    return cards ? preferences(base, withFrame) : best.index;
}

function shamanRow(ctx, cards) {
    const row = cards ?? ctx.player.choose;
    const values = row.map(card => keepValue(ctx, card));
    const gains = row.map(shamanFollowUp(ctx));
    return cards ? preferences(values, gains) : shamanSelection(ctx.api, ctx, values, gains);
}

function collectorBasis({api, me, player, unseen, knownDiscard = []}) {
    // A search can recycle the discard. Rival hands remain unknown
    const pool = new Map();
    function add(type, count) {
        const kind = api.districts[type].type;
        pool.set(kind, (pool.get(kind) ?? 0) + count);
    }
    for (const [type, count] of Object.entries(unseen.counts)) add(type, count);
    for (const type of knownDiscard) add(type, 1);
    const held = new Set(player.hand.map(card => api.getDistrictType(card)));
    const missing = [4, 5, 6, 8, 9].filter(kind => !held.has(kind));
    const available = kinds => (kinds.length ? kinds : [...pool.keys()])
        .reduce((total, kind) => total + (pool.get(kind) ?? 0), 0);
    if (!me.missing.length && available([9]) >= 2) return "special";
    const preferHand = me.missing.every(color => held.has(color));
    const modes = preferHand ? ["hand", "city", "special"] : ["city", "hand", "special"];
    const count = {hand: available(missing), city: available(me.missing), special: available([9])};
    return modes.find(mode => count[mode] >= 2) ?? modes.find(mode => count[mode]) ?? modes[0];
}

export function chooseCard(ctx) {
    const {player, room} = ctx;
    if (ctx.privateOffer) {
        const cards = catalog(ctx.api);
        if (player.action === "wizard-card-action") return preferences(...wizardCard(ctx, cards));
        if (player.action === "shaman-card") return shamanTake(ctx, handOrder(ctx, cards), cards);
        return shamanRow(ctx, cards);
    }
    if (player.action === "spy-cards") return command("spy-cards-end", [], "Завершить просмотр");
    if (player.action === "district-peek") return command("district-peek-close", [], "Завершить просмотр");
    if (player.action === "wizard-card-action") {
        const best = wizardCard(ctx);
        return {...command("wizard-choose-card", [best.index], best.builds ?
            "Взять карту для дополнительной постройки" : "Сравнить пользу карты и оставшиеся постройки соперника"),
            denial: best.denial};
    }
    if (player.chooseSource === "districtDeck") {
        if (room.blackmailed?.includes(room.currentCharacter)) return blackmailCard(ctx);
        const scholar = player.action === "scholar-response";
        const choice = !scholar && drawChoice(ctx);
        if (choice) return choice;
        const gross = scholar && !room.tookResource ? ctx.api.getResourceGold(ctx.me.city, ctx.setup.rules) : 0;
        const coins = retained(ctx, gross);
        const budget = ctx.me.gold + (room.incomeAction ? income(ctx, room.currentCharacter) : 0) + coins;
        const funded = withBanditGain(ctx, gross - coins);
        const finish = finishingDraw(funded, room.currentCharacter, room.buildDistricts, budget, player.choose);
        if (finish) return command(scholar ? "scholar-response" : "take-card", [finish.index],
            "Завершить город с учётом доступного дохода");
        const growth = growthDraw(funded, room.currentCharacter, room.buildDistricts, budget, player.choose);
        const upgrade = frameworkDraw(funded, room.currentCharacter, room.buildDistricts, budget, player.choose);
        if (upgrade && (!growth || upgrade.expected > growth.expected))
            return command(scholar ? "scholar-response" : "take-card", [upgrade.index], "Выбрать замену Строительным лесам");
        if (growth) return command(scholar ? "scholar-response" : "take-card", [growth.index],
            "Выбрать квартал для строительства в этот ход");
        const tribute = !scholar && tributeCard(ctx, budget);
        if (tribute) return command("take-card", [tribute.index], "Оставить Разбойнице наименее полезную карту");
    }
    const choices = handOrder(ctx, player.choose);
    const best = choices.at(-1).index;
    if (["shaman-card", "shaman-return", "shaman-keep"].includes(player.action))
        return command(player.action, [player.action === "shaman-card" ? shamanTake(ctx, choices) : shamanRow(ctx),
            room.turnId], "Обмен Шамана");
    const event = player.action === "scholar-response" ? "scholar-response" : "take-card";
    return command(event, [best], "Ценность карты для своего города");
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
            // The Thief's ranking omits penniless and bewitched roles. Both
            // can still pay tribute in cards or share their future receipts.
            const possible = possibleRoles(ctx);
            const eligible = role => role !== first && !player.character.includes(role) &&
                ctx.api.canBanditMark(room, role) && possible.includes(role);
            const target = targets(ctx, draft, true).find(t => eligible(t.role))?.role
                ?? possible.find(eligible);
            if (target) return command("bandit-mark", [room.turnId, "select", target], "Отметить вероятную цель Разбойницы");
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
            const decision = magicianPlan(ctx, exchange);
            if (decision !== undefined) return decision;
            const build = plan(ctx);
            if (!room.tookResource && player.hand.length) {
                const coins = ctx.api.getResourceGold(me.city, ctx.setup.rules);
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
            const target = spyTarget(ctx);
            if (target) return command("spy-choose-player", [target.slot, target.color],
                "Выбрать цель и цвет по известным картам, золоту и размеру руки");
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
            const targets = wizardTargets(ctx);
            if (targets.length) return {...command("wizard-choose-player", [targets[0].slot],
                "Сравнить силу соперников, ценность просмотра рук и возможность сорвать постройку"), targets};
            break;
        }
        case "seer-action":
            if(ctx.fiveSeat&&!room.tookResource&&player.hand.length&&rivals.some(p=>p.cards)&&!room.buildingBan&&me.gold<5)
                return command("take-resources",["coins"],"Учесть доступное золото при возврате карт Провидицы");
            if (rivals.some(p => p.cards)) return command("seer-action", [], "Улучшить руку");
            break;
        case "scholar-action": return command("scholar-action", [], "Выбор Учёного из семи карт");
        case "collector-search": return command("collector-search", [collectorBasis(ctx), room.turnId],
            "Найти недостающие цвета или особые кварталы");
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

function artistPlan(ctx, gold) {
    return decorations(ctx.me.city, gold, ctx.player.artistAction, (city, balance) =>
        projectedScore(ctx, city, ctx.player.hand, balance || ctx.api.getPoorHouseIncome(city)));
}

function decorate(ctx) {
    const best = artistPlan(ctx, ctx.me.gold);
    if (best.index != null)
        return command("beautify", [ctx.slot, best.index], "Украсить квартал с учётом итоговых очков");
}

function useWorkshop(ctx, best) {
    const {api, me, player, room} = ctx;
    if (ctx.final || me.gold < 2 || me.left < 4 || player.hand.length < 4 ||
        api.countDistricts(me.city, "imperial_treasury")) return;
    const source = me.city.findIndex(c => c.type === "architects_workshop" &&
        c.actionsUsed?.architects_workshop !== room.turnId);
    if (source < 0 || usableCards(ctx).filter(c => api.getBuildCost(me.city, c) > 0).length <= 3) return;
    const hand = player.hand.map(c => ({...c, buildDiscount: (c.buildDiscount || 0) + 1}));
    const reduced = plan({...ctx, player: {...player, hand}}, me.gold - 2);
    if (best && (!reduced || reduced.priority < best.priority)) return;
    return command("architects-workshop-action", [source], "Снизить плату за четыре или больше доступных построек");
}

// Block a plan for the next draft. The crown moves one seat back in a
// Vizier game. Our own first pick can be a better defence than a ban
function useHouse(ctx) {
    const {api, me, room, rivals, player, pickOrder} = ctx;
    if (ctx.final || ctx.players < 4) return;
    const source = me.city.findIndex(c => c.type === "conspirators_house" &&
        c.actionsUsed?.conspirators_house !== room.turnId);
    if (source < 0) return;
    const blocked = player.conspiratorTargets ?? [];
    const capacity = 1 + Math.max(0, room.characterInGame.length - ctx.players - 2);
    if (blocked.length >= capacity) return;
    const first = room.characterInGame.includes("4_4") ? pickOrder.at(-1) : room.king;
    function opportunity(p, role) {
        const cash = p.gold + api.getResourceGold(p.city, ctx.setup.rules);
        const income = api.getCharacterIncome(p.city, role);
        if (room.nextRoundBuildingBan) return role === "7_2" ? 4 : income;
        const extraBuild = buildLimit(role) > 1 || ["3_2", "4_4", "6_3"].includes(role);
        if (p.ready && role[0] === "1" && role !== "1_2" && p.cards) return 7;
        if (role === "8_3" && [me, ...rivals].some(other => other !== p && other.left &&
            other.city.some(c => c.cost <= Math.min(3, cash)))) return p.left <= 2 ? 6 : 3;
        if (extraBuild && p.left >= 2 && cash >= 4 && (p.cards >= 2 || role[0] === "7"))
            return (p.left === 2 ? 6 : 3) + Number(role === "7_1");
        if (role === "3_1" && !p.cards) return Math.max(me.cards, ...rivals.map(other => other.cards));
        return income;
    }
    let best;
    for (const role of room.characterInGame) {
        if (blocked.some(t => t.characterId === role)) continue;
        const own = opportunity(me, role);
        for (const p of rivals) {
            const gain = opportunity(p, role);
            const value = gain * (p.slot === first ? 1 : 0.5) - own * (me.slot === first ? 1 : 0.5);
            if (value > (best?.value ?? 0)) best = {role, value};
        }
    }
    if (best) return command("conspirators-house-action", [source, best.role],
        "Закрыть сопернику выгодную роль следующего раунда");
}

function finalForge(ctx, forge) {
    const {api, me, player, room} = ctx;
    const maps = api.countDistricts(me.city, "map_room");
    const refill = parkDraw(ctx, me.city, player.hand.length);
    const relief = me.gold === 2 ? api.getPoorHouseIncome(me.city) : 0;
    const benefit = (forge.count - refill) * maps - (2 - relief) * me.treasury;
    if (benefit > 0) return true;
    if (room.buildDistricts < 1 || room.buildingBan) return false;
    const pass = projectedScore(ctx, me.city, player.hand, me.gold);
    const standing = margin(ctx, {...pass, gold: me.gold});
    if (standing.result >= 0 && (benefit < 0 || standing.lead <= 0)) return false;
    const {chance} = drawOdds(api, ctx, {seen: forge.count, match: card => {
        if (!canAdd(ctx, card) || api.getCharacterBuildRestriction(room.currentCharacter,
            card, player.shamanForbiddenKind)) return false;
        const gold = me.gold - 2 - api.getBuildCost(me.city, card);
        if (gold < 0) return false;
        const score = projectedScore(ctx, [...me.city, card], player.hand, gold);
        return score.total + (forge.count - 1 - refill) * maps > pass.total;
    }});
    return chance > 0;
}

function useForge(ctx) {
    const draws = effectiveDraw(ctx);
    const forge = draws.find(option => option.source === "forgery");
    if (forge && (ctx.final ? finalForge(ctx, forge) : !draws.some(option => option.source === "park") &&
        forge.count * deckEstimate(ctx, {count: forge.count, budget: ctx.me.gold - 2}).value > 2 &&
        !ctx.me.treasury))
        return command("forgery-action", [forge.index], "Кузница даёт эффективный добор за два золотых");
}

// Collect before committing to a resource or paying for an ability.
// Keep the coin in the district when it would only replace relief
// or turn an exact payment into a taxable one
function catacombs(ctx) {
    const {api, room, me, player} = ctx;
    const role = room.currentCharacter;
    if (role === "1_2" || room.witched === role && room.witchedstate === 2 ||
        room.blackmailed?.includes(role)) return;
    const available = availableCatacombs(api, me.city, room.turnId);
    if (!available.length) return;
    if (player.action === "abbat-action" && ctx.rivals.some(p => p.gold > me.gold)) return;
    if (player.action === "warlord-action" && room.tookResource && !ctx.final) {
        const free = attack(ctx, plan(ctx));
        if (free?.event === "destroy" && !free.payment) return free;
    }
    const relief = api.getPoorHouseIncome(me.city);
    const taxable = role !== "9_3" && room.characterInGame.includes("9_3");
    if (me.gold && (taxable || relief)) {
        const paid = plan(ctx);
        // Let normal sequencing choose the payment and any higher-priority
        // abilities. Taking the coin first may even turn a win into a loss
        if (paid && !paid.gold && (taxable && !paid.taxes || relief >= available.length)) {
            const funded = plan(ctx, me.gold + available.length);
            if (!funded || paid.wins && !funded.wins || funded.priority <= paid.priority) return;
        }
    }
    if (!me.gold && relief >= available.length &&
        !(room.incomeAction && income(ctx, role)) && !plan(ctx, available.length)) {
        if (!room.tookResource) return;
        const funded = {...ctx, me: {...me, gold: available.length}};
        const raid = attack(funded, null);
        const spend = raid?.payment || raid?.event === "seize-district" || raid?.exchange ||
            player.action === "artist-action" && player.artistAction && artistPlan(ctx, available.length).index != null ||
            player.action === "strategist-action" && strategistAction(funded, null) ||
            available.length >= 2 && (useForge(funded) || useWorkshop(funded));
        if (!spend) return;
    }
    return command("catacombs-action", [me.city.indexOf(available[0])], "Получить монету из запаса Катакомб");
}

// The offered building is already in the builder's public city. Ownership,
// the refund and the tax are resolved only after the Magistrate replies
function acceptWarrant(ctx, card) {
    const {api, room, player, me, setup} = ctx;
    if (!card || player.trueMagistrated !== room.currentCharacter ||
        !api.canAddDistrict(me.city, card.type, setup.rules, {ignoreLimit: setup.rules.magistrateOverLimit})) return false;
    if (!ctx.final) return true;
    const builder = ctx.rivals.find(p => p.slot === room.targetSlot);
    if (!builder) return false;
    const role = room.currentCharacter;
    const paid = room.roleHistory?.[role]?.builds?.at(-1)?.paid ?? 0;
    const refund = retained({...ctx, me: builder}, paid);
    const taxable = room.characterInGame[8] === "9_3" && role !== "9_3";
    const afterTax = gold => taxable && gold ? gold - 1 : gold;
    function outcome(take) {
        // The Alchemist also recovers the payment when the warrant is declined
        const returned = take || role === "6_2";
        const shared = returned ? paid - refund : 0;
        const next = withBanditGain(ctx, shared);
        const ownCity = take ? [...me.city, card.type === "winery" ? {...card, wineAge: 0} : card] : me.city;
        const balance = me.gold + (shared && banditRecipient(room) === me.slot ? shared : 0);
        const gold = take ? afterTax(balance) : balance;
        const own = {...projectedScore(ctx, api.endRoundCity(ownCity), player.hand, gold), gold};
        const city = take ? builder.city.slice(0, -1) : builder.city;
        const cash = (take ? builder.gold : afterTax(builder.gold)) + (returned ? refund : 0);
        const other = changedStanding(ctx, builder, api.endRoundCity(city), cash);
        if (take && builder.slot !== room.ender && !builder.left && api.getCityDistrictCount(city) < room.citySize)
            other.total -= setup.rules.bonuses.otherCities;
        return margin(next, own, builder, other);
    }
    const yes = outcome(true), no = outcome(false);
    return yes.result !== no.result ? yes.result > no.result : yes.lead >= no.lead;
}

export function play(ctx, draft) {
    const {player, room, rivals, me} = ctx;
    switch (player.action) {
        case "magistrate-open": {
            const card = room.playerDistricts[room.targetSlot]?.at(-1);
            return command("magistrate-open", [acceptWarrant(ctx, card) ? "yes" : "no"],
                "Проверить ордер и сравнить итог обоих городов после конфискации и отказа");
        }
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
        case "seer-return": {
            const recipient = rivals.find(p => p.slot === room.seerReturnSlot);
            const price = recipient?.ready || recipient?.slot === ctx.threatSlot ? 0.7 : 0.25;
            const options = handOrder(ctx).map(({index, value}) => ({
                index, cost: value + price * rivalCard(ctx, recipient, player.hand[index])
            }));
            const best = options.sort((a, b) => a.cost - b.cost)[0];
            return command("seer-return", [best.index], "Учесть, что получатель сможет построить на своём ходу");
        }
    }
    if (player.action === "witch-action" && !room.tookResource) {
        const choice = witchResource(ctx, draft);
        return {...command("take-resources", [choice.resource], "Взять ресурс с учётом зачарованной роли"), ...choice};
    }
    if (!room.tookResource && room.blackmailed?.includes(room.currentCharacter))
        return resourceBeforeBlackmail(ctx);
    if (me.city.some(c => c.type === "catacombs")) {
        if (["assassin-action", "thief-action", "magistrate-action", "blackmailer-action"].includes(player.action)) {
            const target = ability(ctx, draft);
            if (target) return target;
        }
        const coin = catacombs(ctx);
        if (coin) return coin;
    }
    if (ctx.final && player.action === "artist-action" && player.artistAction && me.city.length) {
        const coins = ctx.api.getResourceGold(me.city, ctx.setup.rules);
        const cash = room.banditShareSlot === me.slot ? Math.ceil(coins / 2) : coins;
        const best = artistPlan(ctx, me.gold + (room.tookResource ? 0 : cash));
        if (best.index != null && margin(ctx, best).result > 0) {
            if (room.tookResource) return decorate(ctx);
            return command("take-resources", ["coins"], "Оплатить победное украшение кварталов");
        }
    }
    if (room.buildDistricts === -1 && !room.tookResource && player.action !== "navigator-action")
        return chooseResource(ctx);
    const special = ability(ctx, draft);
    if (special) return special;
    if (ctx.shamanTop) {
        const market = me.city.findIndex(c => c.type === "flea_market" && c.actionsUsed?.flea_market !== room.turnId);
        if (market >= 0) {
            const spare = handOrder(ctx).find(({index}) => index !== player.hand.length - 1 &&
                player.hand[index].type !== "secret_vault");
            if (spare && keepValue(ctx, ctx.shamanTop) > spare.value)
                return command("flea-market-action", [spare.index, market], "Взять известную верхнюю карту после обмена Шамана");
        }
    }
    const seized = room.currentCharacter === "8_3" && room.rankEightAction?.role === "8_3" &&
        room.rankEightAction.actorSlot === me.slot && !player.action;
    if ((player.action === "marshal-action" || seized) && (ctx.final || me.left <= 2)) {
        const cash = ctx.api.getResourceGold(me.city, ctx.setup.rules);
        const coins = room.banditShareSlot === me.slot ? Math.ceil(cash / 2) : cash;
        const finish = marshalFinish(ctx, me.gold + (room.tookResource ? 0 : coins));
        if (seized && room.tookResource && finish?.result > 0 && !finish.first)
            return room.incomeAction && income(ctx, "8_3") ? takeIncome(ctx)
                : command("end-turn", [], "Сохранить победный счёт после захвата");
        if (finish?.first && (finish.captured || seized)) {
            if (room.tookResource) return {...finish.first, reason: "Сравнить захват и стройку по итогам обоих городов",
                builds: finish.builds, captured: finish.captured, score: finish.own.total};
            if (finish.result > 0 && !(marshalFinish(ctx)?.result > 0))
                return command("take-resources", ["coins"], "Оплатить победный план Маршала");
        }
    }
    if (!room.tookResource) {
        const tower = me.city.findIndex(c => c.type === "divination_tower" &&
            c.actionsUsed?.divination_tower !== room.turnId);
        if (tower >= 0 && !ctx.peek && room.districtDeckCount > 0 && room.currentCharacter !== "1_2" &&
            !(room.witched === room.currentCharacter && room.witchedstate === 2) &&
            !room.blackmailed?.includes(room.currentCharacter))
            return command("divination-tower-action", [tower], "Посмотреть карты перед выбором ресурса");
        const resource = drawResource(ctx) ?? chooseResource(ctx);
        if (player.action === "strategist-action" && (resource.event !== "take-resources" || resource.args[0] === "card")) {
            const coins = strategistCoins(ctx);
            if (coins) return coins;
        }
        // A tax-saving build or a Mine may precede the ordinary resource
        if (player.action === "strategist-action" && resource.event.startsWith("build")) {
            const action = strategistAction(ctx, plan(ctx));
            if (action?.event === "strategist-return") return action;
        }
        if (player.action === "warlord-action" && ctx.players === 2 && !resource.finish &&
            resource.event === "take-resources" && resource.args[0] === "card") {
            const gold = ctx.api.getResourceGold(me.city, ctx.setup.rules);
            const funded = siege(ctx, me.gold + (room.banditShareSlot === me.slot ? Math.ceil(gold / 2) : gold));
            const raid = funded && siege(ctx);
            if (funded && (!raid || funded.points > raid.points || funded.builds.length > raid.builds.length))
                return command("take-resources", ["coins"], "Оплатить разрушение и строительство в одном ходу");
        }
        return resource;
    }
    if (room.currentCharacter !== "1_2") {
        const upgrade = marketUpgrade(ctx);
        if (upgrade) return upgrade;
        const best = plan(ctx);
        // A card draw can improve the build. Delay it only if building
        // first actually increases the number of cards collected
        if (room.incomeAction && best && incomeKind(ctx, room.currentCharacter) === "cards" &&
            !ctx.api.canSplitIncome(best.city, room.currentCharacter) &&
            ctx.api.getCharacterIncome(me.city, room.currentCharacter) > 0 &&
            ctx.api.getCharacterIncome(best.city, room.currentCharacter) <=
                ctx.api.getCharacterIncome(me.city, room.currentCharacter)) return takeIncome(ctx);
        const availableIncome = room.incomeAction ? income(ctx, room.currentCharacter) : 0;
        if (player.action === "warlord-action" && ctx.players === 2) {
            // The ordinary planner can find a finish through a Stable
            // or a Framework that a one-build raid search cannot see
            const raid = siege(ctx);
            if (raid && (!best?.wins || best.builds.length === 1)) return raid;
        }
        // Once there is no current build to collect after, compare all targets
        // with the real proceeds before committing the Warlord's only attack.
        if (!best && player.action === "warlord-action" && availableIncome) {
            if (!ctx.api.canSplitIncome(me.city, room.currentCharacter)) return takeIncome(ctx, true);
            const funded = {...ctx, me: {...me, gold: me.gold + availableIncome}, room: {...room, incomeAction: false}};
            const raid = attack(funded, null, draft);
            return philharmonicIncome(ctx, null, raid);
        }
        const afterIncome = availableIncome ? plan(withBanditGain({...ctx, room: {...room, incomeAction: false}},
            grossIncome(ctx, room.currentCharacter) - availableIncome), me.gold + availableIncome) : null;
        if (player.action === "strategist-action") {
            const action = strategistAction(ctx, best, afterIncome);
            if (action) return action;
        }
        if (room.incomeAction && room.currentCharacter[0] !== "8" &&
            ctx.api.countDistricts(me.city, "philharmonic")) {
            const split = philharmonicIncome(ctx, best);
            if (split) return split;
        }
        if (me.ready && !best?.wins && afterIncome?.wins) return takeIncome(ctx, true);
        // A lead over the current board is not the final margin. A
        // later role can overtake a cheap finish in the same round
        if (me.ready && best?.wins && afterIncome?.wins && !best.extraIncome &&
            !best.warrant && !afterIncome.warrant && afterIncome.score.total >
                projectedScore(ctx, best.city, best.hand, best.gold + availableIncome + best.refund).total)
            return takeIncome(ctx, true);
        if (availableIncome && incomeKind(ctx, room.currentCharacter) === "mixed" &&
            room.buildDistricts > 0 && !ctx.final && !room.buildingBan && !best?.closing && !afterIncome?.closing &&
            !best?.extraIncome && best?.first.event !== "framework-action" && ctx.api.countDistricts(me.city, "framework")) {
            const reliableDraft = room.characterInGame.includes("1_4") || ctx.setup.districts.unique.theater ? undefined : draft;
            const exposure = frameworkExposure(ctx, pendingRoles(ctx, reliableDraft));
            const search = frameworkIncome(ctx, best, afterIncome, exposure);
            if (search) return {...command("mixed-income", [search.cards, room.turnId],
                "Поиск замены Строительным лесам до строительства"), ...search};
        }
        const disruption = attack(ctx, best, draft);
        if (!best && !afterIncome && player.shamanForbiddenKind != null &&
            !(disruption?.exchange?.standing?.result >= 0)) {
            const market = marketAfterShaman(ctx, me.gold + availableIncome);
            if (market) return market;
        }
        if (disruption?.exchange && !best?.wins) return disruption;
        if (disruption?.savesTax) return disruption;
        if (disruption?.upgrade && !best?.wins && disruption.upgrade > (best?.priority ?? 0)) return disruption;
        if (disruption && !disruption.poorHouse && !best?.wins && (ctx.delay || rivals.some(p => p.canFinish)) &&
            (!best || disruption.event !== "destroy" || disruption.urgent)) return disruption;
        if (!best?.wins && !best?.followUp) {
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
                // Waiting to collect only helps when the build increases income.
                // A funded plan needs the full payment, including mixed income.
                const delayed = best.extraIncome > 0 && (!ctx.final || me.treasury) ? 1 : 0;
                if (!best.wins && afterIncome && afterIncome.priority > best.priority + delayed)
                    return takeIncome(ctx, true);
            }
            const recovery = best.warrant?.recovery;
            const afterConfiscation = recovery?.builds.length ? {builds: recovery.builds,
                gold: recovery.gold, score: recovery.score.total} : undefined;
            return marketBeforeBuild(ctx, best) ?? {...best.first, reason: best.followUp?.score != null
                ? "Использовать возврат Алхимика для двух построек" : best.followUp ? "Оставить более дорогой квартал Алхимику"
                : afterConfiscation ? "Проверить ордер и сохранить возможность второй стройки"
                : best.extraIncome > 0 ? "Построить до получения цветного дохода" : "План строительства",
                builds: best.builds, score: best.score.total, taxes: best.taxes, extraIncome: best.extraIncome,
                forecast: best.forecast, followUp: best.followUp, afterConfiscation};
        }
        if (room.incomeAction) return takeIncome(ctx, !!afterIncome);
        const conversion = convertCard(ctx);
        if (conversion) return conversion;
        const forge = useForge(ctx);
        if (forge) return forge;
        if (player.action === "artist-action" && player.artistAction && me.gold && me.city.length &&
            (ctx.final || me.gold > 3)) {
            const decoration = decorate(ctx);
            if (decoration) return decoration;
        }
        if (disruption) return disruption;
        const chamber = me.city.findIndex(c => c.type === "judicial_chamber" && !c.judicialUsed);
        if (chamber >= 0 && !ctx.final && !room.nextRoundBuildingBan && !me.ready &&
            rivals.some(p => p.ready || ctx.delay && p.left <= 2))
            return command("judicial-chamber-action", [chamber], "Задержать завершение города соперника на раунд");
        const house = useHouse(ctx);
        if (house) return house;
    }
    return command("end-turn", [], ctx.delay ? "Сохранить ресурсы и отложить завершение" : "Доступные действия исчерпаны");
}

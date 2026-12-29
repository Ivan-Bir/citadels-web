import {roundForecast} from "./duel-round.mjs";
import {closingPairs} from "./duel-finish.mjs";
import {siegeTargets} from "./warlord.mjs";
import {buildLimit, income, possibleRoles} from "./characters.mjs";
import {contestedDraft, pickOdds, wizardExposure} from "./duel-read.mjs";
import {publicTrade} from "./diplomat.mjs";
import {privateDraw} from "./bluff.mjs";
import {changedStanding} from "./standings.mjs";
import {finishingReply, replyHands} from "./replies.mjs";

// The public offer alternates 7 → 6 (pick and ban) → 4 (pick and
// ban) → 2. A missing pair is ambiguous even when only one of the two
// assignments looks profitable. Keep some probability on both
function average(values, temperature, sign = 1) {
    let best = -Infinity;
    for (const value of values) best = Math.max(best, value * sign);
    let total = 0, mass = 0;
    for (const value of values) {
        const weight = Math.exp((value * sign - best) / temperature);
        total += weight * value;
        mass += weight;
    }
    return total / mass;
}

function crownValue(ctx) {
    const {room, setup, duel} = ctx;
    const roles = room.characterInGame;
    if (!roles.includes("1_2") || ctx.final) return 0;
    const rules = setup.rules;
    const pool = roles.filter(id => !rules.preventRoyalDiscard || !["4_1", "4_3"].includes(id));
    const discarded = duel.first?.length === 7 && !duel.first.includes("1_2");
    const chance = rules.predictableDiscard ? Number(roles[room.roundNumber % roles.length] !== "1_2") :
        rules.preventRepeatedRandomDiscard && discarded ? 1 :
        1 - 1 / (pool.length - Number(rules.preventRepeatedRandomDiscard && duel.first?.includes("1_2")));
    // A rival who has already led with the Witch is more likely to use
    // the crown this way again. No such bonus on a forced Witch discard
    const repeat = ctx.room.king !== ctx.slot && duel.frequency?.["1_2"] ? 1 : 0;
    return chance * (7.6 + repeat) * ctx.incomeWeight;
}

// A third special may activate both the Capitol and the Well before
// rank eight. Compare the SAME proposed city with and without the target
function bonusAtRisk(ctx, rival) {
    const {me, api, player, setup, room} = ctx;
    if (!player.choose.includes("8_1") || ![5, 6].includes(player.choose.length) || !me.city.length) return 0;
    const budget = rival.gold + api.getResourceGold(rival.city, setup.rules) + income({...ctx, me: rival}, "8_1");
    const targets = siegeTargets(ctx, me, true).filter(t => t.payment <= budget);
    let loss = Math.max(0, ...targets.map(t => t.points));
    if (!me.city.some(c => ["capitol", "well_of_wishes", "basilica"].includes(c.type)))
        return Math.max(0, loss - 6);
    const score = city => api.calculateDistrictScore(city, {allColorsBonus: setup.rules.bonuses.allColors});
    for (const c of player.hand) {
        if (["secret_vault", "mirror_hall"].includes(c.type) ||
            !api.canAddDistrict(me.city, c.type, setup.rules) || api.getBuildCost(me.city, c) > me.gold + 4) continue;
        const city = [...me.city, c];
        if (api.getCityDistrictCount(city) >= room.citySize) continue;
        const before = score(city);
        for (const t of targets) loss = Math.max(loss, before - score([...t.city, c]));
    }
    return Math.max(0, loss - 6);
}

// No construction in this round. Both picks still collect resources
// and the Bishop can remove the entire payoff of a late attack
function banValues(ctx, seat, other) {
    const {api, room} = ctx;
    const roles = room.characterInGame;
    const value = {}, pairs = {};
    const coins = api.getResourceGold(seat.city, ctx.setup.rules);
    const cash = seat.gold + 2 * coins;
    const need = Math.min(1, (2 + seat.left) / (2 + seat.cards));
    const targets = roles.includes("8_1") ? siegeTargets(ctx, other, true) : [];
    const trade = roles.includes("8_2") ? publicTrade(ctx, seat) : null;
    for (const id of roles) {
        let gain = income({...ctx, me: seat}, id);
        if (id === "1_1" || id === "1_2") gain = coins + 1;
        if (id === "2_3") gain = Math.min(2, other.cards * 0.35) * (need + 2 * Number(other.gold > 0));
        if (id === "3_2" && other.cards) gain = need + 1;
        if (id === "3_4" && other.cards) gain = need;
        if (id === "6_1") gain++;
        if (id === "6_4") gain = 2 + api.getColorIncome(seat.city, 6);
        if (id === "7_1" || id === "7_4") gain = 2 * need;
        if (id === "7_2") gain = 4;
        if (id === "7_3") gain = 1.5 * need;
        if (id === "8_2") gain += trade?.score ?? 0;
        value[id] = gain;
    }
    for (const a of roles) {
        pairs[a] = {};
        for (const b of roles) {
            if (a === b) continue;
            let total = value[a] + value[b];
            if (a === "8_1" || b === "8_1") {
                const budget = cash + total;
                total += Math.max(0, ...targets.filter(t => t.payment <= budget).map(t => t.damage - t.payment * 0.65));
            }
            pairs[a][b] = total;
        }
    }
    return {pairs, value};
}

// Both characters have to live off one hand and one purse. The value
// of a Warlord includes what the other character can fund before rank 8
function pairValues(ctx, seat, other, own, forecast) {
    if (ctx.room.buildingBan) return banValues(ctx, seat, other);
    const {room, api, player} = ctx;
    const roles = room.characterInGame;
    const crown = crownValue(ctx);
    const targets = roles.includes("8_1") ? siegeTargets(ctx, other, true) : [];
    const value = {}, gold = {}, pairs = {};
    const cash = seat.gold;
    const cards = seat.cards;
    const reserve = ctx.incomeWeight;
    const ordinary = api.getResourceGold(seat.city, ctx.setup.rules);
    const shortage = Math.min(2, Math.max(0, 2 - cards));
    const districtCount = seat.city.length;
    const bias = ctx.duel.frequency ?? {};
    for (const role of roles) {
        const coins = income({...ctx, me: seat}, role);
        gold[role] = coins;
        let gain = coins * (cash >= 5 ? 0.45 : 0.95);
        switch (role) {
            case "1_1": gain = 8 + Number(other.gold >= 3) + 5 * Number(other.ready); break;
            case "1_2": gain = 10; break;
            case "1_3": gain = 9.8 + Number(other.ready); break;
            case "2_2": gain = Math.min(4, other.gold * 0.6); break;
            case "2_3": {
                const exposed = own ? other.known : [];
                const hits = Math.max(0, ...[4, 5, 6, 8, 9].map(kind =>
                    exposed.filter(id => api.districts[id].type === kind).length));
                const expected = Math.max(hits, (other.cards - exposed.length) * 0.36);
                const maySpend = own && player.choose.includes(roles[0]) && !player.character.includes(roles[0]) &&
                    roles[0] !== "1_2" && hits && other.gold > 0;
                const steal = Math.min(other.gold, expected) * (maySpend ? 0.5 : 1);
                gain = steal * 2 + expected * 1.4 + Number(other.cards > 0);
                gold[role] += steal;
                break;
            }
            case "3_2": {
                gain = other.cards ? 2.8 + Math.min(2, other.cards) + shortage : 0;
                if (!own) gain += wizardExposure(ctx, seat) * 0.85;
                break;
            }
            case "3_4": {
                gain = other.cards ? 1.5 + shortage + Number(other.cards >= 3) : 0;
                if (own || other.cards > 2) break;
                // No need to guess which district the Shaman could take
                // from us. A discount is a property of the actual card
                let loss = 0;
                for (const c of player.hand) {
                    if (["secret_vault", "mirror_hall"].includes(c.type) ||
                        !api.canAddDistrict(seat.city, c.type, ctx.setup.rules)) continue;
                    const price = api.getBuildCost(seat.city, c);
                    const affordable = price <= cash + ordinary * 2;
                    const score = changedStanding(ctx, seat, [...seat.city, c], Math.max(0, cash + ordinary * 2 - price));
                    loss = Math.max(loss, (score.total - seat.points - 4) * (affordable ? 1 : 0.5));
                }
                if (loss >= 2) gain += loss * (other.cards === 1 ? 1.5 : 0.6);
                break;
            }
            case "4_1": case "4_3": gain += crown * (room.king === seat.slot ? 0.45 : 1); break;
            case "4_4": {
                // The income can be taken as cards. An affordable noble
                // district can be built before collecting and still leave
                // the regular slot for a second color
                const nobles = own ? player.hand : seat.known.map(type => ({type,
                    kind: api.districts[type].type, cost: api.districts[type].cost}));
                const available = nobles.some(c => api.hasUnlimitedColorBuild(role, c) &&
                    api.canAddDistrict(seat.city, c.type, ctx.setup.rules) &&
                    api.getBuildCost(seat.city, c) <= cash + ordinary + coins);
                if (available || coins >= 3) gain += coins * 0.35 + (available ? 1.8 : 0);
                break;
            }
            case "5_1": gain += districtCount && possibleRoles(ctx).includes("8_1") ? 1 : 0; break;
            case "6_2": {
                const prices = own ? player.hand.filter(c => api.canAddDistrict(seat.city, c.type, ctx.setup.rules))
                    .map(c => api.getBuildCost(seat.city, c)).filter(price => price <= cash + ordinary) : [];
                const paid = own ? Math.max(0, ...prices) : cards ? Math.min(4, cash + ordinary) : 0;
                gain = paid * reserve * 0.85;
                break;
            }
            case "7_1": {
                gain = 4.2 + shortage + Math.min(3, cash / 2);
                // A rich opponent can build past seven and score a third
                // district even if the first one closes the city
                if (seat.left <= 2 && cards >= 3) gain += Math.min(7, Math.max(0, cash - 4));
                break;
            }
            case "7_2": gain = 7 * reserve + shortage - (cards && cash >= 4 ? 2 : 0) -
                1.5 - (ctx.closest <= 2 ? 4 : 0); break;
            case "7_4": gain = 3.75 + shortage + Math.min(2, districtCount * 0.4); break;
            case "8_2": {
                if (districtCount && other.city.length) {
                    const exchange = publicTrade(ctx, seat);
                    // Exhibits follow the Museum. Each addition before
                    // the trade would increase the swing by two points
                    const exhibits = exchange?.receive === "museum" ? Math.min(2, other.cards) : 0;
                    gain += Math.max(2.5, (exchange?.score ?? 0) + exhibits);
                }
                break;
            }
        }
        value[role] = gain + (!own ? Math.min(2, (bias[role] ?? 0) * 0.8) : 0);
    }
    function raid(partner) {
        const extra = partner === "7_2" ? 4 : partner === "6_2" || !cards ? 0 : -2;
        const budget = cash + ordinary * 2 + extra + gold[partner] + gold["8_1"];
        let best = 0;
        for (const t of targets) {
            const funded = t.payment <= budget ? 1 : t.payment <= budget + 2 ? 0.6 : 0;
            best = Math.max(best, funded * (t.damage - t.payment * 0.5));
        }
        // The rival can build before rank eight even on an empty board
        return Math.max(best, other.cards ? 1.6 : 0);
    }
    for (const a of roles) {
        pairs[a] = {};
        for (const b of roles) {
            if (a === b) continue;
            let synergy = 0;
            const early = a < b ? a : b, late = a < b ? b : a;
            if (late === "8_1") synergy += raid(early) * 1.23;
            if (early === "1_2" && late === "3_2" && other.cards) synergy += 4;
            if (early === "1_2" && late === "8_1" && other.city.length) synergy += 1.8;
            if (early === "1_2" && late === "4_1" && seat.gold >= 5) synergy -= 1.5;
            if (early === "4_1" && late === "7_4") synergy -= 1.2;
            if (early === "2_3" && late === "7_1" && other.cards >= 2) synergy += 1.2;
            if (early === "1_3" && late === "2_3") synergy += 1.6;
            if (early === "1_3" && late === "7_1") synergy += 1.8;
            if (early === "3_4" && late === "7_1") synergy += 1;
            if (early === "2_3" && late === "8_2") synergy += 1;
            if (early === "6_2" && late === "7_1" && cards >= 2) synergy += 1.2;
            if (early === "7_2" && late === "8_1") synergy += 1.25;
            if (early === "1_2" && late === "4_1" && room.king === seat.slot) synergy += crown * 0.55;
            if (late === "8_1" && early === "1_2" && roles.includes("5_1") && other.city.length) synergy += 1.5;
            if (early === "3_2" && late === "7_2" && !other.cards) synergy -= 2;
            if (early === "1_2" && late === "7_2") synergy -= 2;
            if (cards <= 1 && !["2_3", "3_2", "3_4", "7_1", "7_2", "7_4"].includes(early) &&
                !["7_1", "7_2", "7_4"].includes(late)) synergy -= 1.4;
            // Even a second collection of coins may not reach the
            // Collector's minimum price after the earlier role builds
            if (forecast && late === "7_4" && early !== "6_2" && cash + ordinary + gold[early] < 4 &&
                !seat.city.some(c => ["laboratory", "factory", "framework"].includes(c.type))) synergy -= 4;
            pairs[a][b] = value[a] + value[b] + synergy;
        }
    }
    return {pairs, value};
}

function expectation(ctx, ranking) {
    const {me, rivals: [rival], room, player, duel} = ctx;
    const forecast = roundForecast(ctx);
    const blend = forecast?.weight ?? 0;
    const ours = pairValues(ctx, me, rival, true, forecast);
    const theirs = pairValues(ctx, rival, me, false, forecast);
    const choices = player.choose;
    const n = choices.length;
    const closing = closingPairs(ctx);
    const canProtect = closing && !ctx.setup.rules.diplomatCompleteCity;
    // A rival two spaces from completion may still act twice before
    // either of our characters. Price both sides of the first-city bonus
    const race = me.ready && rival.left === 2 && rival.cards >= 2 && !room.buildingBan &&
        rival.gold >= 4 && !ctx.final;
    const affordable = race ? player.hand.filter(card =>
        card.type !== "secret_vault" && card.type !== "mirror_hall" &&
        ctx.api.getBuildCost(me.city, card) <= me.gold + ctx.api.getResourceGold(me.city, ctx.setup.rules) &&
        ctx.api.canAddDistrict(me.city, card.type, ctx.setup.rules) &&
        ctx.api.getCityDistrictCount([...me.city, card]) >= room.citySize) : [];
    const finishers = new Set(affordable.length ? room.characterInGame.filter(id =>
        buildLimit(id) > 0 && affordable.some(c => !ctx.api.getCharacterBuildRestriction(id, c))) : []);
    const timing = 2 * Math.max(0, ctx.setup.rules.bonuses.firstCity - ctx.setup.rules.bonuses.otherCities);
    function initiative(a, b, x, y) {
        if (!finishers.size || buildLimit(x) < 1 || buildLimit(y) < 1) return 0;
        const first = finishers.has(a) && (!finishers.has(b) || a < b) ? a : finishers.has(b) ? b : null;
        const last = x > y ? x : y;
        if (!first || last < first) return -timing;
        // A Shaman before their second turn can deny a known finish
        // by returning a card of the same color
        return first === "3_4" && rival.known.length ? timing / 2 : 0;
    }
    const roles = room.characterInGame;
    const danger = forecast && roles.includes("8_2") && rival.city.length && me.city.length && me.left > 1 ?
        publicTrade(ctx, rival) : null;
    const exposure = 2 * Math.max(0, (danger?.score ?? 0) - 4);
    const possession = roles.includes("1_2");
    const attacker = possession ? "1_2" : "1_1";
    // Read our pick and ban as the other seat would. The public signal
    // uses its resources and ours, and the stage of the missing pair
    const reversed = {...ctx, rivals: [me], duel: {gold: rival.gold, cards: rival.cards, points: rival.points,
        rivalGold: me.gold, rivalCards: me.cards, rivalPoints: me.points}};
    const risk = {}, appeal = {};
    const stage = n === 5 || n === 6 ? 1 : 2;
    for (const id of roles) {
        const called = Math.min(2, duel.calls?.[id] ?? 0);
        const threat = id === "8_1" && rival.city.length ? 2 : id === "3_2" && rival.cards ? 1.5 : 0;
        const priority = id === "2_3" && rival.cards ? 1 : id === "3_2" && rival.cards ? 1.35 :
            id === "8_1" && rival.city.length ? 1 : 0;
        const evidence = Math.log(pickOdds(reversed, id, stage));
        appeal[id] = 1.4 * evidence + 0.22 * income(ctx, id) + priority + called * 1.1;
        risk[id] = 0.65 * ours.value[id] + called * 2.5 + threat;
    }
    function exposed(id, decoy) {
        if (!roles.includes(attacker) || id === attacker) return 0;
        const tilt = (appeal[id] - appeal[decoy]) * 0.7 + (risk[id] - risk[decoy]) * 0.3 / 1.3;
        const probability = 0.08 + 0.84 / (1 + Math.exp(-tilt));
        const crown = id === "4_1" || id === "4_3";
        const cost = possession && crown ? 2 : (possession ? 6 : 4) + Math.max(0, risk[id] * 0.55);
        // A credible decoy can also waste the rival's only attack
        const bluff = probability + 0.5 * (probability - 0.5);
        if (!possession) return cost * bluff;
        // Giving away a possessed turn also gives away its ability
        // Reserve half the weight for the actual danger to our hand
        const tactical = 1 / (1 + Math.exp((risk[decoy] - risk[id]) / 1.3));
        return cost * (bluff + tactical) / 2;
    }
    // A guaranteed crown changes only once. Losing the King to a spell
    // cannot stop that transfer, since it precedes the possession
    function outcome(a, b, x, y) {
        let value = ours.pairs[a][b] - theirs.pairs[x][y];
        const owns = role => a === role || b === role;
        const faces = role => x === role || y === role;
        if (room.buildingBan) {
            if (owns("8_2") && faces("5_1")) value -= ours.value["8_2"] - income(ctx, "8_2");
            if (faces("8_2") && owns("5_1")) value += theirs.value["8_2"] - income({...ctx, me: rival}, "8_2");
            if (owns("8_1") && faces("5_1")) value -= ours.pairs[a][b] - ours.value[a] - ours.value[b];
            if (faces("8_1") && owns("5_1")) value += theirs.pairs[x][y] - theirs.value[x] - theirs.value[y];
            return value;
        }
        if (owns("8_1") && faces("5_1")) value -= owns("1_2") || owns("1_1") ? 0.5 : 4;
        if (faces("8_1") && owns("5_1")) value += faces("1_2") || faces("1_1") ? 0.5 : 4;
        if (owns("8_2") && (faces("5_1") || canProtect && rival.cards && rival.gold >= 3))
            value -= Math.max(2, ours.value["8_2"] - 1);
        if (faces("8_2") && (owns("5_1") || canProtect && closing(a, b, false) > me.points))
            value += Math.max(2, theirs.value["8_2"] - 1);
        if (faces("1_2") && owns("3_2") && me.cards) value -= 2;
        if (owns("1_2") && faces("3_2") && rival.cards) value += 2;
        if (faces("1_2") && owns("5_1") && faces("8_1") && me.city.length) value -= 3;
        if (owns("1_2") && faces("5_1") && owns("8_1") && rival.city.length) value += 3;
        return value;
    }
    // One global order for both seats. A ban has no turn of its
    // own, but it changes the Witch's information about the other seat
    function leaf(a, b, ban, c, veto, d) {
        const crown = duel.first.length === 7;
        const score = crown ? outcome(a, c, b, d) : outcome(b, d, a, c);
        const delta = forecast?.evaluate(a, b, ban, c, veto, d) ?? 0;
        const estimate = (1 - blend) * score + blend * delta;
        if (!closing) return estimate + (crown ? initiative(a, c, b, d) : initiative(b, d, a, c));
        const points = crown ? closing(a, c, b === "3_4" || d === "3_4")
            : closing(b, d, a === "3_4" || c === "3_4");
        return 0.4 * estimate + points - me.points;
    }
    const without = (list, a, b) => list.filter(id => id !== a && id !== b);
    function possible(pair, fromCrown) {
        const [x, y] = pair;
        if (fromCrown && duel.certain) return [[duel.certain, 1]];
        const scale = fromCrown ? 1.45 : 2.4;
        const stage = fromCrown ? 0 : n === 2 ? 2 : 1;
        const weight = id => 0.55 * theirs.value[id] + Math.log(pickOdds(ctx, id, stage)) +
            (fromCrown && id === "1_2" ? 6 : 0);
        // A rare trade can still swing both scores. Do not rule out the
        // Diplomat on the basis of draft frequencies alone
        const trade = pair.includes("8_2") && theirs.value["8_2"] >= 6;
        const floor = trade ? 0.2 : 0.06;
        const p = floor + (1 - 2 * floor) / (1 + Math.exp((weight(y) - weight(x)) / scale));
        if (exposure && pair.includes("8_2")) {
            const risk = Math.min(0.85, 0.3 + exposure / 16);
            const q = x === "8_2" ? Math.max(risk, p) : Math.min(1 - risk, p);
            return [[x, q], [y, 1 - q]];
        }
        return [[x, p], [y, 1 - p]];
    }
    // Pick and ban must be the same across the two possible hidden
    // assignments. The last chooser can react to the actual pair
    function passTwo(a, b, ban, pool, earlier, removed) {
        const [x, y] = without(pool, b, ban);
        let total = 0, worst = Infinity;
        for (const [other, p] of earlier) {
            const veto = other === removed[0] ? removed[1] : removed[0];
            const value = last => leaf(a, other, veto, b, ban, last);
            const left = value(x), right = value(y);
            worst = Math.min(worst, left, right);
            const attack = other === attacker ? 1 : x === attacker || y === attacker ? 0.8 : 0;
            total += p * (average([left, right], 1.1, -1) - attack * exposed(b, ban) * (1 - blend));
        }
        // The missing Bishop can be a deliberate counterpick. Keep
        // one reply for both hidden orders even against the worst case
        return room.buildingBan ? 0.8 * worst + 0.2 * total : total;
    }
    function pickTwo(a, pool, earlier, fixed, removed) {
        const values = [];
        for (const b of pool) {
            if (fixed && fixed !== b) continue;
            for (const ban of pool) if (ban !== b) values.push(passTwo(a, b, ban, pool, earlier, removed));
        }
        return Math.max(...values);
    }
    const knownNoble = rival.known.some(type => ctx.api.districts[type].type === 4 &&
        ctx.api.canAddDistrict(rival.city, type, ctx.setup.rules));
    // If a single demolition removes several bonuses, leaving the
    // Warlord in the four-card offer can cost more than the crown
    const exposedBonus = bonusAtRisk(ctx, rival);
    // The crown may already hold the Spy. A rich rival can use a
    // second pick on the Architect to build three more districts even if the first
    // card went through a warrant. Duplicate openings can be risk-free
    const exposedArchitect = n === 5 || n === 6 ? rival.known.filter(type =>
        ctx.api.canAddDistrict(rival.city, type, ctx.setup.rules) &&
        !ctx.api.canAddDistrict(me.city, type, ctx.setup.rules,
            {ignoreLimit: ctx.setup.rules.magistrateOverLimit})).length : 0;
    const trade = (n === 5 || n === 6) && choices.includes("8_2") && me.city.length && rival.city.length
        ? publicTrade(ctx, rival) : null;
    // The Witch can steal the King's turn but not the crown. A ban
    // denies income this round and still leaves first choice with her
    function possessionRisk(role, ban, four) {
        if (role === "4_1") return me.ready || rival.ready ? 0 : -4.6 * ctx.incomeWeight;
        const calls = duel.spells ?? {};
        const repeats = id => Math.min(3, calls[id] ?? 0);
        const predictable = 0.3 * (repeats(role) - 0.35 * repeats(ban));
        const passed = four.includes("4_1") ? Math.min(3, rival.counts[4] + (duel.frequency?.["4_1"] ?? 0)) : 0;
        const early = role === "2_2" || role === "3_2";
        const pattern = early ? Math.min(2, repeats("2_2") + repeats("3_2")) : 0;
        const read = pattern + (role === "2_2" && repeats(role) ? Math.min(2, me.gold / 3) : 0);
        return passed + read + predictable;
    }
    function passFour(a, ban, pool, earlier) {
        const four = without(pool, a, ban);
        // Seeing the same two cards cannot reveal which of the other
        // two was kept. Commit to a single response for that observation,
        // across both possible opening roles and both orders of removal
        const answers = [];
        for (let i = 0; i < 3; i++) for (let j = i + 1; j < 4; j++) {
            const x = four[i], y = four[j];
            const [left, right] = without(four, x, y);
            const leftWeight = pickOdds(ctx, x, 2);
            const probability = leftWeight / (leftWeight + pickOdds(ctx, y, 2));
            const score = (id, other, role) => leaf(other, a, ban, role, role === x ? y : x, id);
            // Keep the two conditional payoffs. The choice is made
            // once per visible pair, never once per hidden assignment
            const options = [left, right].map(id => {
                const payoffs = earlier.map(([other]) => [score(id, other, x), score(id, other, y)]);
                const expected = earlier.reduce((sum, [, p], index) => {
                    const [first, second] = payoffs[index];
                    return sum + p * (probability * first + (1 - probability) * second);
                }, 0);
                return {expected, payoffs};
            });
            answers.push((options[0].expected >= options[1].expected ? options[0] : options[1]).payoffs);
        }
        const prior = [];
        for (const [i, [other, p]] of earlier.entries()) {
            const replies = answers.flatMap(payoffs => payoffs[i]);
            const windfall = four.includes("4_4") && (rival.counts[4] >= 2 || knownNoble)
                ? ctx.api.getColorIncome(rival.city, 4) + 2 : 0;
            const shield = a === "5_1" && other === "1_2" && me.city.length && four.includes("8_1")
                ? Math.min(6, rival.gold + income({...ctx, me: rival}, "8_1")) : 0;
            const risky = a === "8_1" && other === attacker && !me.ready;
            const riskOfRaid = risky ? (possession ? 4 : 2.5) : 0;
            const attack = other === attacker ? exposed(a, ban) * 0.65 + riskOfRaid : 0;
            const vulnerable = four.includes("8_1") && (a !== "5_1" || other === attacker);
            const rush = four.includes("7_1") && rival.left <= 4 && rival.cards >= 2 && rival.gold >= 4
                ? Math.min(7, rival.gold - 3 + exposedArchitect * 2 + Number(other === "2_3")) : 0;
            const swing = !canProtect && four.includes("8_2") && a !== "5_1" && trade && rival.left <= 3
                ? Math.max(0, trade.score - 3) : 0;
            const loss = vulnerable ? exposedBonus : 0;
            const reply = average(replies, 1.25, -1);
            if (room.buildingBan) {
                prior.push(p * (reply - attack));
                continue;
            }
            if (!forecast) {
                prior.push(p * (reply - attack - shield - windfall - Math.max(rush, swing) - loss));
                continue;
            }
            // A missing Diplomat can already be the crown's pick.
            // Passing the Bishop lets the rival deny our only shield
            const open = a !== "5_1" && other === "8_2";
            const unguarded = open ? (four.includes("5_1") ? 0.7 : 1) : 0;
            const witchRisk = other === "1_2" ? possessionRisk(a, ban, four) : 0;
            // A possessed Bishop loses the protection before rank eight
            // Keep that concrete cost even if most simulated spells miss
            const tactical = attack + windfall + Math.max(rush, swing) + loss;
            prior.push(p * (reply - witchRisk - shield - exposure * unguarded - (1 - blend) * tactical));
        }
        return prior.reduce((sum, x) => sum + x, 0);
    }
    function opening(a) {
        const remaining = without(choices, a);
        let sum = 0, mass = 0, worst = Infinity;
        for (const [i, x] of remaining.entries()) for (const y of remaining.slice(i + 1)) {
            const earlier = possible([x, y], false);
            const score = pickTwo(a, without(remaining, x, y), earlier, null, [x, y]);
            worst = Math.min(worst, score);
            const likely = Math.exp(Math.max(theirs.value[x] + ours.value[y] * 0.55,
                theirs.value[y] + ours.value[x] * 0.55) / 2);
            sum += score * likely;
            mass += likely;
        }
        return room.buildingBan ? 0.75 * worst + 0.25 * sum / mass : sum / mass;
    }
    const [first, second] = player.character;
    const missing = roles.filter(id => !duel.first.includes(id));
    const lost = duel.first.filter(id => id !== first && !duel.second?.includes(id));
    if ((n === 6 || n === 5 || n === 2) && missing.length !== 2 ||
        (n === 4 || n === 3) && lost.length !== 2 || n === 2 && (!lost.includes(duel.ban) || lost.length !== 3)) return;
    const earlier = n === 7 ? [] : possible(n === 4 || n === 3 ? lost : missing, n !== 4 && n !== 3);
    for (const item of ranking) {
        const id = item.role;
        let value;
        if (n === 7) value = opening(id);
        if (n === 6) value = Math.max(...without(choices, id).map(ban => passFour(id, ban, choices, earlier)));
        if (n === 5) value = passFour(first, id, [first, ...choices], earlier);
        if (n === 4) value = pickTwo(first, choices, earlier, id, lost);
        if (n === 3) value = passTwo(first, second, id, [second, ...choices], earlier, lost);
        if (n === 2) {
            const late = possible(without(lost, duel.ban), false);
            value = 0;
            for (const [x, p] of earlier) for (const [y, q] of late) {
                const veto = lost.find(r => r !== duel.ban && r !== y);
                value += p * q * leaf(x, first, duel.ban, y, veto, id);
            }
        }
        item.tree = value;
        if (closing && n === 2) item.knownFinish = closing(first, id, false);
    }
}

// From an empty hand the Architect can complete two districts before
// rank eight. The ordinary plan sees the cards only as future resources
function drawnFinish(ctx, ranking) {
    const {player, me, rivals: [rival], setup, api} = ctx;
    if (me.cards || me.left !== 2 || !rival.ready || player.action !== "choose") return;
    const architect = ranking.find(r => r.role === "7_1");
    if (!architect) return;
    const partner = player.character[0];
    const coins = api.getResourceGold(me.city, setup.rules);
    const samples = replyHands(ctx, me, 48);
    const now = finishingReply(ctx, me, "7_1", samples, me.gold);
    const saved = finishingReply(ctx, me, "7_1", samples, me.gold + coins);
    // Before the second pick, allow for an earlier partner spending
    // their ordinary resource on gold, or being unable to save it
    const share = partner ? Number(partner < "7_1") : 0.5;
    const finish = now.finish + share * (saved.finish - now.finish);
    const gain = now.gain + share * (saved.gain - now.gain);
    architect.drawnFinish = {finish, gain};
    architect.score += 10 * finish + Math.max(0, gain - architect.ability);
    const diplomat = ranking.find(r => r.role === "8_2");
    if (diplomat?.exchange && !setup.rules.diplomatCompleteCity && rival.cards && player.choose.length > 2) {
        // Both opposing ranks act before the Diplomat. Passing the
        // Architect lets them keep gold from the earlier resource too
        const savedGold = api.getResourceGold(rival.city, setup.rules);
        const reply = finishingReply(ctx, rival, "7_1", replyHands(ctx, rival, 48), rival.gold + savedGold);
        const risk = Math.max(0, reply.finish - (diplomat.exchange.closesFirst ?? 0));
        diplomat.score -= risk * Math.max(0, diplomat.exchange.points + diplomat.exchange.damage);
    }
    return Math.max(...ranking.map(item => item.score));
}

// Keep the concrete own-hand search for affordability, finish order
// and unusual powers. Only a real duel offer admits this draft tree
export function duelDraft(ctx, ranking) {
    const {player} = ctx;
    const n = player.choose.length;
    const ban = ctx.room.buildingBan && ctx.players === 2 && ctx.duel?.first &&
        ctx.room.characterInGame.length === 8 && ["8_1", "8_2"].includes(ctx.room.characterInGame[7]) &&
        !ctx.room.characterInGame.includes("1_4") && !ctx.setup.districts.unique.theater;
    if ((!ban && !contestedDraft(ctx)) ||
        player.character.length !== (n >= 6 ? 0 : n === 3 ? 2 : 1) || n < 2 || n > 7) return;
    expectation(ctx, ranking);
    if (!ranking.every(r => Number.isFinite(r.tree))) return;
    if (ban) {
        for (const item of ranking) item.score = item.tree;
        ranking.sort((a, b) => b.score - a.score);
        return;
    }
    const discard = player.action === "discard";
    const late = ctx.closest <= 1;
    const top = drawnFinish(ctx, ranking) ?? ranking[0].score;
    for (const item of ranking) {
        const gap = Math.min(0, item.score - top);
        const own = discard ? 0.04 : item.knownFinish ? 0.1 : late ? 0.8 : 0.42;
        item.score = (discard ? 1.3 : late ? 0.7 : 1.4) * item.tree +
            own * Math.max(discard ? -7 : -12, gap);
        if (discard && item.role === "2_3" && ctx.me.cards >= 2) item.score += 1.3;
        if (!discard && item.role === "7_2" && ctx.closest > 2) item.score += 1.2;
    }
    ranking.sort((a, b) => Number(!!b.safeFinish) - Number(!!a.safeFinish) ||
        Number(!!b.safeSearch) - Number(!!a.safeSearch) ||
        (ctx.weights.safety && Number(a.risk > 0) - Number(b.risk > 0)) || b.score - a.score);
    // Break close calls privately, without consuming engine randomness
    const [best, alternative] = ranking;
    if (!late && !ctx.weights.safety && !best.safeFinish && !best.safeSearch && player.hand.length &&
        privateDraw(ctx) < 0.35 * Math.max(0, 1 - (best.score - alternative.score) / 1.5))
        ranking.splice(0, 2, alternative, best);
}

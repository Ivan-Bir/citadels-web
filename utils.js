const setup = typeof module === "object" ? require("./public/setup") : globalThis.CitadelsSetup;
const districts = setup.districts;

const shuffleWith = (array, random) => {
    for (let i = array.length - 1; i > 0; i--) {
        let j = Math.floor(random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
};

const shuffle = array => shuffleWith(array, Math.random);

const createDeck = (players, districtsFilter, basicCounts) => {
    const selected = setup.normalizeUniqueDistricts(districtsFilter, players);
    const counts = setup.normalizeBasicCounts(basicCounts);
    const deck = [];
    Object.keys(districts).forEach(key => {
        const district = districts[key];
        const quantity = district.type === 9 ? (selected[key] || 0) : counts[key];
        for (let i = 0; i < quantity; i++)
            deck.push({type: key, cost: district.cost, kind: district.type});
    });
    return shuffle(deck);
};

const getUniqueDistricts = () => setup.uniqueIds.slice();

// The discard source decides whether the permanent build discount survives
const clearDistrictPlayState = card => {
    delete card.wizard;
    delete card.instanceId;
    delete card.actionsUsed;
    delete card.judicialUsed;
    delete card.decoration;
    delete card.wineAge;
    delete card.poorHouseGold;
    delete card.catacombsGold;
};

// Consume the source array and keep the same physical cards
const discardDistrictCards = (state, cards) => {
    cards.forEach(clearDistrictPlayState);
    state.districtDiscard.push(...cards.splice(0));
};

const drawDistrictCards = (state, count, random = Math.random) => {
    if (!Number.isSafeInteger(count) || count < 0)
        throw new Error("Неверное количество карт для добора.");
    const drawn = [];
    while (drawn.length < count) {
        if (!state.districtDeck.length) {
            if (!state.districtDiscard.length) break;
            state.districtDeck.push(...shuffleWith(state.districtDiscard.splice(0), random));
        }
        drawn.push(...state.districtDeck.splice(0, count - drawn.length));
    }
    return drawn;
};

const drawCollectorCards = (state, basis, {specialOnly = false, random = Math.random} = {}) => {
    const missing = new Set([4, 5, 6, 8, 9]);
    for (const card of basis) missing.delete(setup.getDistrictType(card));
    const drawn = [];
    const searchDeck = () => {
        const missingBeforeSearch = new Set(missing);
        while (drawn.length < 2) {
            let index = state.districtDeck.findIndex(card => {
                const kind = setup.getDistrictType(card);
                if (specialOnly) return kind === 9;
                if (missing.size) return missing.has(kind);
                return !drawn.length || kind !== setup.getDistrictType(drawn[0]);
            });
            // Exhaust suitable cards from this deck before shuffling the discard.
            if (index < 0 && !specialOnly) index = state.districtDeck.findIndex(card => !missing.size || missingBeforeSearch.has(setup.getDistrictType(card)));
            if (index < 0) break;
            const [card] = state.districtDeck.splice(index, 1);
            drawn.push(card);
            missing.delete(setup.getDistrictType(card));
        }
    };
    searchDeck();
    if (drawn.length < 2 && state.districtDiscard.length) {
        state.districtDeck.push(...shuffleWith(state.districtDiscard.splice(0), random));
        searchDeck();
    }
    return drawn;
};

const pickBalancedHands = (deck, players, starting, firstCrownIndex) => {
    const byKind = {};
    for (const card of deck) (byKind[card.kind] ||= []).push(card);
    const counts = Object.fromEntries(Object.entries(byKind).map(([kind, pile]) => [kind, pile.length]));
    const plan = setup.getBalancedStartingPlan(counts, players, starting, firstCrownIndex, shuffle);
    if (!plan) throw new Error(setup.balancedDealError);
    Object.values(byKind).forEach(shuffle);
    return plan.map(quotas => {
        const hand = [];
        for (const [kind, count] of Object.entries(quotas)) {
            for (let i = 0; i < count; i++) hand.push(byKind[kind].pop());
        }
        return shuffle(hand);
    });
};

const dealStartingHands = (deck, players, starting, firstCrownIndex = 0) => {
    starting = setup.normalizeStarting(starting);
    const {handSize, minUnique, exactUnique, firstCrownReduction} = starting;
    if (!Number.isInteger(players) || players < 2 || players > 8)
        throw new Error("Для раздачи нужно от 2 до 8 игроков.");
    if (!Number.isInteger(firstCrownIndex) || firstCrownIndex < 0 || firstCrownIndex >= players)
        throw new Error("Неверный индекс первого владельца короны.");
    const required = setup.getStartingRequirements(starting, players);
    const specials = deck.filter(card => card.kind === 9);
    if (required.cards > deck.length || required.unique > specials.length)
        throw new Error("Недостаточно карт для стартовой раздачи.");
    if (exactUnique && required.basic > deck.length - specials.length)
        throw new Error("Недостаточно базовых кварталов для фиксированного числа особых.");
    let hands;
    if (starting.balanced) {
        hands = pickBalancedHands(deck, players, starting, firstCrownIndex);
    } else {
        shuffle(specials);
        hands = Array.from({length: players}, () => specials.splice(0, minUnique));
        const guaranteed = new Set(hands.flat());
        const remaining = deck.filter(card => !guaranteed.has(card) && (!exactUnique || card.kind !== 9));
        hands.forEach((hand, index) => {
            const size = handSize - (index === firstCrownIndex ? firstCrownReduction.cards : 0);
            hand.push(...remaining.splice(0, size - minUnique));
            shuffle(hand);
        });
    }
    const reserved = new Set(hands.flat());
    for (let i = deck.length - 1; i >= 0; i--)
        if (reserved.has(deck[i])) deck.splice(i, 1);
    return hands;
};

// Only server-generated discards belong here; manual duel discards stay unrestricted.
const takeRandomCharacters = (deck, count, excluded = [], protectCrown = false, random = Math.random) => {
    if (!Number.isSafeInteger(count) || count < 0)
        throw new Error("Неверное количество случайно сбрасываемых персонажей.");
    const candidates = deck.filter(id => !excluded.includes(id) && (!protectCrown || !id.startsWith("4_")));
    if (candidates.length < count)
        throw new Error("Недостаточно персонажей для случайного сброса без повторений.");
    const selected = shuffleWith(candidates, random).slice(0, count);
    selected.forEach(id => deck.splice(deck.indexOf(id), 1));
    return selected;
};

const utils = {districts, shuffle, createDeck, getUniqueDistricts,
    clearDistrictPlayState, discardDistrictCards, drawDistrictCards, drawCollectorCards, dealStartingHands, takeRandomCharacters};

if (typeof module === "object") module.exports = utils;
else globalThis.CitadelsUtils = utils;

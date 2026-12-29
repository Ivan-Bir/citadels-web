import {canAdd} from "./position.mjs";

// Net value of a normal build, in the same units as the planner. Leave room
// for one tax payment where the next tier is a more expensive six.
const values = {
    gold_mine: 9.75,
    laboratory: 9.5,
    poor_house: 9.25,
    framework: 9,
    // The first useful Fountain discount adds one more in the build plan
    masons_guild: 8.5,
    colorSix: 8.25,
    catacombs: 8,
    forgery: 8,
    school_of_magic: 7.25,
    artisans_court: 7,
    factory: 6.75,
    great_wall: 6,
    observatory: 5.75,
    library: 5,
    necropolis: 4.75,
    den_of_thieves: 4.5
};

export function cheapReplacement(card) {
    return card.cost + Number(card.decoration || 0) <= 2;
}

// Keep one usable copy when a card is only weak because of a duplicate.
export function weakCards(ctx, hand, city, role) {
    const kept = [...city];
    const weak = new Set();
    hand.forEach((card, index) => {
        if (card.type === "secret_vault") return;
        const playable = canAdd(ctx, card, role, kept);
        if (!playable || (card.cost <= 2 && ctx.api.getDistrictType(card) !== 9)) weak.add(index);
        if (playable) kept.push(card);
    });
    return weak;
}

// A copy earns the target's opening value only when the printed cost is six.
// Never apply an opening rank to a closing build or to the actual score.
export function openingValue(ctx, original, card, {sacrifice, weakCount = 0} = {}) {
    const {room, setup, api} = ctx;
    if (ctx.final || !(room.roundNumber >= 1 && room.roundNumber <= 3)) return;
    if (original !== card && card.cost !== 6) return;
    if (card.type === "poor_house") {
        const remaining = api.getPoorHouseGold(card);
        return remaining ? values.poor_house * (0.5 + 0.5 * remaining / api.poorHouseCapacity) : undefined;
    }
    if (card.type === "catacombs") {
        const remaining = api.getCatacombsGold(card);
        return remaining ? values.catacombs * remaining / api.catacombsCapacity : undefined;
    }
    if (card.cost === 6 && [4, 5, 6, 8].includes(api.getDistrictType(card))) {
        if (card.type === "exchange" && setup.characters.includes("6_2")) return;
        return values.colorSix;
    }
    if (card.type === "necropolis" && !(sacrifice && cheapReplacement(sacrifice))) return;
    if (card.type === "den_of_thieves" && (original !== card || weakCount < 3)) return;
    return values[card.type];
}

export function openingAdjustment(ctx, preferred, ordinary) {
    return preferred == null ? 0 : (preferred - ordinary) * ctx.weights.openingPriority * ctx.incomeWeight;
}

// Includes the four colored sixes except Exchange with the Alchemist.
// Framework cannot replace itself. The fifth special in the list is the Smithy.
export function priorityUpgrade(ctx, opening) {
    return opening >= values.forgery && ctx.weights.openingPriority > 0;
}

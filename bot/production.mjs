// A preference for future resources, separate from actual income and score.
const sources = {
    gold_mine: 1.7, laboratory: 1.5, school_of_magic: 1.6, forgery: 1.25, library: 1.35,
    factory: 1.1, observatory: 0.7, flea_market: 0.6, divination_tower: 0.5,
    poor_house: 1.2, artisans_court: 0.75, park: 1.1, architects_workshop: 0.5
};

export function isResourceDistrict(type) {
    return Object.hasOwn(sources, type);
}

export function production(ctx, city, card, remaining) {
    const {api, setup, competitive} = ctx;
    const color = api.getDistrictType(card);
    if ([4, 5, 6, 8].includes(color) && setup.characters[color - 1] !== "6_2") {
        const focus = api.getColorIncome(city, color) > api.getDistrictIncome(card, color);
        return api.getDistrictIncome(card, color) * (competitive.includes(color) ? 0.35 : focus ? 1.1 : 0.75);
    }
    if (card.type === "park" && remaining > 1) return 0.35;
    if (card.type === "laboratory" && !remaining) return 0.65;
    return sources[card.type] ?? 0;
}

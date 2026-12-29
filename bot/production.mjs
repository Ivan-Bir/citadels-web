// A preference for future resources, separate from actual income and score.
const sources = {
    gold_mine: 1.7, laboratory: 1.5, school_of_magic: 1.6, forgery: 1.25, library: 1.35,
    factory: 1.1, observatory: 0.7, flea_market: 0.6, divination_tower: 0.5,
    poor_house: 1.2, artisans_court: 0.75, park: 1.1, architects_workshop: 0.5,
    catacombs: 1.5, masons_guild: 1.5, money_changers: 1
};

export function isResourceDistrict(type) {
    return Object.hasOwn(sources, type);
}

// A future character starts a new turn, even for the same seat
export function availableCatacombs(api, city, turnId) {
    return city.filter(card => card.type === "catacombs" && api.getCatacombsGold(card) > 0 &&
        (turnId == null || card.actionsUsed?.catacombs !== turnId));
}

// A Theater already in the city earns the next exchange. Its printed
// points still count when there is unlikely to be another draft
export function theaterValue(ctx, city) {
    return !ctx.final && ctx.closest > 1 && ctx.api.getCityDistrictCount(city) < ctx.room.citySize &&
        ctx.api.countDistricts(city, "theater") === 1 ? 5 : 0;
}

// Only the owner knows which cards would benefit. Each Fountain samples
// the entire remaining hand, independently and with replacement
export function fountainSavings(ctx, city, hand) {
    const {api, setup} = ctx;
    if (!hand.length || ctx.final || api.getCityDistrictCount(city) >= ctx.room.citySize) return 0;
    const copies = api.countDistricts(city, "masons_guild");
    if (!copies) return 0;
    const quarry = !!api.countDistricts(city, "quarry");
    const chance = 1 / hand.length;
    let saving = 0;
    for (const card of hand) {
        const cost = api.getBuildCost(city, card);
        if (!cost || card.type === "secret_vault" ||
            !api.canAddDistrict(city, card.type, setup.rules, {ignoreLimit: quarry})) continue;
        // E[min(cost, hits)] with hits distributed as Binomial(copies, chance)
        if (cost >= copies || chance === 1) {
            saving += Math.min(cost, copies * chance);
            continue;
        }
        let mass = (1 - chance) ** copies, more = 1;
        for (let hits = 0; hits < cost; hits++) {
            more -= mass;
            saving += more;
            mass *= (copies - hits) / (hits + 1) * chance / (1 - chance);
        }
    }
    return saving;
}

// Price flexible income only where it gives this city a real choice
export function philharmonicValue({api, setup}, city) {
    if (api.countDistricts(city, "money_changers") !== 1) return 0;
    let value = 0;
    for (const role of setup.characters) {
        if (!api.hasColorIncome(role) || role === "4_4" || role === "5_2") continue;
        const amount = api.getCharacterIncome(city, role);
        value += Math.min(3, amount) * (["4_3", "5_3", "5_4"].includes(role) ? 0.6 : 0.35);
    }
    return Math.min(2, value);
}

export function production(ctx, city, card, remaining) {
    const {api, setup, competitive} = ctx;
    const color = api.getDistrictType(card);
    if ([4, 5, 6, 8].includes(color) && setup.characters[color - 1] !== "6_2") {
        const focus = api.getColorIncome(city, color) > api.getDistrictIncome(card, color);
        return api.getDistrictIncome(card, color) * (competitive.includes(color) ? 0.35 : focus ? 1.1 : 0.75);
    }
    if (card.type === "poor_house") {
        // Later payments require several separate turns ending at zero
        const used = 1 - api.getPoorHouseGold(card) / api.poorHouseCapacity;
        return sources.poor_house * (1 - used * used);
    }
    if (card.type === "catacombs") return sources.catacombs * api.getCatacombsGold(card) / api.catacombsCapacity;
    if (card.type === "money_changers") {
        const flexibility = philharmonicValue(ctx, city);
        // A short hand makes converting established income to draws useful
        const short = remaining < Math.max(0, (ctx.room?.citySize ?? 7) - api.getCityDistrictCount(city));
        return flexibility * (city.length < 3 ? 0.5 : short ? 1.5 : 1);
    }
    if (card.type === "masons_guild") return remaining ? sources.masons_guild : 0;
    if (card.type === "park" && remaining > 1) return 0.35;
    if (card.type === "laboratory" && !remaining) return 0.65;
    return sources[card.type] ?? 0;
}

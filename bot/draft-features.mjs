import {bits} from "./network.mjs";

const landmarks = ["poor_house", "catacombs", "gold_mine", "laboratory", "library", "framework", "arsenal",
    "great_wall", "map_room", "imperial_treasury", "masons_guild", "flea_market", "factory", "park", "forgery",
    "memorial", "keep", "museum"];

// Public only. The same function describes either seat
export function town(api, seat) {
    const {city, gold, cards, points, left} = seat;
    const exposed = city.filter((c, i) => !api.getKeepProtection(city, i)).map(c => c.cost + Number(c.decoration || 0));
    const wall = api.getGreatWallCount(city);
    return [
        (left - 3) / 3, Number(left === 1), Number(left === 2), (points - 12) / 15,
        Math.min(12, gold) / 5, Number(!gold), Number(gold >= 4), Math.min(9, cards) / 4, Number(!cards), Number(cards === 1),
        ...[4, 5, 6, 8].map(c => api.getColorIncome(city, c) / 2), api.countDistricts(city, "school_of_magic"),
        Math.min(6, ...exposed) / 5, Math.max(0, ...exposed) / 5, Number(exposed.some(c => c <= 3)),
        Number(exposed.some(c => c === 1) && !wall), ...landmarks.map(t => Number(city.some(c => c.type === t)))
    ];
}

export function draftBoard({api, setup, room}, actor, other, crown) {
    return [Number(room.roundNumber === 1), Math.min(9, room.roundNumber) / 6, Number(!!room.buildingBan),
        Number(crown), (room.tax ?? 0) / 5, Number(setup.starting.exactUnique),
        Number(setup.rules.preventRepeatedRandomDiscard),
        ...room.characterInGame.flatMap(role => [1, 2, 3, 4].map(v => Number(+role[2] === v))),
        (actor.points - other.points) / 9, (actor.left - other.left) / 3, Number(actor.left < other.left),
        ...town(api, actor), ...town(api, other)];
}

export function choiceFeatures(n, pool, first, opener, second = 0, ban = 0) {
    return [...bits(1 << (n - 1)), ...bits(pool), ...bits(first), ...bits(opener), ...bits(second), ...bits(ban)];
}

export function pairFeatures(roles, a, b) {
    const ours = bits(a), theirs = bits(b);
    const protect = Number(roles[4] === "5_1");
    return [...ours, ...theirs, ...ours.map((v, i) => v - theirs[i]),
        Number(!!(a & 128) && !!(b & 16)) * protect, Number(!!(b & 128) && !!(a & 16)) * protect,
        ...[1, 2, 3, 4, 5, 6, 7].map(n => Number((a & ((1 << n) - 1)) > 0) - Number((b & ((1 << n) - 1)) > 0))];
}

// Added only when evaluating our own move. No opponent prediction sees
// this vector, including when the bot was present at the previous draft
export function privateCards(api, setup, seat, hand) {
    const {city, gold} = seat;
    const budget = gold + api.getResourceGold(city, setup.rules);
    const ignoreLimit = !!api.countDistricts(city, "quarry");
    const playable = hand.filter(card => card.type !== "secret_vault" &&
        api.canAddDistrict(city, card.type, setup.rules, {ignoreLimit}));
    const amounts = playable.map(c => api.getBuildCost(city, c));
    const hits = [4, 5, 6, 8, 9].map(k => hand.filter(c => api.getDistrictType(c) === k).length);
    const names = ["gold_mine", "poor_house", "framework", "laboratory", "forgery", "dragon_gate", "mirror_hall",
        "arsenal", "stable", "judicial_chamber", "flea_market", "old_chest", "catacombs", "masons_guild",
        "den_of_thieves", "secret_vault"];
    return [Math.min(6, ...amounts) / 6, Math.max(0, ...amounts) / 6, Math.max(0, ...amounts.filter(c => c <= budget)) / 6,
        Math.max(0, ...amounts.filter(c => c <= budget + 2)) / 6, amounts.filter(c => c <= budget).length / 3,
        amounts.filter(c => c <= budget + 2).length / 3, Number(!amounts.some(c => c <= budget)),
        Number(!amounts.some(c => c <= budget + 2)), Math.max(0, ...hits) / 3, ...hits.map(n => n / 2),
        ...names.map(t => Number(playable.some(c => c.type === t)))];
}

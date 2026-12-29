const flags = Array.from({ length: 9 }, (_, j) => j + 1);
const norm = (x, d = 1) => Math.min(1.8, Math.max(-1.8, (x || 0) / d));
const utilities = {
    poor_house: 3,
    catacombs: 2,
    masons_guild: 2.5,
    library: 1.5,
    park: 1.5,
    laboratory: 2.5,
    gold_mine: 4,
    school_of_magic: 2.3,
    framework: 2.5,
    factory: 1.8,
    memorial: 0.8,
    arsenal: 0.7,
    stable: 2,
    imperial_treasury: 2.5,
};
export function liquidity(api, setup, me, rivals, hand, r) {
    const { role, round, plans, choice, final, marked, witch, warrant, share, foes, stats, earnings, extra, action } =
        r;
    const { gold, cards, city, left, points } = me;
    const close = Math.min(...rivals.map((p) => p.left)),
        top = Math.max(...rivals.map((p) => p.points));
    const soon = Math.min(left, close);
    const cap = gold + earnings + extra;
    const costs = hand
        .map((c) => api.getBuildCost(city, c))
        .filter((v, i) => api.canAddDistrict(city, hand[i].type, setup.rules, { ignoreLimit: role === "3_2" }));
    const values = plans.map((row) => {
        if (!row) return Array(11).fill(0);
        const [builds, score, priority, reserve, bonus, wins] = row;
        return [
            1,
            builds.length / 2,
            (score - points) / 6,
            norm(priority, 7),
            norm(reserve, 4),
            bonus,
            wins,
            builds.reduce((s, t) => s + api.districts[t].cost, 0) / 6,
            builds.reduce((s, t) => s + (utilities[t] || 0), 0) / 4,
            Number(builds.includes("poor_house") || builds.includes("park")),
            Math.max(0, cards - builds.length) / 3,
        ];
    });
    const handSize = costs.length;
    return [
        ...values.flat(),
        ...values[0].map((a, j) => values[1][j] - a),
        +!!final,
        +!!marked,
        +!!witch,
        +!!warrant,
        +!!share,
        foes.reduce((a, b) => a + b, 0) / 4,
        Number(choice === "coins"),
        stats[0] / 4,
        stats[1] / 4,
        stats[2],
        stats[3],
        stats[5],
        stats[6],
        norm(gold, 5),
        norm(cards, 4),
        norm(handSize, 3),
        norm(cap, 5),
        norm(earnings, 3),
        norm(extra, 2),
        +(cap === 0),
        +(cap === 1),
        +(cap === 2),
        +(cap >= 4),
        +(cap >= 6),
        +!cards,
        +(cards === 1),
        +(cards === 2),
        ...[0, 1, 2, 3, 4, 5].map((d) => norm(costs.filter((c) => c <= d + 1).length, 3)),
        ...[0, 1, 2, 3, 4].flatMap((d) => {
            const playable = costs.filter((c) => c <= cap + d);
            return [+!!playable.length, norm(playable.length, 2), Math.max(0, ...playable) / 6];
        }),
        Math.min(6, ...costs) / 6,
        Math.max(0, ...costs) / 6,
        norm(points - top, 7),
        +(points >= top),
        norm(left, 5),
        norm(close, 5),
        +(soon === 1),
        +(close === 1),
        +(left === 1),
        +(left === 2),
        +(round === 1),
        ...[
            "park",
            "poor_house",
            "masons_guild",
            "catacombs",
            "library",
            "gold_mine",
            "framework",
            "laboratory",
            "imperial_treasury",
            "map_room",
            "museum",
            "forgery",
            "observatory",
            "flea_market",
            "money_changers",
        ].map((t) => +!!city.some((c) => c.type === t)),
        ...["3_1", "3_2", "1_1", "1_3", "2_2", "2_3", "6_4", "7_1", "8_1", "8_2", "8_3", "9_3"].map((id) =>
            Number(setup.characters.includes(id))
        ),
        ...flags.flatMap((j) => [1, 2, 3, 4].map((k) => Number(role === j + "_" + k))),
        ...[
            "wizard-player-action",
            "magician-action",
            "seer-action",
            "navigator-action",
            "warlord-action",
            "marshal-action",
            "diplomat-action",
            "scholar-action",
            "emperor-action",
            "collector-search",
            "spy-action",
            "witch-action",
        ].map((id) => +(action === id)),
    ];
}

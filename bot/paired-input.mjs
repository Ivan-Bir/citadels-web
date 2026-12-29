const flag = (n, id) => Number(n === id);
const bounded = (x, n = 1) => Math.max(-1.6, Math.min(1.6, (x || 0) / n));
const flags = Array.from({ length: 9 }, (_, j) => j);
const utility = {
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
export function features(api, setup, me, rivals, hand, position, round, ban, face, tax, offer, option) {
    const [
        role,
        builds,
        resource,
        score,
        draft,
        ability,
        risk,
        resources,
        draw,
        race,
        finish,
        q,
        hit,
        fee,
        adv,
        extra,
        pressure,
        assassination,
        damage,
        chance,
        safe,
        safeSearch,
    ] = option;
    const rank = +role[0],
        roles = setup.characters;
    const active = (r) => roles[r - 1] && !face.includes(roles[r - 1]);
    const visible = (r) => (!active(r) ? 0 : offer.includes(roles[r - 1]) ? 1 : -1);
    const yes = (id) => (active(+id[0]) && roles[+id[0] - 1] === id ? 1 : 0);
    const type = flags.flatMap((i) => [1, 2, 3, 4].map((k) => flag(role, i + 1 + "_" + k)));
    const self = me.points,
        top = Math.max(...rivals.map((p) => p.points)),
        gap = self - top;
    const left = me.left,
        threat = Math.min(...rivals.map((p) => p.left)),
        soon = Math.min(left, threat);
    const lead = bounded(gap, 7);
    const biggest = Math.max(...rivals.map((p) => p.cards)),
        min = Math.min(...rivals.map((p) => p.cards));
    const rich = Math.max(...rivals.map((p) => p.gold)),
        mean = rivals.reduce((a, b) => a + b.gold, 0) / 4;
    const next = rivals.reduce((best, p) => (p.points - p.left * 2 > best.points - best.left * 2 ? p : best));
    const first = +(round === 1),
        late = +(soon === 1),
        end = +(soon <= 2);
    const cards = hand.length,
        gold = me.gold;
    const affordable = hand
        .map((c) => api.getBuildCost(me.city, c))
        .filter((v, j) => api.canAddDistrict(me.city, hand[j].type, setup.rules));
    const count = builds.length,
        cash = gold + 2;
    const income = api.getCharacterIncome(me.city, role);
    const focus = api.getColorIncome(me.city, rank);
    const before = +(rank < 3),
        priority = (5 - rank) / 4;
    const attack = +(rank === 1 || (rank === 2 && role !== "2_3"));
    const cost = builds.reduce((n, id) => n + api.districts[id].cost, 0);
    const useful = builds.reduce((n, id) => n + (utility[id] || 0), 0);
    const included = (id) => +!!me.city.some((c) => c.type === id);
    const ready = +(left === 1),
        past = +(threat === 1),
        rival = rivals.filter((p) => p.left === 1);
    const aScore = Math.max(...rival.map((p) => p.points), top - 8),
        likely = Math.max(
            ...rivals.map((p) => p.points + (p.left === 1 ? 3 : 0) + Math.min(5, p.gold + (p.cards ? 2 : 0)))
        );
    const benefit = (race || self) - self;
    const same = +(count >= left);
    const anti = role === "5_1" ? yes("8_3") + yes("8_1") + yes("8_2") : 0;
    const control = role === "4_1" || role === "4_3" || role === "4_4";
    const regal = +control;
    const crownCost = (regal * (position + 1)) / 5;
    const marauder = role === "8_3",
        magician = role === "3_1",
        wizard = role === "3_2",
        mil = role === "8_1",
        dip = role === "8_2";
    const double = +(
        role === "7_1" ||
        role === "7_3" ||
        wizard ||
        role === "3_3" ||
        marauder ||
        role === "6_3" ||
        role === "4_4"
    );
    const room = cash + income;
    const raid = +(marauder || mil || dip || role === "8_4");
    const coins = +("coins" === resource);
    const easy = affordable.filter((x) => x <= cash).length;
    const one = affordable.filter((x) => x <= room).length;
    const pressure8 = rivals.flatMap((p) => p.city).map((c) => c.cost);
    const ownMin = Math.min(6, ...me.city.map((c) => c.cost));
    const signal = bounded(adv, 0.12);
    const free = +(hit < 0.025);
    const wet = +(fee > 0.3);
    const core = [
        priority,
        attack,
        before,
        regal,
        crownCost,
        anti,
        double,
        raid,
        coins,
        bounded(q, 0.08),
        bounded(q, 0.25),
        signal,
        bounded(adv, 0.035),
        bounded(score, 12),
        bounded(draft, 16),
        bounded(ability, 6),
        bounded(risk, 3),
        bounded(resources, 3),
        bounded(draw, 2),
        bounded(pressure, 5),
        bounded(assassination),
        bounded(damage, 4),
        bounded(chance),
        cost / 6,
        count / 2,
        +(count > 0),
        +(count > 1),
        same,
        benefit / 9,
        +!!race,
        finish,
        safe,
        safeSearch,
        extra / 2,
        hit,
        hit * 2,
        fee,
        free,
        wet,
        bounded(hit, 0.4),
        bounded(fee, 0.4),
        bounded(income, 3),
        bounded(focus, 3),
        useful / 3,
        one / 3,
        hit * yes("1_1"),
        hit * yes("1_2"),
        hit * yes("1_3"),
        fee * yes("2_1"),
        fee * yes("2_2"),
        fee * yes("2_4"),
        hit * first,
        hit * late,
        (hit * cost) / 5,
        (fee * gold) / 4,
        fee * +!gold,
        hit * same,
        free * same,
        (free * cost) / 5,
        same * bounded(benefit + gap, 5),
        same * bounded(benefit + self - likely, 5),
        same * priority,
        same * before,
        same * safe,
        same * regal,
        late * priority,
        late * before,
        late * regal,
        (late * income) / 3,
        (late * cost) / 5,
        late * double,
        (late * count) / 2,
        late * free,
        Number(magician) * bounded(biggest - cards, 3),
        (Number(wizard) * biggest) / 5,
        Number(wizard) * Math.min(1, gold / 3),
        Number(marauder) * Math.min(1, pressure8.filter((v) => v <= 3).length / 4),
        (Number(dip) * (5 - ownMin)) / 5,
        Number(mil) * Number(pressure8.includes(1)),
        regal * included("memorial"),
        role === "9_3" ? tax / 4 : 0,
        role === "2_1" ? rich / 6 : 0,
        role === "2_2" ? mean / 4 : 0,
        rank === 1 ? yes("1_3") : 0,
        rank <= 3 ? Number(!!active(1)) : 0,
        rank <= 3 ? Number(!!active(2)) : 0,
        (+(rank >= 4) * yes("3_1") * (cards - min)) / 4,
        +(rank >= 4) * yes("3_2") * Number(cards === 1),
        (before * yes("3_1") * cards) / 4,
        before * yes("3_2") * Number(cards === 1),
        (before * yes("2_3") * cards) / 4,
    ];
    const state = [
        first,
        +(round === 2),
        Math.min(1, round / 8),
        late,
        end,
        ready,
        past,
        +!!ban,
        position / 4,
        +(position === 0),
        +(position === 4),
        bounded(left, 6),
        bounded(threat, 6),
        bounded(gold, 5),
        +!gold,
        bounded(cards, 4),
        +!cards,
        +(cards === 1),
        +(cards > 2),
        easy / 3,
        bounded(top, 20),
        lead,
        +!!(gap >= 0),
        bounded(aScore - self, 7),
        bounded(likely - self, 8),
        rival.length / 3,
        bounded(next.left, 6),
        bounded(next.gold, 5),
        bounded(next.cards, 4),
        bounded(biggest, 5),
        min / 3,
        bounded(rich, 6),
        mean / 4,
        bounded(affordable.length, 3),
        bounded(affordable.filter((x) => x <= 2).length, 2),
        Math.max(0, ...affordable) / 6,
        Math.min(6, ...affordable) / 6,
        Math.max(0, ...affordable.filter((x) => x <= cash)) / 6,
        ownMin / 5,
        ...[4, 5, 6, 8].map((k) => api.getColorIncome(me.city, k) / 2),
        ...[
            "memorial",
            "imperial_treasury",
            "framework",
            "park",
            "poor_house",
            "gold_mine",
            "map_room",
            "laboratory",
        ].map(included),
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(visible),
        ...[
            "1_1",
            "1_2",
            "1_3",
            "1_4",
            "2_1",
            "2_2",
            "2_3",
            "2_4",
            "3_1",
            "3_2",
            "4_1",
            "4_2",
            "6_1",
            "6_4",
            "7_1",
            "8_1",
            "8_2",
            "8_3",
            "9_3",
        ].map(yes),
    ];
    return [...core, ...type, ...state];
}

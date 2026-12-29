import { regression as weights } from "./table-policy-weights.mjs";
const norm = (x, v = 1) => Math.max(-1, Math.min(1, (x || 0) / v));
function advantageFeatures(api, setup, me, rivals, hand, position, round, ban, face, option) {
    const [
        role,
        builds,
        resource,
        score,
        draftScore,
        ability,
        risk,
        resources,
        drawCount,
        race,
        finish,
        q,
        hit,
        fee,
        estimated,
        extra,
        pressure,
        assassination,
        damage,
        chance,
        safe,
        safeSearch,
    ] = option;
    const roster = setup.characters;
    const active = (i) => !face.includes(roster[i - 1]);
    const rank = Number(role[0]);
    const income = api.getCharacterIncome(me.city, role);
    const gold = me.gold,
        cards = me.cards;
    const threat = Math.min(...rivals.map((p) => p.left));
    const closest = Math.min(threat, me.left);
    const ready = Number(me.left === 1);
    const past = Number(threat === 1);
    const hard = Number(closest <= 2);
    const first = Number(round === 1);
    const late = Number(closest === 1);
    const empty = Number(!cards);
    const poor = Number(gold < 2);
    const lead = me.points - Math.max(...rivals.map((p) => p.points));
    const gap = norm(lead, 8),
        ahead = Number(lead >= 0);
    const rich = Math.max(...rivals.map((t) => t.gold));
    const cash = norm(gold - 2, 4),
        handSize = norm(cards - 2, 3);
    const wizard = Number(roster[2] === "3_2" && active(3));
    const mage = Number(roster[2] === "3_1" && active(3));
    const attack = Number(active(1));
    const count = builds.length;
    const cost = builds.reduce((n, type) => n + api.districts[type].cost, 0);
    const built = Number(count > 0);
    const cheap = hand.filter((c) => api.getBuildCost(me.city, c) <= 2).length;
    const before = norm(4 - rank, 4);
    const f = [
        norm(q, 0.08) * 2,
        norm(q, 0.18) * 2,
        norm(q, 0.035),
        norm(estimated, 0.1),
        norm(score, 8),
        norm(score, 20),
        norm(draftScore, 24),
        norm(ability, 4),
        norm(ability, 10),
        norm(risk, 3),
        norm(resources, 3),
        norm(drawCount, 3),
        norm(cost, 5),
        norm(cost, 9),
        norm(income, 3),
        norm(extra, 2),
        norm(race - me.points, 10) * Number(race > 0),
        Number(race > 0),
        norm(lead + race - me.points, 6) * Number(race > 0),
        safe,
        safeSearch,
        finish,
        norm(pressure, 8),
        norm(damage, 4),
        chance,
        assassination,
        hit * 2,
        fee * 2,
        norm(hit, 0.35),
        norm(fee, 0.35),
        Number(resource === "coins"),
        built,
        count / 2,
        Number(count > 1),
        before,
        Number(!!ban),
        Number(me.left <= count),
        Number(hit > 0.6),
        Number(hit < 0.04),
        Number(fee > 0.6),
        Number(fee < 0.04),
        ...[first, late, hard, ready, empty, poor, cash, handSize, gap].flatMap((t) => [
            hit * t,
            fee * t,
            cap(q) * t,
            (cost / 6) * t,
            built * t,
            before * t,
            norm(resources, 3) * t,
            norm(drawCount, 2) * t,
            norm(ability, 4) * t,
            norm(score, 14) * t,
        ]),
    ];
    const r = [
        2,
        first,
        late,
        hard,
        ready,
        past,
        empty,
        poor,
        gap,
        ahead,
        cash,
        handSize,
        Number(cards < 2),
        Number(!!ban),
        norm(rich, 5),
        norm(Math.max(...rivals.map((p) => p.cards)), 5),
        norm(cheap, 2),
        norm(income, 2),
        norm(ability, 4),
        norm(resources, 2),
        norm(drawCount, 2),
        cost / 6,
        built,
        count / 2,
        hit * 2,
        fee * 2,
        norm(score, 15),
        norm(risk, 4),
        cap(q),
        position / 4,
        wizard,
        mage,
        attack,
        Number(active(8)),
        Number(active(2)),
        Number(roster[0] === "1_2"),
        Number(roster[0] === "1_1"),
        Number(roster[1] === "2_3"),
        Number(roster[7] === "8_3"),
        Number(roster[7] === "8_2"),
        Number(roster[7] === "8_1"),
    ];
    return [f, r];
}
const cap = (x) => norm(x, 0.085);

const dot = (x, w) => x.reduce((s, v, i) => s + (v || 0) * w[i], 0);
const prepare = (o) => [
    o.role,
    o.builds,
    o.resource,
    o.score,
    o.draftScore || 0,
    o.ability,
    o.risk,
    o.resources,
    o.drawCount,
    o.race?.total || 0,
    o.finish?.chance || 0,
    o.table.expected,
    o.table.hit,
    o.table.fee,
    o.table.expected - (o.role === "9_2" ? 0.05 : o.role === "9_4" ? 0.045 : 0),
    o.extraIncome || 0,
    o.reply?.pressure || 0,
    o.scenario?.assassination || 0,
    o.reply?.damage || 0,
    o.estimate?.chance || 0,
    +!!o.safeFinish,
    +!!o.safeSearch,
];
export function rerank(ctx, o) {
    const [x, r] = advantageFeatures(
        ctx.api,
        ctx.setup,
        ctx.me,
        ctx.rivals,
        ctx.player.hand,
        ctx.draftPosition,
        ctx.room.roundNumber,
        ctx.room.buildingBan,
        ctx.room.characterFace,
        prepare(o)
    );
    const j = (+o.role[0] - 1) * 4 + Number(o.role[2]) - 1;
    const raw = dot(x, weights.general) + dot(r, weights.specific[j]);
    o.revised = raw;
    return raw;
}

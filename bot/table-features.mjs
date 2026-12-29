import { town } from "./draft-features.mjs";
import { bit, onehot } from "./network.mjs";
function peaks(seats) {
    const richest = Math.max(...seats.map((s) => s.gold));
    const biggest = Math.max(...seats.map((s) => s.cards));
    const active = seats.reduce((x, y) => (x.points + x.gold * 0.6 > y.points + y.gold * 0.6 ? x : y));
    const goal = seats.reduce((x, y) => (x.left - 0.02 * x.points < y.left - 0.02 * y.points ? x : y));
    const delta = active.points - goal.points;
    return [
        (active.points - 10) / 12,
        active.gold / 5,
        active.cards / 4,
        active.left / 5,
        goal.left / 4,
        goal.gold / 5,
        goal.cards / 3,
        +!!goal.cards,
        +(goal.left === 1),
        +(goal.left === 2),
        delta / 8,
        Math.min(2, richest / 5),
        biggest / 4,
        Math.min(...seats.map((s) => s.cards)) / 3,
        seats.filter((s) => s.left === 1).length / 2,
        seats.filter((s) => s.gold >= 4).length / 3,
        seats.filter((s) => !s.cards).length / 3,
        seats.reduce((n, p) => n + p.points, 0) / (seats.length * 15),
        seats.reduce((n, p) => n + p.left, 0) / (seats.length * 5),
    ];
}
function compact(api, p) {
    return [
        (p.left - 3) / 3,
        +(p.left === 1),
        p.gold / 5,
        p.cards / 4,
        (p.points - 10) / 15,
        ...[4, 5, 6, 8].map((c) => api.getColorIncome(p.city, c) / 2),
    ];
}
export function tableBoard(api, setup, round, ban, tax, seats, i) {
    const me = seats[i],
        rivals = seats.filter((p) => p !== me);
    const position = [0, 1, 2, 3, 4].map((j) => Number(j === i));
    const roles = setup.characters;
    const roster = Array.from({ length: 9 }, (_, j) => [1, 2, 3, 4].map((v) => Number(+roles[j]?.[2] === v))).flat();
    const standings = peaks(rivals);
    const ahead = me.points - Math.max(...rivals.map((p) => p.points));
    return [
        Number(round === 1),
        Math.min(9, round) / 6,
        +!!ban,
        (tax ?? 0) / 5,
        Number(setup.starting.exactUnique),
        ...roster,
        ...position,
        ...town(api, me),
        ...standings,
        Math.max(-2, ahead / 7),
        Number(ahead >= 0),
        ...seats.flatMap((p) => compact(api, p)),
    ];
}
export function optionVector(api, setup, seat, role, o) {
    const cost = o.builds.reduce((s, id) => s + (api.districts[id]?.cost ?? 0), 0);
    const income = api.getCharacterIncome(seat.city, role);
    const norm = (x, n = 1) => Math.max(-2, Math.min(2, (x || 0) / n));
    const rank = +role[0];
    const raw = Array.from({ length: 36 }, (_, i) => +((rank - 1) * 4 + Number(role[2]) === i + 1));
    const early = rank <= 3,
        score = norm(o.score, 12);
    return [
        ...onehot(bit(role)),
        ...raw,
        early ? 1 : 0,
        rank / 8,
        income / 3,
        norm(o.ability, 5),
        norm(o.risk, 4),
        cost / 6,
        norm(o.resources, 3),
        o.drawCount / 3,
        Number(o.resource === "coins"),
        o.builds.length,
        Number(cost > 0),
        norm(o.finish?.chance),
        Number(!!o.race),
        norm(o.race?.total, 30),
        score,
        norm(o.score, 4),
        norm(o.draftScore ?? o.score, 15),
    ];
}
export function actionShape(rank, available, face) {
    return [...onehot(available), ...onehot(face), ...onehot(rank)];
}

import { bit } from "./network.mjs";

export function distribution(ctx, table) {
    if (!table?.paths || ctx.players !== 5) return;
    const { room, player } = ctx;
    const order = table.order.slice();
    const marks = room.puppeteerMarks;
    if (marks?.length === 2) {
        const i = order.indexOf(marks[0].slot),
            j = order.indexOf(marks[1].slot);
        if (i < 0 || j < 0) return;
        [order[i], order[j]] = [order[j], order[i]];
    }
    const weights = {};
    let sum = 0;
    const rank = room.currentCharacter;
    loop: for (const { mass, who } of table.paths) {
        for (let j = 0; j < 5; j++) {
            const s = order[j];
            const shown = room.playerCharacter[s]?.find(Boolean);
            const role = who[j];
            if (shown ? bit(shown) !== role : role < bit(rank) && role !== bit(room.assassined)) continue loop;
            if (s === ctx.slot && player.character?.length && !player.character.some((c) => bit(c) === role))
                continue loop;
        }
        for (let j = 0; j < 5; j++) {
            const w = (weights[order[j]] ??= []);
            w[who[j]] = (w[who[j]] ?? 0) + mass;
        }
        sum += mass;
    }
    if (!sum) return;
    return function probability(slot, id) {
        return (weights[slot]?.[bit(id)] ?? 0) / sum;
    };
}

export function planAttack(ctx, draft) {
    const { player, room, me, rivals, api } = ctx;
    const chance = ctx.seatOdds;
    if (!chance) return;
    const eligible = room.characterInGame.filter((r) => r !== "1_4" && !room.characterFace.includes(r));
    const favorite = (slot) => eligible.reduce((x, y) => (chance(slot, x) > chance(slot, y) ? x : y));
    if (player.action === "puppeteer-predict") {
        const slot = room.puppeteerMarks.find((t) => !t.predicted)?.slot;
        if (slot != null)
            return {
                event: "puppeteer-guess",
                args: [room.turnId, slot, favorite(slot)],
                reason: "Угадать полученную при обмене роль по очереди выбора",
            };
    }
    if (player.action === "puppeteer-action") {
        const seats = rivals.filter((p) => room.playerCharacter[p.slot].length === 1);
        const renewal = (p) => chance(p.slot, favorite(p.slot)) * 2;
        const order = (p, r) => {
            const income = api.getCharacterIncome(p.city, r);
            const finish = Number(p.ready && p.cards && p.gold + 2 + income >= 3);
            const draw = r === "7_2" ? 2 : r === "2_4" ? 2.5 : r === "6_4" ? 2 : 0;
            return (
                (0.5 + Number(p.slot === ctx.threatSlot) + Number(p.ready)) *
                (income + draw + finish * (r === "7_2" ? -4 : 3) + Number(r === "8_4") * Math.min(3, p.gold))
            );
        };
        let best;
        for (const a of seats)
            for (const b of seats) {
                if (a.slot >= b.slot) continue;
                let denied = 0;
                for (const r of eligible)
                    denied += (chance(a.slot, r) - chance(b.slot, r)) * (order(a, r) - order(b, r));
                const score = renewal(a) + renewal(b) + 0.35 * denied;
                if (!best || best.score < score) best = { score, a: a.slot, b: b.slot };
            }
        if (best)
            return {
                event: "puppeteer-swap",
                args: [room.turnId, [best.a, best.b]],
                reason: "Сорвать выгодное сочетание и получить награду за прогноз",
            };
    }
    if (player.action === "bandit-action") {
        const prior = player.banditDraft || room.banditMarks.tribute;
        let best;
        for (const first of eligible) {
            if (prior ? prior !== first : !api.canBanditMark(room, first)) continue;
            for (const second of eligible) {
                if (second === first || !api.canBanditMark(room, second)) continue;
                let score = 0;
                for (const p of rivals) {
                    const interest = 1 + 0.15 * Number(p.slot === ctx.threatSlot);
                    const a = Number(!!p.gold) + Number(!!p.cards) * (me.cards ? 1 : 1.6);
                    const earnings = second === "6_4" ? 0 : api.getCharacterIncome(p.city, second);
                    const extra =
                        second === "7_2"
                            ? 2
                            : second === "6_4" || second === "7_1" || second === "7_4"
                            ? 1
                            : second === "9_3"
                            ? Math.floor(room.tax / 2)
                            : 0;
                    const regular = p.cards || api.countDistricts(p.city, "library") ? 0.87 : 0.42;
                    const b = regular + Math.floor(earnings / 2) + extra;
                    score += interest * (chance(p.slot, first) * a + chance(p.slot, second) * b);
                }
                if (!best || best.score < score) best = { score, first, second };
            }
        }
        if (best)
            return {
                event: "bandit-mark",
                args: [room.turnId, "select", prior ? best.second : best.first],
                reason: "Сравнить дань и долю с доходов двух разных ролей",
            };
    }
}

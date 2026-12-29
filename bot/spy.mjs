import {rivalCanAct} from "./characters.mjs";

// A known card is a lower bound on hits, even when another hand is
// longer. Unknown cards use the same public pool for every opponent
export function spyTarget(ctx) {
    const {api, unseen, room, setup, rivals, scenario} = ctx;
    const colors = [6, 4, 5, 8, 9];
    const pool = Object.fromEntries(colors.map(c => [c, 0]));
    for (const [type, n] of Object.entries(unseen.counts)) {
        const color = api.districts[type].type;
        if (color in pool) pool[color] += n;
    }
    const first = room.characterInGame[0];
    // A rival acting before the Spy can spend a remembered card
    const exposed = room.phase === 1 && !room.buildingBan && first !== "1_2" && rivalCanAct(ctx, first);
    let best;
    for (const p of rivals) {
        if (!p.cards) continue;
        const risk = !exposed ? 0 : scenario ? scenario.holders[first]?.[p.slot] ?? 0 : 1 / rivals.length;
        const initial = room.roundNumber === 1 && !p.city.length && !p.known.length &&
            p.cards === setup.starting.handSize && setup.starting.exactUnique;
        const special = initial ? setup.starting.minUnique : 0;
        const unknown = Math.max(0, p.cards - p.known.length - special);
        const total = unseen.total - (initial ? pool[9] : 0);
        for (const color of colors) {
            const known = initial && color === 9 ? special :
                p.known.filter(type => api.districts[type].type === color).length;
            const hits = known + (total > 0 && !(initial && color === 9) ? unknown * pool[color] / total : 0);
            const coins = risk >= 0.5 ? 0 : Math.min(p.gold, known);
            const value = Math.min(hits, room.districtDeckCount + room.districtDiscardCount) +
                Math.min(hits, p.gold) + coins * 0.5;
            const reliable = Math.max(0, known - risk);
            if (!best || value > best.value || value === best.value && reliable > best.known)
                best = {slot: p.slot, color, known: reliable, coins, hits, value};
        }
    }
    return best;
}

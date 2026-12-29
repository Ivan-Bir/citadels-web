// Both ends enumerate the same public catalog, independent of any hand.
// A discount beyond the printed cost cannot reduce the price further
export function catalog(api) {
    return Object.keys(api.districts).sort().flatMap(type => {
        const {cost, type: kind} = api.districts[type];
        return Array.from({length: cost + 1}, (_, buildDiscount) => ({type, cost, kind, buildDiscount}));
    });
}

export const hiddenOffers = new Set(["wizard-card-action", "shaman-card", "shaman-return", "shaman-keep"]);

// Fixed-point columns fit into a single client message even with all
// district types and discounts. No per-hand queries or partial responses
export function preferences(...columns) {
    return {event: "rate-offer", args: columns.map(values =>
        values.map(v => Math.round(Math.max(-99999, Math.min(99999, v * 1000)))))};
}

// The Shaman gives one card away and returns the remaining cards in order.
// The owner of the actual row combines the worker's individual valuations
export function shamanSelection(api, view, values, gains) {
    const {room, player, slot, setup, knownHands} = view;
    const city = room.playerDistricts[slot];
    const returning = player.action === "shaman-return";
    const row = player.choose;
    const market = city.some(c => c.type === "flea_market" && c.actionsUsed?.flea_market !== room.turnId)
        && player.hand.some(c => c.type !== "secret_vault");
    const target = room.targetSlot;
    const denied = kind => returning && !room.buildingBan && room.playerCharacter[target]?.includes(0)
        ? Math.max(0, ...(knownHands?.[target] ?? []).map(type => api.districts[type].type === kind &&
            api.canAddDistrict(room.playerDistricts[target], type, setup.rules) ? type === "flea_market" ? 4 : 1 : 0)) : 0;
    let best;
    for (const gift of returning ? row.keys() : [-1]) {
        const cost = returning ? values[gift] * 0.3 + row[gift].cost * 0.5 -
            denied(api.getDistrictType(row[gift])) : 0;
        for (const keep of row.keys()) {
            if (gift === keep) continue;
            const top = row.findIndex((_, i) => i !== keep && i !== gift);
            let value = values[keep] + gains[keep] - cost;
            if (market && top >= 0) {
                value += values[top] * 0.9;
                const pair = [row[keep], row[top]];
                if (pair.some(c => c.type === "framework") && !api.countDistricts(city, "framework")) {
                    const upgrade = pair.find(c => c.type !== "framework");
                    if (upgrade && upgrade.type !== "secret_vault" && api.getDistrictType(upgrade) === 9 &&
                        api.canAddDistrict(city, upgrade.type, setup.rules)) {
                        const score = cards => api.calculateDistrictScore(cards, {
                            handCount: player.hand.length, gold: room.playerGold[slot],
                            crowned: room.king === slot, allColorsBonus: setup.rules.bonuses.allColors
                        });
                        value += Math.max(0, score([...city, upgrade]) - score(city) - 3);
                        if (upgrade === row[keep]) value += 0.5;
                    }
                }
            }
            if (!best || value > best.value) best = {value, index: returning ? gift : keep};
        }
    }
    return best?.index ?? 0;
}

// Only this bounded lookup and tie breaking need the actual inspection.
// The server derives the command and its slot, turn and card index
export function resolveOffer(api, view, columns) {
    const {player, room} = view;
    const wizard = player.action === "wizard-card-action";
    if (!hiddenOffers.has(player.action) || columns.length !== (wizard ? 3 : 2)) return;
    const cards = catalog(api);
    if (columns.some(c => !Array.isArray(c) || c.length !== cards.length ||
        c.some(v => !Number.isSafeInteger(v) || Math.abs(v) > 99999))) return;
    const start = new Map(cards.filter(c => !c.buildDiscount).map(c => [c.type, cards.indexOf(c)]));
    const ids = player.choose.map(c => start.get(c.type) + Math.min(c.buildDiscount || 0, api.districts[c.type].cost));
    if (!ids.length) return;
    const [values, secondary, threats] = columns.map(col => ids.map(id => col[id] / 1000));
    let index = 0;
    if (wizard) {
        const greatest = Math.max(0, ...threats);
        const leader = threats.indexOf(greatest);
        const alternate = Math.max(0, ...threats.filter((_, i) => i !== leader));
        if (leader >= 0) values[leader] += greatest - alternate;
        for (let i = 1; i < ids.length; i++) {
            if (secondary[i] > secondary[index] ||
                secondary[i] === secondary[index] && values[i] >= values[index]) index = i;
        }
        return {event: "wizard-choose-card", args: [index]};
    }
    if (player.action === "shaman-card") {
        const hasFrame = [...room.playerDistricts[room.targetSlot], ...player.choose].some(c => c.type === "framework");
        const scores = hasFrame ? secondary : values;
        for (let i = 1; i < ids.length; i++) if (scores[i] >= scores[index]) index = i;
    } else index = shamanSelection(api, view, values, secondary);
    return {event: player.action, args: [index, room.turnId]};
}

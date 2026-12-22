// Save types before sending a command: a synchronous reply can replace
// player-state before the corresponding public action arrives.
export function choiceDiscard(player, event, index) {
    if (player?.chooseSource !== "districtDeck" || !Number.isInteger(index) || !player.choose?.[index] ||
        !["take-card", "scholar-response"].includes(event)) return;
    return player.choose.filter((_, i) => i !== index).map(card => card.type);
}

export function pendingDiscard(player, slot, {event, args}) {
    const choice = choiceDiscard(player, event, args[0]);
    if (choice) return {event, types: choice};
    let indices;
    if (event === "exchange-hand" && args[0] === slot) indices = args[1];
    if (event === "flea-market-action" || event === "laboratory-action") indices = [args[0]];
    if (event === "build-den-of-thieves") indices = args[0];
    if (indices?.every(i => player.hand[i])) return {event, types: indices.map(i => player.hand[i].type)};
}

function confirmedTypes(pending, room, slot, turnId) {
    if (!pending) return [];
    const {event, types} = pending;
    const gain = event === "take-card" ? room.resourceGain : room.abilityGain;
    if (event === "take-card" || event === "scholar-response")
        return gain?.slot === slot && gain.turnId === turnId && gain.cards === 1 ? types : [];
    for (const receipt of room.payoutReceipts ?? []) {
        if (receipt.slot !== slot) continue;
        if (event === "exchange-hand" && receipt.role === "3_1" && receipt.exchanged === types.length ||
            event === "flea-market-action" && receipt.district === "flea_market" && receipt.exchanged ||
            event === "laboratory-action" && receipt.district === "laboratory" && receipt.cards === -1) return types;
        if (event === "build-den-of-thieves" && receipt.district === "den_of_thieves" && receipt.cards < 0)
            return types.slice(0, -receipt.cards);
    }
    return [];
}

function discardedTypes(card) {
    return [card.type, ...(card.exposition ?? []).flatMap(discardedTypes)];
}

// A destroyed Mirror enters the discard as its copy. Keep the original
// setup untouched and adjust only this seat's inventory of physical cards.
export function observeDiscard(memory, previous, room, slot, pending, mirrorCopies) {
    if (!memory || !previous?.phase || !room.phase || slot < 0 || previous.playerSlots[slot] !== room.playerSlots[slot] ||
        room.stateRevision !== previous.stateRevision + 1) return {knownDiscard: [], adjustments: {}};
    const {knownDiscard, adjustments} = memory;
    const delta = room.districtDiscardCount - previous.districtDiscardCount;
    // A shuffle recycles the entire pile, including payments made just
    // before a Magician or Flea Market draw.
    if (!room.districtDiscardCount || delta < 0) return {knownDiscard: [], adjustments};
    if (!delta) return memory;
    // Forced completion discards the entire offer without a choice event.
    const expired = pending?.event === "unresolved" && previous.phase === 3 &&
        (room.phase !== 3 || previous.turnId !== room.turnId) && delta === pending.types.length;
    const additions = expired ? pending.types : confirmedTypes(pending, room, slot, previous.turnId);
    const destroyed = [];
    if (["destroy", "arsenal", "construction"].includes(room.cityAction?.type)) {
        for (const {from, to, instanceId} of room.cityAction.moves) {
            if (!from || to) continue;
            const card = previous.playerDistricts[from.slot]?.[from.index];
            if (card && card.instanceId === instanceId) destroyed.push(card);
        }
    }
    for (const [seat, city] of Object.entries(previous.playerDistricts ?? {})) {
        if (!room.playerDistricts?.[seat]) destroyed.push(...city);
    }
    for (const card of destroyed) additions.push(...discardedTypes(card));
    if (additions.length > delta) return memory;
    for (const card of destroyed) {
        if (!mirrorCopies.delete(card.instanceId)) continue;
        adjustments.mirror_hall = (adjustments.mirror_hall ?? 0) - 1;
        for (const type of discardedTypes(card)) adjustments[type] = (adjustments[type] ?? 0) + 1;
    }
    return {knownDiscard: knownDiscard.concat(additions), adjustments};
}

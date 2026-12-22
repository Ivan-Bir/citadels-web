// Preserve the board on which the threats were placed. Subsequent income,
// spending or a change of crown cannot have influenced the original choice.
export function observeBlackmail(memory, previous, room, slot) {
    if (!room.phase || slot < 0 || !room.blackmailed?.length) return;
    if (previous?.playerSlots[slot] !== room.playerSlots[slot] || previous?.roundNumber !== room.roundNumber ||
        room.stateRevision !== previous?.stateRevision + 1) memory = undefined;
    if (!memory && room.currentCharacter === "2_2" && room.blackmailed.length === 2) {
        const {roundNumber, currentPlayer, currentCharacter, king, playerCharacter, playerDistricts,
            playerGold, playerHand, playerScore, citySize, characterInGame, characterFace, witched,
            assassined, buildingBan, districtDeckCount, districtDiscardCount, blackmailed} = room;
        memory = {board: structuredClone({phase: 2, roundNumber, currentPlayer, currentCharacter, king,
            playerCharacter, playerDistricts, playerGold, playerHand, playerScore, citySize, characterInGame,
            characterFace, witched, assassined, buildingBan, districtDeckCount, districtDiscardCount, blackmailed})};
    }
    if (!memory) return;
    // A refusal passes control back to the Blackmailer. Simply paying
    // (even zero) removes a token without revealing which one it was.
    if (room.currentPlayer === memory.board.currentPlayer && room.targetSlot != null &&
        room.blackmailed.includes(room.currentCharacter)) memory.refused = room.currentCharacter;
    if (memory.refused && !room.blackmailed.includes(memory.refused)) memory.unopened = memory.refused;
    return memory;
}

// One observer's knowledge. Values are multisets of card types, never hands
// read from another player's session. Unknown cards have no entries.
export function observeHands(known, previous, room, slot, ownHand, wizardChoice) {
    if (!previous?.phase || !room.phase || slot < 0 ||
        previous.playerSlots[slot] !== room.playerSlots[slot] ||
        room.stateRevision !== previous.stateRevision + 1) return {};
    const next = {...known};
    for (const [key, cards] of Object.entries(known)) {
        const owner = Number(key);
        const lost = previous.playerHand[owner] - room.playerHand[owner];
        const cycled = room.payoutReceipts?.some(r => r.slot === owner && r.exchanged);
        if (!room.playerHand[owner] || previous.playerSlots[owner] !== room.playerSlots[owner] || cycled) {
            delete next[key];
            continue;
        }
        if (lost <= 0) continue;
        // A visible build consumes one matching copy. An unidentified loss
        // (e.g. a Laboratory discard) makes the old list unreliable.
        const old = previous.playerDistricts[owner];
        const additions = room.playerDistricts[owner].filter(c => c.instanceId &&
            !old.some(p => p.instanceId === c.instanceId));
        if (lost !== 1 || additions.length !== 1) {
            delete next[key];
            continue;
        }
        const built = additions[0];
        const type = room.mirrorBuild?.instanceId === built.instanceId ? "mirror_hall" : built.type;
        const index = cards.indexOf(type);
        if (index >= 0) next[key] = cards.filter((_, i) => i !== index);
        if (!next[key].length || next[key].length > room.playerHand[owner]) delete next[key];
    }
    for (const effect of room.roleEffects ?? []) {
        // Only the observer who saw the offer can remember the remaining
        // hand. Wait for the actual transfer, including under the Witch.
        if (effect.type === "wizard-take" && effect.slot === slot && wizardChoice) {
            const {target, remaining} = wizardChoice;
            if (target === effect.targetSlot && remaining.length && previous.playerSlots[target] === room.playerSlots[target] &&
                remaining.length === room.playerHand[target] && previous.playerHand[target] === remaining.length + 1)
                next[target] = remaining;
        }
        if (effect.type !== "magician-swap") continue;
        const transfer = (from, to, count) => {
            delete next[to];
            if (to === slot || !count || count !== previous.playerHand[from] || count !== room.playerHand[to]) return;
            const cards = from === slot ? ownHand : known[from];
            if (cards?.length && cards.length <= count && (from !== slot || cards.length === count))
                next[to] = [...cards];
        };
        transfer(effect.slot, effect.targetSlot, effect.sent);
        transfer(effect.targetSlot, effect.slot, effect.received);
    }
    return next;
}

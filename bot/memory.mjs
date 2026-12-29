// Preserve the board on which the threats were placed. Subsequent income,
// spending or a change of crown cannot have influenced the original choice.
export function observeBlackmail(memory, previous, room, slot) {
    if (!room.phase || slot < 0 || !room.blackmailed?.length) return;
    if (previous?.playerSlots[slot] !== room.playerSlots[slot] || previous?.roundNumber !== room.roundNumber ||
        room.stateRevision !== previous?.stateRevision + 1) memory = undefined;
    if (!memory && room.currentCharacter === "2_2" && room.blackmailed.length === 2) {
        const {roundNumber, currentPlayer, currentCharacter, king, playerCharacter, playerDistricts,
            playerGold, playerHand, playerScore, citySize, characterInGame, characterFace, witched,
            assassined, buildingBan, ender, tax, districtDeckCount, districtDiscardCount, blackmailed} = room;
        memory = {board: structuredClone({phase: 2, roundNumber, currentPlayer, currentCharacter, king,
            playerCharacter, playerDistricts, playerGold, playerHand, playerScore, citySize, characterInGame,
            characterFace, witched, assassined, buildingBan, ender, tax, districtDeckCount, districtDiscardCount, blackmailed})};
    }
    if (!memory) return;
    // A refusal passes control back to the Blackmailer. Simply paying
    // (even zero) removes a token without revealing which one it was.
    if (room.currentPlayer === memory.board.currentPlayer && room.targetSlot != null &&
        room.blackmailed.includes(room.currentCharacter)) memory.refused = room.currentCharacter;
    if (memory.refused && !room.blackmailed.includes(memory.refused)) memory.unopened = memory.refused;
    return memory;
}

// A response window proves that the marked player exposed a building,
// regardless of the token's hidden side. Ending a funded turn without a
// build is weaker evidence: a legal card in hand is never assumed
export function observeWarrants(memory, previous, room, slot) {
    if (!previous?.phase || !room.phase || slot < 0 || previous.playerSlots[slot] !== room.playerSlots[slot] ||
        previous.stateRevision + 1 !== room.stateRevision) return {};
    const next = {...memory};
    for (const seat in next)
        if (previous.playerSlots[seat] !== room.playerSlots[seat]) delete next[seat];
    // Only an actual transfer proves which warrant was genuine. The
    // history stays visible across revisions and through the next draft
    const magistrate = room.roleHistory?.["1_3"];
    if (magistrate?.actor != null && magistrate.round === room.roundNumber) {
        const owner = magistrate.actorSlot;
        const target = magistrate.actions.find(a => a.type === "confiscate")?.roles[0];
        const marks = magistrate.actions.find(a => a.type === "warrants")?.roles;
        const captures = next[owner]?.captures ?? [];
        if (owner !== slot && magistrate.actor === room.playerSlots[owner] &&
            previous.playerSlots[owner] === magistrate.actor && target && marks?.includes(target) &&
            captures.at(-1)?.round !== magistrate.round) {
            next[owner] = {...next[owner], captures: [...captures, {round: magistrate.round, target, marks: [...marks]}]};
        }
    }
    const {currentPlayer: actor, currentCharacter: role} = previous;
    if (previous.phase !== 2 || actor === slot || !previous.magistrated?.includes(role) ||
        !previous.playerCharacter[actor]?.includes(role) || previous.playerSlots[actor] !== room.playerSlots[actor])
        return next;
    const offered = room.turnId === previous.turnId && actor === room.targetSlot &&
        room.currentPlayer !== actor && room.playerCharacter[room.currentPlayer]?.includes("1_3");
    const passed = (room.turnId !== previous.turnId || room.roundNumber !== previous.roundNumber) &&
        previous.tookResource && !previous.buildingBan && previous.buildDistricts > 0 &&
        previous.playerGold[actor] >= 4 && previous.playerHand[actor] > 0 &&
        !previous.roleHistory?.[role]?.builds?.length;
    if (offered || passed) {
        const {builds = 0, passes = 0} = next[actor] ?? {};
        next[actor] = {...next[actor], builds: builds + Number(offered), passes: passes + Number(passed)};
    }
    return next;
}

// Reverse the question for our own hand. Remember what each observer
// actually saw, including an inspection that yielded no gold or cards
export function observeExposure(known, previous, room, slot, ownHand) {
    if (!previous?.phase || !room.phase || slot < 0 || !previous.playerHand || !room.playerHand ||
        previous.playerSlots[slot] !== room.playerSlots[slot] ||
        room.stateRevision !== previous.stateRevision + 1) return {};
    const next = {...known};
    for (const id of Object.keys(next)) {
        if (!room.playerSlots[id] || room.playerSlots[id] !== previous.playerSlots[id]) delete next[id];
    }
    const effects = room.roleEffects ?? [];
    const saw = effects.find(e => e.type === "spy-look" && room.spyTarget === slot ||
        ["wizard-look", "shaman-look"].includes(e.type) && e.targetSlot === slot);
    if (saw && ownHand?.length && ownHand.length === previous.playerHand[slot]) next[saw.slot] = [...ownHand];
    // An inspected hand is temporarily empty. Its return is not a new draw
    if (room.spyTarget === slot || previous.spyTarget === slot) return next;
    const swap = effects.find(e => e.type === "magician-swap" && (e.slot === slot || e.targetSlot === slot));
    if (swap) {
        const other = swap.slot === slot ? swap.targetSlot : swap.slot;
        return previous.playerHand[other] === room.playerHand[slot] && room.playerHand[slot] ? {[other]: null} : {};
    }
    if (room.payoutReceipts?.some(r => r.slot === slot && r.exchanged)) return {};
    const loss = previous.playerHand[slot] - room.playerHand[slot];
    if (loss > 0) {
        const city = previous.playerDistricts?.[slot] ?? [];
        const additions = (room.playerDistricts?.[slot] ?? []).filter(c => c.instanceId &&
            !city.some(old => old.instanceId === c.instanceId));
        const built = additions.length === 1 && additions[0];
        const played = built && (room.mirrorBuild?.instanceId === built.instanceId ? "mirror_hall" : built.type);
        for (const [id, cards] of Object.entries(next)) {
            if (!cards) {
                delete next[id];
                continue;
            }
            // A hidden discard can have removed any type. Retain only
            // copies that survive even in the least favorable case
            const rest = cards.filter((type, i) => {
                const atRisk = played ? loss - 1 + Number(type === played) : loss;
                return !atRisk || cards.slice(0, i).filter(t => t === type).length >= atRisk;
            });
            if (rest.length) next[id] = rest;
            else delete next[id];
        }
    }
    // The thief knows the stolen card. Only that observer can update the
    // exact hand after the theft or the return of a Shaman's gift
    for (const effect of effects) {
        if (effect.targetSlot === slot && ["wizard-take", "shaman-take", "shaman-return"].includes(effect.type))
            next[effect.slot] = null;
    }
    return next;
}

// Resolve a just-observed hand only after both public and private packets
// of this revision have arrived. Never attach a later draw to a past look
export function settleExposure(known, hand, count) {
    const next = {};
    for (const [id, cards] of Object.entries(known)) {
        if (cards === null) {
            if (hand?.length && hand.length === count) next[id] = [...hand];
        } else if (cards.length) next[id] = cards;
    }
    return next;
}

// One observer's knowledge. Values are multisets of card types, never hands
// read from another player's session. Unknown cards have no entries.
export function observeHands(known, previous, room, slot, ownHand, wizardChoice, inspection) {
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
    // Only the observer saw the offered hand. The Spy temporarily moves
    // it out of its owner's slot, the Shaman exchanges one card in two steps
    if (inspection && previous.phase === 3 && previous.currentPlayer === slot &&
        previous.targetSlot === inspection.target && room.turnId === previous.turnId) {
        const {target, type, cards} = inspection;
        const restored = type === "spy" && previous.currentCharacter === "2_3" &&
            previous.playerHand[target] === 0 && room.phase === 2;
        const exchanged = type !== "spy" && room.roleEffects?.some(e =>
            e.type === type && e.slot === slot && e.targetSlot === target);
        const hand = type === "shaman-return" ? [...(next[target] ?? []), ...cards] : cards;
        if ((restored || exchanged) && room.playerSlots[target] === previous.playerSlots[target] &&
            hand.length && hand.length === room.playerHand[target]) next[target] = hand;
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

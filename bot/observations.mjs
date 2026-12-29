// A call at the other draft pair says nothing about which side of a
// Wizard decoy this Witch prefers. A missed spell is still observable
function rememberSpell(spells, wizardCalls, named, pair) {
    spells[named] = (spells[named] ?? 0) + 1;
    if (pair?.includes("3_2") && pair.includes(named)) {
        const key = named === "3_2" ? "wizard" : "other";
        wizardCalls[key] = (wizardCalls[key] ?? 0) + 1;
    }
}

// At the next draft the public list of skipped roles still covers the
// previous round. Of the two cards absent from a six-card offer exactly
// one was picked by the crown and the other was the random discard
export function duelOffer({room, player, slot, setup}, draft) {
    const first = [...player.choose];
    const offer = {first, gold: room.playerGold[slot], cards: room.playerHand[slot],
        points: room.playerScore[slot], deck: room.districtDeckCount, discard: room.districtDiscardCount};
    // On the next draft the last round's spell and its victim are
    // public. Remember only observations made against this same opponent
    const other = Object.keys(room.playerCharacter ?? {}).map(Number).find(p => p !== slot);
    const opponent = room.playerSlots?.[other];
    offer.rivalPoints = room.playerScore[other];
    offer.rivalGold = room.playerGold[other];
    offer.rivalCards = room.playerHand[other];
    const prior = draft?.duel;
    if (opponent != null) {
        offer.opponent = opponent;
        if (draft?.slot === slot && draft.round === room.roundNumber - 1 && prior?.opponent === opponent) {
            offer.spells = {...prior.spells};
            offer.wizardCalls = {...prior.wizardCalls};
            offer.ownSpells = {...prior.ownSpells};
            offer.ownWizardCalls = {...prior.ownWizardCalls};
            offer.pairs = {...prior.pairs};
            offer.lastPairs = {...prior.lastPairs};
            // A call on a discarded role is visible too. It tells us
            // about the attacker's preferences, not who held the target
            offer.frequency = {...prior.frequency};
            offer.calls = {...prior.calls};
            offer.ownCalls = {...prior.ownCalls};
            offer.decoys = {...prior.decoys};
            offer.extorted = {...prior.extorted};
            // The warrants disappear on a capture. Only use the public
            // first build while the marker could still have been active
            const magistrate = room.roleHistory?.["1_3"];
            if (magistrate?.round === draft.round && magistrate.actorSlot === slot) {
                const marks = magistrate.actions?.find(a => a.type === "warrants")?.roles ?? [];
                const taken = magistrate.actions?.find(a => a.type === "confiscate")?.roles?.[0];
                offer.avoidedWarrants = marks.filter(id => {
                    const turn = room.roleHistory[id];
                    if (turn?.round !== draft.round || turn.actorSlot !== other || taken && taken < id) return false;
                    const first = turn.builds?.find(b => !b.framework);
                    return !first || first.paid <= 2;
                });
            }
            for (const [role, turn] of Object.entries(room.roleHistory ?? {})) {
                if (turn.round !== draft.round) continue;
                const named = turn.actions?.find(a => a.type === "kill" || a.type === "bewitch")?.roles?.[0];
                if (turn.actorSlot === slot && named) offer.ownCalls[named] = (offer.ownCalls[named] ?? 0) + 1;
                if (turn.actorSlot !== other) continue;
                offer.frequency[role] = (offer.frequency[role] ?? 0) + 1;
                if (named) offer.calls[named] = (offer.calls[named] ?? 0) + 1;
                const collected = turn.actions?.find(a => a.type === "blackmail")?.roles?.[0];
                if (collected) offer.extorted[collected] = (offer.extorted[collected] ?? 0) + 1;
            }
            const witch = room.roleHistory?.["1_2"];
            const spell = witch?.round === draft.round && witch.actions?.find(a => a.type === "bewitch");
            if (spell && witch.actorSlot === other) {
                const paired = prior.first?.length === 6 && prior.ban && prior.opener && !setup.districts.unique.theater;
                rememberSpell(offer.spells, offer.wizardCalls, spell.roles[0], paired ? [prior.opener, prior.ban] : null);
            }
            const sawPair = prior.opener && prior.first?.length === 7 && prior.second?.length === 4 &&
                !setup.districts.unique.theater;
            const pair = sawPair ? prior.first.filter(id => id !== prior.opener && !prior.second.includes(id)) : [];
            // Every spell is public, including one cast by the second
            // chooser. Only the crown can reconstruct the pick and ban
            if (spell && witch.actorSlot === slot)
                rememberSpell(offer.ownSpells, offer.ownWizardCalls, spell.roles[0], pair.length === 2 ? pair : null);
            if (sawPair) {
                // The crown saw one pick and one ban disappear.
                // Record a preference only after a confirmed reveal
                const revealed = (id, seat) => room.roleHistory?.[id]?.round === draft.round &&
                    room.roleHistory[id].actorSlot === seat;
                const chosen = pair.find(id => revealed(id, other));
                if (pair.length === 2 && chosen) {
                    offer.pairs[pair.join()] = chosen;
                    // Seeing the partner proves the other card was a ban,
                    // even when our failed attack never revealed a victim
                    const banned = pair.find(id => id !== chosen);
                    offer.decoys[banned] = (offer.decoys[banned] ?? 0) + 1;
                }
                // The crown knows the two cards it passed back. A change
                // in funding can reverse a previously attractive choice
                const own = prior.second.find(id => revealed(id, slot));
                const last = prior.second.filter(id => id !== own && id !== prior.ban);
                const taken = last.find(id => revealed(id, other));
                if (own && prior.ban && last.length === 2 && taken)
                    offer.lastPairs[last.join()] = {taken, gold: prior.rivalGold, cards: prior.rivalCards};
            }
        }
    }
    if (first.length === 6) {
        const absent = room.characterInGame.filter(id => !first.includes(id));
        if (setup.rules.predictableDiscard) {
            const scheduled = room.characterInGame[(room.roundNumber - 1) % room.characterInGame.length];
            if (absent.includes(scheduled)) offer.certain = absent.find(id => id !== scheduled);
        } else if (setup.rules.preventRoyalDiscard) {
            offer.certain = absent.find(id => id === "4_1" || id === "4_3");
        }
    }
    if (setup.rules.predictableDiscard || offer.certain) return offer;
    const last = prior?.first;
    if (![6, 7].includes(first.length) || !setup.rules.preventRepeatedRandomDiscard || draft?.slot !== slot ||
        draft.round !== room.roundNumber - 1 || ![6, 7].includes(last?.length)) return offer;
    const missing = room.characterInGame.filter(id => !last.includes(id) &&
        (last.length === 7 || room.skippedRoles?.[id] === draft.round));
    if (missing.length === 1) {
        if (first.length === 7) offer.previousDiscard = missing[0];
        else if (!first.includes(missing[0])) offer.certain = missing[0];
    }
    return offer;
}

// The pending effects have already been cleared by the time the new
// offer arrives. The previous public action survives through the draft
export function houseDiscard(room) {
    return !!room.conspiratorEffects?.length || Object.values(room.roleHistory ?? {}).some(h =>
        h?.round === room.roundNumber - 1 && h.districts?.some(d => d.district === "conspirators_house"));
}

// A scheduled role would be face up if any open slot remains.
// Its absence there proves the House took it before the ordered draw
export function knownHouseDiscard({room, setup}, house = houseDiscard(room)) {
    if (!house || !setup.rules.predictableDiscard || !room.characterFace.length) return;
    const roles = room.characterInGame;
    const scheduled = roles[(room.roundNumber - 1) % roles.length];
    if (!room.characterFace.includes(scheduled)) return scheduled;
}

// The first normal construction consumes the warrant even if the Magistrate
// cannot accept it. Sacrifices and restorations bypass that check entirely
function checkedBuild(history) {
    if (!history) return false;
    const replacements = history.districts.filter(d => d.district === "necropolis").length
        + history.actions.filter(a => a.type === "restore").length;
    return history.builds.filter(b => !b.framework).length > replacements;
}

export function firstBuildMarked(room, role = room.currentCharacter) {
    if (room.phase < 2 || role !== room.currentCharacter || !room.magistrated?.includes(role)) return false;
    const history = room.roleHistory?.[role];
    return history?.round !== room.roundNumber || !checkedBuild(history);
}

export function observeDuel(view, draft) {
    const {room, player, slot} = view;
    const currentDraft = draft?.round === room.roundNumber && draft?.slot === slot ? draft : null;
    let duel = currentDraft?.duel;
    if (room.phase === 1 && player.choose?.length && Object.keys(room.playerCharacter).length === 2) {
        if (player.action === "choose") {
            duel = player.character.length ? {...duel, opener: player.character[0], second: [...player.choose]} : duelOffer(view, draft);
        } else if (!duel && player.action === "discard") {
            // A replacement bot can reconstruct the latest offer from its own seat
            const offers = [...player.choose, player.character.at(-1)];
            const choose = room.characterInGame.filter(id => offers.includes(id));
            duel = player.character.length === 1 ? duelOffer({...view, player: {...player, choose}}, draft)
                : {second: choose};
        }
    }
    return duel;
}

// A replacement can know only what the current seat actually observed
export function observeTurn(api, memory, {room, player, slot}) {
    let {turn, shaman, peek} = memory;
    const evidence = {};
    // Observe our own starting city. A late join cannot infer it from
    // the current build limit (e.g. a Stable does not use that limit).
    if (room.phase === 1) turn = null;
    if (room.phase === 2 && (turn?.id !== room.turnId || turn?.slot !== slot))
        turn = {id: room.turnId, slot, size: room.tookResource ? null : api.getCityDistrictCount(room.playerDistricts[slot])};
    if (turn?.id === room.turnId && turn?.slot === slot) evidence.startCitySize = turn.size;
    const revision = room.stateRevision;
    // The unused Shaman row goes straight back on top. Forget
    // it on any gap in observation, including a draw by a rival
    if (shaman && shaman.slot === slot && shaman.turn === room.turnId && shaman.revision + 1 === revision &&
        shaman.count === room.districtDeckCount && shaman.discard === room.districtDiscardCount &&
        room.phase === 2 && room.currentCharacter === "3_4" && player.action == null &&
        player.hand.at(-1)?.type === shaman.kept) {
        if (!shaman.observed) evidence.shamanTop = shaman.cards[0];
        evidence.shamanRow = true;
        evidence.peek = shaman.cards;
        shaman.observed = true;
        shaman.revision = revision;
    } else shaman = null;
    if (room.phase === 2 && peek?.turn === room.turnId && peek?.revision + 1 === revision &&
        peek.count === room.districtDeckCount) evidence.peek = peek.cards;
    peek = room.phase === 3 && player.action === "district-peek"
        ? {turn: room.turnId, revision, count: room.districtDeckCount, cards: structuredClone(player.choose)} : null;
    Object.assign(memory, {turn, shaman, peek});
    return evidence;
}

export function draftDiscards({room, player, setup}, firstPick, players) {
    const house = houseDiscard(room);
    const fullOffer = firstPick && players >= 4 &&
        player.choose.length === Math.min(players + 1, room.characterInGame.length - 1) &&
        Object.values(room.playerCharacter).every(ids => !ids.length);
    const missing = fullOffer
        ? room.characterInGame.filter(r => !player.choose.includes(r)) : room.characterFace;
    // The crown knows the face-down discard even when a Theater
    // prevents us from carrying the draft tree into the turn
    const excluded = house || room.characterInGame.length > players + 1
        ? missing.filter(r => !room.characterFace.includes(r)) : [];
    const forced = knownHouseDiscard({room, setup}, house);
    if (forced && !excluded.includes(forced)) excluded.push(forced);
    const scheduled = setup.rules.predictableDiscard && room.characterInGame[(room.roundNumber - 1) % room.characterInGame.length];
    return {house, excluded, randomDiscards: house ? [] : missing.filter(r => r !== scheduled)};
}

export function rememberShaman(memory, {room, player, slot}, decision) {
    const revision = room.stateRevision;
    if (decision.event === "shaman-keep" && player.choose.length > 1) {
        const index = decision.args[0];
        const cards = player.choose.filter((_, i) => i !== index);
        memory.shaman = {slot, turn: room.turnId, revision, kept: player.choose[index].type,
            cards: structuredClone(cards), discard: room.districtDiscardCount,
            count: room.districtDeckCount + cards.length};
    }
}

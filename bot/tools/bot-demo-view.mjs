// Local demo only. The seated practice host must opt in to see bot details.
// Never attach this projection to the room, a bot's view or the status route.
export function sendDemoState(channel, game, clients, viewers, payload, control = {}) {
    const {room, state} = game;
    if (control.round !== room.roundNumber || !room.phase) {
        control.round = room.roundNumber;
        control.choiceDiscards = {};
    }
    if (control.pending) {
        const {event, slot, turnId, types} = control.pending;
        const gain = event === "take-card" ? payload.resourceGain : payload.abilityGain;
        if (gain?.slot === slot && gain.turnId === turnId && gain.cards === 1) {
            (control.choiceDiscards[slot] ??= []).push(...types);
            control.pending = null;
        }
    }
    const host = room.hostId;
    const practice = control.playerId != null;
    const eligible = practice ? host === control.playerId && room.playerSlots.includes(host)
        : room.spectators.has(host) && !room.playerSlots.includes(host);
    if (room.phase && eligible && room.onlinePlayers.has(host) && !clients.has(host) && viewers.delete(host)) {
        const personal = {...payload, canToggleDemoView: true};
        if (control.showInfo ?? !practice) {
            personal.demoView = botDetails(room, state, clients);
            if (control.choiceDiscards && Object.keys(control.choiceDiscards).length)
                personal.demoView.choiceDiscards = structuredClone(control.choiceDiscards);
        }
        channel.send(host, "state", personal);
    }
    if (viewers.size) channel.send(viewers, "state", payload);
}

function botDetails(room, state, clients) {
    const hands = {}, roles = {};
    room.playerSlots.forEach((id, slot) => {
        if (!clients.has(id)) return;
        const player = state.players[slot];
        hands[slot] = player.hand.map(card => card.type);
        roles[slot] = room.playerCharacter[slot].map((card, i) => card === 0 ? player.character[i] : null);
    });
    // Returning the random discard to the final chooser clears discarded,
    // while the round's random history still records that original card.
    const hiddenDiscard = state.discarded === null ? state.randomDiscards?.[room.characterFace.length] : state.discarded?.[0];
    const details = {hands, roles, hiddenDiscard: hiddenDiscard ?? null};
    // A paid-off token is no longer in play even if its identity is still
    // recorded privately until the next round.
    if (state.trueBlackmailed && room.blackmailed?.includes(state.trueBlackmailed))
        details.trueBlackmailed = state.trueBlackmailed;
    return details;
}

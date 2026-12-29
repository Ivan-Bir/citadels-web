import {observeBlackmail, observeExposure, observeHands, observeWarrants, settleExposure} from "./memory.mjs";
import {observeDiscard, pendingDiscard} from "./discard.mjs";
import {drawProfile, initialCounts} from "./draw.mjs";

// The transport binds send to one authenticated player. A command never
// supplies the sender's identity or access to another player's connection.
export function createBotClient({userId, send}, bot) {
    if (!userId || typeof send !== "function") throw new TypeError("Expected a player session");
    return createObserver(userId, bot, send);
}

export function createObserver(userId, bot, send) {
    let room, setup, player, last, ownHand, wizardChoice, inspection, blackmail;
    let knownHands = {};
    let seenBy = {};
    let warrantHistory;
    let discard, pending, prepared;
    let witchHistory;
    let startingCounts, startingOdds;
    const mirrorCopies = new Set();
    // All seats settle their private messages before the next command, even
    // when it isn't their turn. A swap can deliver the new hand before state.
    function flush() {
        ownHand = player?.hand?.map(card => card.type);
        if (Object.keys(seenBy).length)
            seenBy = settleExposure(seenBy, ownHand, room.playerHand[room.playerSlots.indexOf(userId)]);
        if (!pending && room?.phase === 3 && room.playerSlots[room.currentPlayer] === userId &&
            player?.chooseSource === "districtDeck" && player.choose?.length)
            pending = {event: "unresolved", types: player.choose.map(card => card.type)};
    }
    function observation() {
        if (!room?.phase || !player?.hand || !setup) return;
        const slot = room.playerSlots.indexOf(userId);
        if (slot < 0 || room.currentPlayer !== slot) return;
        const revision = room.stateRevision;
        if (!Number.isSafeInteger(revision)) return;
        // The Bandit's first mark changes only the private packet
        if (last?.revision === revision && last.banditDraft === player.banditDraft) return;
        flush();
        return {slot, room, player, setup, knownHands: structuredClone(knownHands),
            seenBy: structuredClone(seenBy),
            warrantHistory: structuredClone(warrantHistory),
            witchHistory: witchHistory && {picks: witchHistory.picks, chances: witchHistory.chances},
            knownDiscard: [...(discard?.knownDiscard ?? [])], inventoryAdjustments: {...discard?.adjustments},
            blackmail: structuredClone(blackmail), startingCounts, startingOdds, mirrorCopies: new Set(mirrorCopies)};
    }

    // Live rooms commit only after the rules have accepted the command and
    // before processing the resulting batch of public and private events
    function commit(move) {
        const slot = room.currentPlayer, revision = room.stateRevision;
        if (move.event === "take-character" && player.character?.length === 0 &&
            room.characterInGame?.includes("1_2") && Object.keys(room.playerCharacter).length === 2) {
            const rival = Object.keys(room.playerCharacter).map(Number).find(id => id !== slot);
            const user = room.playerSlots[rival];
            if (user != null) {
                witchHistory ??= {rival, user, picks: 0, chances: 0};
                witchHistory.round = room.roundNumber;
                witchHistory.offered = player.choose.includes("1_2") &&
                    (room.king !== slot || player.choose[move.args[0]] !== "1_2");
            }
        }
        pending = pendingDiscard(player, slot, move);
        if (move.event === "wizard-choose-card" && player.action === "wizard-card-action" &&
            player.choose?.[move.args[0]]) {
            wizardChoice = {target: room.targetSlot, remaining: player.choose
                .filter((_, index) => index !== move.args[0]).map(c => c.type)};
        }
        if (room.phase === 3 && player.choose && room.targetSlot != null) {
            const target = room.targetSlot;
            if (move.event === "spy-cards-end" && player.action === "spy-cards")
                inspection = {target, type: "spy", cards: player.choose.map(c => c.type)};
            if (move.event === "shaman-card" && player.action === "shaman-card")
                inspection = {target, type: "shaman-take", cards: player.choose
                    .filter((_, i) => i !== move.args[0]).map(c => c.type)};
            if (move.event === "shaman-return" && player.action === "shaman-return" && player.choose[move.args[0]])
                inspection = {target, type: "shaman-return", cards: [player.choose[move.args[0]].type]};
        }
        last = {revision, banditDraft: player.banditDraft};
    }

    // Offline matches still use the same observer with a synchronous policy
    function prepare() {
        if (prepared) return prepared;
        const view = observation();
        if (!view) return;
        const move = bot.decide(view);
        if (!move || move.revision !== room.stateRevision) return;
        prepared = {slot: view.slot, room, player, move};
        return prepared;
    }
    return {
        flush, observation, commit,
        prepare,
        receive(event, data) {
            if (event === "game-setup") {
                prepared = undefined;
                setup = structuredClone(data);
                if (bot && setup) {
                    startingCounts = Object.freeze(initialCounts(setup));
                    startingOdds = Object.freeze(drawProfile(startingCounts));
                }
                mirrorCopies.clear();
                knownHands = {};
                seenBy = {};
                discard = pending = undefined;
                blackmail = undefined;
                warrantHistory = undefined;
                witchHistory = undefined;
                wizardChoice = null;
                ownHand = null;
            }
            if (event === "player-state") {
                if (player?.banditDraft !== data.banditDraft) prepared = undefined;
                player = structuredClone(data);
            }
            if (event !== "state") return;
            if (room && data.stateRevision < room.stateRevision) return;
            if (room?.stateRevision !== data.stateRevision) {
                prepared = undefined;
                const slot = data.playerSlots.indexOf(userId);
                seenBy = observeExposure(seenBy, room, data, slot, ownHand);
                knownHands = observeHands(knownHands, room, data, slot, ownHand, wizardChoice, inspection);
                inspection = null;
                discard = observeDiscard(discard, room, data, slot, pending, mirrorCopies);
                pending = undefined;
                blackmail = observeBlackmail(blackmail, room, data, slot);
                if (data.characterInGame?.includes("1_3"))
                    warrantHistory = observeWarrants(warrantHistory, room, data, slot);
                if (witchHistory) {
                    const {rival, user, round, offered} = witchHistory;
                    if (!data.phase || slot < 0 || data.playerSlots[rival] !== user)
                        witchHistory = undefined;
                    else if (data.phase >= 2 && round === data.roundNumber && data.playerCharacter?.[rival]) {
                        // Rank one has already been called. A missing Witch in a
                        // six-card offer may have been the random discard
                        const picked = data.playerCharacter[rival].includes("1_2");
                        if (offered || picked) witchHistory.chances++;
                        if (picked) witchHistory.picks++;
                        witchHistory.round = null;
                    }
                }
                wizardChoice = null;
            }
            if (data.mirrorBuild?.instanceId) mirrorCopies.add(data.mirrorBuild.instanceId);
            room = structuredClone(data);
            if (!room.phase || !room.playerSlots.includes(userId)) {
                prepared = undefined;
                player = null;
                witchHistory = undefined;
                warrantHistory = undefined;
                last = null;
                mirrorCopies.clear();
                knownHands = {};
                seenBy = {};
                discard = pending = undefined;
                ownHand = null;
            }
        },

        // Flush after the complete batch: state and player-state may arrive in either order.
        act(decision = prepare()) {
            if (!decision || decision !== prepared) return false;
            const {slot, move} = decision;
            const revision = room.stateRevision;
            if (!room.phase || room.currentPlayer !== slot || room.playerSlots[slot] !== userId ||
                move.revision !== revision || decision.player.banditDraft !== player.banditDraft) return false;
            prepared = undefined;
            commit(move);
            send(move.event, ...move.args);
            return true;
        }
    };
}

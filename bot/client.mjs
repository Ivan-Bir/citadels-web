import {observeBlackmail, observeHands} from "./memory.mjs";
import {observeDiscard, pendingDiscard} from "./discard.mjs";
import {drawProfile, initialCounts} from "./draw.mjs";

// The transport binds send to one authenticated player. A command never
// supplies the sender's identity or access to another player's connection.
export function createBotClient({userId, send}, bot) {
    if (!userId || typeof send !== "function") throw new TypeError("Expected a player session");
    let room, setup, player, last, ownHand, wizardChoice, blackmail;
    let knownHands = {};
    let discard, pending;
    let startingCounts, startingOdds;
    const mirrorCopies = new Set();
    // All seats settle their private messages before the next command, even
    // when it isn't their turn. A swap can deliver the new hand before state.
    function flush() {
        ownHand = player?.hand?.map(card => card.type);
        if (!pending && room?.phase === 3 && room.playerSlots[room.currentPlayer] === userId &&
            player?.chooseSource === "districtDeck" && player.choose?.length)
            pending = {event: "unresolved", types: player.choose.map(card => card.type)};
    }
    return {
        flush,
        receive(event, data) {
            if (event === "game-setup") {
                setup = structuredClone(data);
                startingCounts = setup && Object.freeze(initialCounts(setup));
                startingOdds = setup && Object.freeze(drawProfile(startingCounts));
                mirrorCopies.clear();
                knownHands = {};
                discard = pending = undefined;
                blackmail = undefined;
                wizardChoice = null;
                ownHand = null;
            }
            if (event === "player-state") player = structuredClone(data);
            if (event !== "state") return;
            if (room && data.stateRevision < room.stateRevision) return;
            if (room?.stateRevision !== data.stateRevision) {
                const slot = data.playerSlots.indexOf(userId);
                knownHands = observeHands(knownHands, room, data, slot, ownHand, wizardChoice);
                discard = observeDiscard(discard, room, data, slot, pending, mirrorCopies);
                pending = undefined;
                blackmail = observeBlackmail(blackmail, room, data, slot);
                wizardChoice = null;
            }
            if (data.mirrorBuild?.instanceId) mirrorCopies.add(data.mirrorBuild.instanceId);
            room = structuredClone(data);
            if (!room.phase || !room.playerSlots.includes(userId)) {
                player = null;
                last = null;
                mirrorCopies.clear();
                knownHands = {};
                discard = pending = undefined;
                ownHand = null;
            }
        },

        // Flush after the complete batch: state and player-state may arrive in either order.
        act() {
            if (!room?.phase || !player?.hand || !setup) return false;
            const slot = room.playerSlots.indexOf(userId);
            if (slot < 0 || room.currentPlayer !== slot) return false;
            // The Bandit's initial selection changes only the personal message.
            const {stateRevision: revision} = room;
            if (!Number.isSafeInteger(revision)) return false;
            if (last && last.revision === revision && last.banditDraft === player.banditDraft) return false;
            flush();
            const move = bot.decide({slot, room, player, setup, knownHands: structuredClone(knownHands),
                knownDiscard: [...(discard?.knownDiscard ?? [])], inventoryAdjustments: {...discard?.adjustments},
                blackmail: structuredClone(blackmail), startingCounts, startingOdds, mirrorCopies: new Set(mirrorCopies)});
            if (!move || move.revision !== revision) return false;
            pending = pendingDiscard(player, slot, move);
            if (move.event === "wizard-choose-card" && player.action === "wizard-card-action" &&
                player.choose?.[move.args[0]]) {
                wizardChoice = {target: room.targetSlot, remaining: player.choose
                    .filter((_, index) => index !== move.args[0]).map(c => c.type)};
            }
            last = {revision, banditDraft: player.banditDraft};
            send(move.event, ...move.args);
            return true;
        }
    };
}

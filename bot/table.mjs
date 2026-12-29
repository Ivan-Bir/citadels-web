import {randomUUID} from "node:crypto";
import api from "../public/setup.js";
import {maskHistory} from "../room-privacy.js";
import {createObserver} from "./client.mjs";
import {draftDiscards, observeDuel, observeTurn, rememberShaman} from "./observations.mjs";
import {hiddenOffers, resolveOffer} from "./private-choice.mjs";
import {actionDelay} from "./timing.mjs";

// Only game facts belong in a task. The host may be a spectator and the
// engine's public state also carries profiles, account IDs and chat
const fields = [
    "roundNumber", "turnId", "phase", "stateRevision", "currentPlayer", "currentCharacter", "targetSlot",
    "playerGold", "playerHand", "playerDistricts", "playerCharacter", "playerScore", "playerScoreDetails",
    "king", "citySize", "ender", "characterFace", "characterInGame", "skippedRoles", "roleHistory",
    "tookResource", "buildDistricts", "incomeAction", "districtDeckCount", "districtDiscardCount",
    "tax", "blackmailed", "magistrated", "robbed", "assassined", "witched", "witchedstate", "spyTarget",
    "buildingBan", "nextRoundBuildingBan", "theaterAction", "seerReturnSlot", "puppeteerMarks",
    "banditMarks", "banditShareSlot", "conspiratorEffects", "rankEightAction", "timer",
    "mirrorBuild", "payoutReceipts", "roleEffects", "cityAction", "resourceGain", "abilityGain"
];

function board(data, alias) {
    const result = Object.fromEntries(fields.filter(k => k in data).map(k => [k, data[k]]));
    result.playerSlots = data.playerSlots.map(alias);
    for (const key of ["roleHistory", "rankEightAction", "puppeteerMarks"])
        if (result[key]) result[key] = maskHistory(result[key], alias);
    return result;
}

// An inspection belongs to the bot alone. A worker gets its own cards,
// ordinary draft/deck choices and no live or remembered human offer.
// Apply this boundary before caching any frames for a host handoff
const playerFields = ["hand", "action", "character", "chooseSource", "artistAction", "banditDraft",
    "conspiratorTargets", "moneylenderPoints", "puppeteerGuesses", "shamanForbiddenKind",
    "trueBlackmailed", "trueMagistrated"];

function workerView(view, room, knownHands) {
    const own = view.player;
    const player = Object.fromEntries(playerFields.filter(k => k in own).map(k => [k, own[k]]));
    const privateOffer = room.phase === 3 && hiddenOffers.has(own.action);
    if (room.phase === 1 || !privateOffer && own.action !== "spy-cards" &&
        ["districtDeck", "districtPeek"].includes(own.chooseSource)) player.choose = own.choose;
    return {...view, player, knownHands, privateOffer, mirrorCopies: [...view.mirrorCopies]};
}

function validArgument(value) {
    return value === null || Number.isSafeInteger(value) || typeof value === "boolean" ||
        (typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value)) ||
        (Array.isArray(value) && value.every(Number.isSafeInteger));
}

// Keep previous-round observations and just this round's draft inputs.
// A replacement worker can rebuild trees locally, including Maps and
// non-enumerable branches. No client-provided memory is ever accepted
function record(seat, {id, view, observation}, move) {
    const {room, player, slot} = view;
    observeTurn(api, seat.turn, view);
    rememberShaman(seat.turn, observation, move);
    if (room.phase !== 1 && room.phase !== 1.5) return;
    const choice = room.phase === 1 ? player.choose[move.args[0]] : move.args[0];
    seat.frames.push({view, choice});
    seat.key = id + "/" + move.args[0];
    if (room.phase === 1) {
        const duel = observeDuel(view, seat.facts);
        const players = Object.keys(room.playerCharacter).length;
        const discard = player.action === "discard";
        if (discard && duel) duel.ban = choice;
        const randomDiscards = discard ? seat.facts?.randomDiscards ?? [] :
            draftDiscards(view, room.king === slot && !player.character.length, players).randomDiscards;
        seat.facts = {round: room.roundNumber, slot, duel, randomDiscards};
    }
}

export function createBotTable({room, state, send, dispatch, allowed}) {
    const seats = new Map(), aliases = new Map();
    function alias(id) {
        if (id == null) return null;
        if (!aliases.has(id)) aliases.set(id, "seat-" + aliases.size);
        return aliases.get(id);
    }

    // A seat can change hands between a draft pick and host recovery.
    // Only the same bot may still have its cards shown in a past frame
    function visibleHands(view) {
        return Object.fromEntries(Object.entries(view.knownHands).filter(([slot]) => {
            const id = room.playerSlots[slot];
            return room.botIds.includes(id) && aliases.has(id) && aliases.get(id) === view.room.playerSlots[slot];
        }));
    }

    let task, timer, queued = false, batch;
    function current(job) {
        if (!job || job !== task || !room.phase || job.host !== room.hostId ||
            !room.onlinePlayers.has(job.host)) return false;
        const {slot, player, room: before} = job.view;
        return room.currentPlayer === slot && room.stateRevision === before.stateRevision &&
            seats.get(room.playerSlots[slot]) === job.seat && player.banditDraft === state.players[slot]?.banditDraft;
    }

    function cancel() {
        clearTimeout(timer);
        task = timer = undefined;
    }

    function schedule() {
        if (!queued) {
            queued = true;
            queueMicrotask(flush);
        }
    }

    function flush() {
        queued = false;
        for (const {observer} of seats.values()) observer.flush();
        if (current(task)) return;
        cancel();
        const host = room.hostId;
        if (!room.phase || !room.onlinePlayers.has(host)) return;
        const seat = seats.get(room.playerSlots[room.currentPlayer]);
        const observation = seat?.observer.observation();
        if (!observation) return;
        const view = workerView(observation, room, visibleHands(observation));
        if (seat.round !== room.roundNumber) {
            seat.round = room.roundNumber;
            seat.previous = seat.facts;
            seat.frames = [];
            seat.key = null;
        }
        const id = randomUUID();
        task = {host, id, seat, view, observation, startedAt: Date.now()};
        // A page may disappear between computing a reply and sending it
        timer = setTimeout(() => {
            if (task?.id !== id) return;
            cancel();
            schedule();
        }, 65000);
        timer.unref();
        send(host, "bot-task", {id, view, key: seat.key, turn: seat.turn, previous: seat.previous});
    }

    function deliver(userId, event, data) {
        if (userId == null) {
            for (const {observer} of seats.values()) observer.receive(event, data);
        } else seats.get(userId)?.observer.receive(event, data);
        schedule();
    }

    function apply(job, move) {
        if (!current(job)) return;
        cancel();
        // The rules can emit several updates synchronously. Confirm the
        // command first, then let observers consume those updates in order
        batch = [];
        try {
            dispatch(job.view.slot, move.event, move.args);
            if (room.stateRevision !== job.view.room.stateRevision ||
                state.players[job.view.slot]?.banditDraft !== job.view.player.banditDraft) {
                job.seat.observer.commit(move);
                record(job.seat, job, move);
            }
        } catch {
            // A malformed reply must not escape the asynchronous callback
            send(job.host, "message", "Не удалось выполнить действие бота. Повторяем расчёт.");
        } finally {
            const events = batch;
            batch = null;
            for (const args of events) deliver(...args);
            schedule();
        }
    }

    return {
        connect(userId) {
            seats.set(userId, {observer: createObserver(alias(userId)), turn: {}});
        },
        disconnect(userId) {
            if (task?.seat === seats.get(userId)) cancel();
            seats.delete(userId);
        },
        clear() {
            cancel();
            seats.clear();
            aliases.clear();
        },
        receive(userId, event, payload, administrative = false) {
            if (administrative) {
                // A join, timer pause or host change invalidates the job
                // but cannot change a previously inspected deck
                for (const {turn} of seats.values()) {
                    for (const peek of [turn.peek, turn.shaman]) {
                        if (peek && peek.revision + 2 === payload.stateRevision) peek.revision++;
                    }
                }
            }
            const data = event === "state" ? board(payload, alias) : payload;
            if (batch) batch.push([userId, event, structuredClone(data)]);
            else deliver(userId, event, data);
        },
        recover(user, id) {
            if (!current(task) || task.host !== user || task.id !== id || task.answered) return;
            const frames = task.seat.frames.map(({view, choice}) =>
                ({view: {...view, knownHands: visibleHands(view)}, choice}));
            send(user, "bot-history", {id, frames});
        },
        answer(user, id, event, args) {
            const job = task;
            if (!current(job) || user !== job.host || id !== job.id || job.answered ||
                typeof event !== "string" || !Array.isArray(args) || args.length > 16 || !args.every(validArgument)) return;
            const move = job.view.privateOffer
                ? event === "rate-offer" && resolveOffer(api, job.observation, args)
                : {event, args};
            if (!move || !allowed(move.event)) return;
            job.answered = true;
            clearTimeout(timer);
            const delay = actionDelay({...job.view, move}, {startedAt: job.startedAt});
            timer = setTimeout(() => apply(job, move), delay);
            timer.unref();
        }
    };
}

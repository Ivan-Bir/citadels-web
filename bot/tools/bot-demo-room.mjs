import {appendFileSync} from "node:fs";
import api from "../../public/setup.js";
import {createBot} from "../index.mjs";
import {createBotClient} from "../client.mjs";
import {choiceDiscard} from "../discard.mjs";
import {sendDemoState} from "./bot-demo-view.mjs";

export function demoRoom(GameState, {practice, botCount = practice ? 4 : 5, botFactory = createBot,
    paused, roomId, preset, traceFile, status}) {
    const humanSlot = 4;
    const {delay} = status;
    return class extends GameState {
        constructor(host, data, channel, registry) {
            const clients = new Map();
            const control = {playerId: practice ? host : null, showInfo: !practice};
            let demo;
            const transport = {...channel, send(target, event, payload) {
                const viewers = new Set();
                for (const id of typeof target === "string" ? [target] : target) {
                    const client = clients.get(id);
                    if (client) client.receive(event, payload);
                    else viewers.add(id);
                }
                if (demo && event === "state") sendDemoState(channel, demo, clients, viewers, payload, control);
                else if (viewers.size) channel.send(viewers, event, payload);
            }};
            super(host, data, transport, registry);
            if (data.roomId !== roomId || status.phase !== "waiting") return;
            demo = this;
            status.phase = "seating";
            this.room.publicMode = false;
            this.room.demoPaused = paused;
            let timer;
            this.userEventHandlers["demo-info"] = (user, visible) => {
                if (user !== this.room.hostId || !this.room.phase || typeof visible !== "boolean" ||
                    (practice && (user !== host || !this.room.playerSlots.includes(user)))) return;
                control.showInfo = visible;
                const {gameSetup, ...publicRoom} = this.room;
                transport.send(user, "state", publicRoom);
            };
            this.userEventHandlers["demo-pause"] = (user, paused) => {
                if (user !== this.room.hostId || !this.room.phase || typeof paused !== "boolean" ||
                    paused === this.room.demoPaused || !["playing", "player", "paused"].includes(status.phase)) return;
                this.room.demoPaused = paused;
                const {gameSetup, ...publicRoom} = this.room;
                transport.send(this.room.onlinePlayers, "state", publicRoom);
                schedule();
            };
            const abort = this.userEventHandlers["abort-game"];
            this.userEventHandlers["abort-game"] = user => {
                abort(user);
                if (!this.room.phase && this.room.gameEndReason === "aborted") {
                    clearTimeout(timer);
                    status.phase = "aborted";
                }
            };
            const schedule = () => {
                const room = this.room;
                clearTimeout(timer);
                status.round = room.roundNumber;
                if (!room.phase) {
                    Object.assign(status, {phase: room.gameEndReason, winners: room.winnerPlayers, scores: room.playerScore});
                    console.log(status);
                    return;
                }
                for (const client of clients.values()) client.flush();
                const waiting = practice && room.playerSlots[room.currentPlayer] === host;
                status.phase = room.demoPaused ? "paused" : waiting ? "player" : "playing";
                if (status.phase === "playing") timer = setTimeout(advance, delay);
            };
            const advance = () => {
                const room = this.room;
                const id = room.playerSlots[room.currentPlayer];
                if (!room.phase || room.demoPaused || (practice && id === host)) return schedule();
                if (!clients.get(id)?.act()) {
                    status.phase = "stalled";
                    console.error("No action at revision", room.stateRevision);
                    return;
                }
                status.steps++;
                schedule();
            };
            const dispatch = this.userEvent;
            this.userEvent = (user, event, args) => {
                const {stateRevision, currentPlayer, playerSlots, phase, turnId} = this.room;
                const acting = phase && playerSlots[currentPlayer] === user;
                if (acting && phase === 3) {
                    const types = choiceDiscard(this.state.players[currentPlayer], event, args?.[0]);
                    if (types?.length) control.pending = {slot: currentPlayer, event, types, turnId};
                }
                dispatch(user, event, args);
                control.pending = null;
                if (practice && acting && user === host && this.room.stateRevision !== stateRevision) {
                    status.steps++;
                    schedule();
                }
            };
            // The first spectator has joined by the time the microtask runs.
            queueMicrotask(() => {
                if (practice) {
                    this.userEvent(host, "players-join", [humanSlot]);
                    if (this.room.playerSlots[humanSlot] !== host) {
                        status.phase = "seating-failed";
                        return;
                    }
                }
                for (let i = 0; i < botCount; i++) {
                    const slot = practice && i >= humanSlot ? i + 1 : i;
                    const userId = "bot-" + slot;
                    const send = (event, ...args) => this.userEvent(userId, event, args);
                    const bot = botFactory(api);
                    clients.set(userId, createBotClient({userId, send}, {
                        decide(view) {
                            const move = bot.decide(view);
                            if (traceFile && move) {
                                const {room, player} = view;
                                appendFileSync(traceFile, JSON.stringify({step: status.steps + 1, round: room.roundNumber,
                                    slot, role: room.currentCharacter, gold: room.playerGold,
                                    tax: room.tax, king: room.king, face: room.characterFace,
                                    choices: player.chooseSource === "districtDeck" ? player.choose?.map(c => c.type) : undefined,
                                    handCounts: room.playerHand, scores: room.playerScore,
                                    hand: player.hand.map(c => c.type), city: room.playerDistricts[slot].map(c => c.type),
                                    move}) + "\n", {mode: 0o600});
                            }
                            return move;
                        }
                    }));
                    this.userJoin({userId, userName: "Бот " + "АБВГДЕЖЗ"[i]});
                    send("players-join", slot);
                }
                this.userEvent(host, "start-game", [preset.characters, preset.districts.unique, null, preset.timer,
                    preset.districts.basic, {starting: preset.starting, rules: preset.rules}]);
                status.players = this.room.playerSlots.filter(id => id != null).length;
                status.preventRepeatedRandomDiscard = this.room.gameSetup?.rules.preventRepeatedRandomDiscard;
                status.unique = this.room.gameSetup?.districts.unique;
                status.initialDeckCount = this.room.districtDeckCount;
                schedule();
            });
        }
    };
}

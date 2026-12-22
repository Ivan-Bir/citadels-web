import {pathToFileURL} from "node:url";
import {botPreset} from "./bot-preset.mjs";
import {adaptiveFactories} from "../strategies.mjs";
import {createBot} from "../index.mjs";
import {createBotClient} from "../client.mjs";
import setup from "../../public/setup.js";
import support from "../../test-support/game.cjs";

const {createRoom, timer} = support;
const preset = botPreset();

export function playMatch({players = 5, config = players === 5 ? preset : setup.getDefaultSetup(players),
    onDecision, factories = [], seed, dealSeed, crown, onDeal, onEnd, onState} = {}) {
    const errors = setup.getStartErrors(config, players);
    if (errors.length) throw new Error(errors.join(" "));
    for (const n of [seed, dealSeed]) {
        if (n !== undefined && (!Number.isInteger(n) || n < 1 || n >= 2147483647))
            throw new RangeError("Seed must be an integer from 1 to 2147483646");
    }
    if (crown !== undefined) {
        if (!Number.isInteger(crown) || crown < 0 || crown >= players) throw new RangeError("Invalid crown seat");
        const reduction = config.starting.firstCrownReduction;
        if (reduction.cards || reduction.gold) throw new Error("Fixed seats require equal starting resources");
    }
    let randomSeed = dealSeed ?? seed;
    let dealt = false;
    const clients = new Map();
    const counts = {};
    let room, error;
    const {game} = createRoom(players, (target, event, data) => {
        // GameState emits setup after dealing districts, before the first
        // character discard. Keep the audit separate from every bot's view.
        if (event === "game-setup" && !dealt) {
            dealt = true;
            if (crown !== undefined) game.room.king = game.state.firstCrownSlot = crown;
            if (dealSeed !== undefined) randomSeed = seed;
            if (onDeal) {
                const types = cards => cards.map(card => card.type);
                onDeal({hands: Object.values(game.state.players).map(p => types(p.hand)),
                    deck: types(game.state.districtDeck)});
            }
        }
        if (event === "state") {
            room = structuredClone(data);
            onState?.(room);
        }
        if (event === "message" || event === "setup-error") error = new Error(JSON.stringify(data));
        for (const id of typeof target === "string" ? [target] : target)
            clients.get(id)?.receive(event, data);
    });
    // GameState draws randomness synchronously. Only seed its commands, not
    // the policies: different amounts of bot work must not reshuffle the deck.
    function dispatch(userId, event, args) {
        if (randomSeed === undefined) return game.userEvent(userId, event, args);
        const previous = Math.random;
        try {
            Math.random = () => randomSeed === undefined ? previous() :
                (randomSeed = randomSeed * 16807 % 2147483647) / 2147483647;
            game.userEvent(userId, event, args);
        } finally {
            Math.random = previous;
        }
    }
    for (const [slot, userId] of game.room.playerSlots.entries()) {
        if (userId == null) continue;
        const session = {
            userId,
            send(event, ...args) {
                counts[event] = (counts[event] || 0) + 1;
                dispatch(userId, event, args);
            }
        };
        const bot = (factories[slot] ?? createBot)(setup);
        // Full decision traces are for this local simulator only.
        clients.set(userId, createBotClient(session, {
            decide(view) {
                const decision = bot.decide(view);
                onDecision?.(decision, view);
                return decision;
            }
        }));
    }
    dispatch("host", "start-game", [config.characters, config.districts.unique, null, timer,
        config.districts.basic, {rules: config.rules, starting: config.starting}]);
    for (let steps = 0; steps < 4000; steps++) {
        if (error) throw error;
        if (!room.phase) {
            if (room.gameEndReason !== "completed" || !room.winnerPlayers?.length)
                throw new Error("Game ended without a winner");
            onEnd?.(room);
            return {rounds: room.roundNumber, winners: room.winnerPlayers,
                scores: room.playerScore, counts, steps};
        }
        const user = room.playerSlots[room.currentPlayer];
        for (const client of clients.values()) client.flush();
        if (!clients.get(user)?.act()) throw new Error("No new decision for " + user + " at revision " + room.stateRevision);
    }
    throw new Error("Exceeded command limit: " + JSON.stringify({round: room.roundNumber, counts}));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const trace = process.argv.includes("--trace");
    const factories = process.argv.includes("--late-tempo") ? Array(5).fill(adaptiveFactories[2]) : [];
    console.log(playMatch({config: botPreset(process.argv), factories, onDecision: trace ? (decision, {slot, room}) => {
        console.log(JSON.stringify({round: room.roundNumber, slot, ...decision}));
    } : undefined}));
}

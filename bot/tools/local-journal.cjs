"use strict";
const {randomUUID} = require("node:crypto");
const fs = require("node:fs");
const {homedir} = require("node:os");
const {join} = require("node:path");

const directory = process.env.CITADELS_JOURNAL_DIR || join(homedir(), ".local", "share", "citadels-web", "bot-games");
const fields = [
    "roundNumber", "turnId", "phase", "stateRevision", "currentPlayer", "currentCharacter", "targetSlot",
    "playerGold", "playerHand", "playerScore", "playerScoreDetails", "playerDistricts", "playerCharacter",
    "king", "citySize", "ender", "characterFace", "characterInGame", "skippedRoles", "roleHistory",
    "tookResource", "buildDistricts", "incomeAction", "districtDeckCount", "districtDiscardCount",
    "tax", "blackmailed", "magistrated", "robbed", "assassined", "witched", "witchedstate",
    "buildingBan", "nextRoundBuildingBan", "theaterAction", "seerReturnSlot", "puppeteerMarks",
    "banditMarks", "banditShareSlot", "gameEndReason", "winnerPlayers"
];
const pick = (object, keys) => Object.fromEntries(keys.map(key => [key, object[key]]));

// History references people both directly and as {slot, user} pairs
function withoutIds(key, value) {
    if (["user", "actor", "userId", "playerId"].includes(key) || key === "target" && typeof value === "string") return;
    return value;
}

function view(player) {
    const cards = list => list?.map(c => typeof c === "string" ? c :
        pick(c, ["type", "cost", "kind", "buildDiscount", "wizard", "decoration"]));
    return {...pick(player, ["action", "character", "chooseSource", "trueMagistrated", "trueBlackmailed",
        "banditDraft", "moneylenderPoints", "shamanForbiddenKind", "artistAction"]),
        hand: cards(player.hand), choose: cards(player.choose)};
}

// Commands use card indexes, seat numbers, role IDs and a small vocabulary
// of choices. Never archive arbitrary messages or extra client objects
function argument(value) {
    if (Number.isSafeInteger(value) || typeof value === "boolean") return value;
    if (Array.isArray(value)) return value.filter(Number.isSafeInteger);
    if (typeof value === "string" && /^(?:[1-9]_[1-4]|yes|no|coins?|cards?|hand|city|special|select|apply)$/.test(value))
        return value;
    return null;
}

function selection(player, event, args) {
    if (event === "take-character" || event === "discard-character") return player.choose?.[args[0]];
    if (player.choose && Number.isInteger(args[0])) return player.choose[args[0]]?.type;
    if (["build", "build-mirror", "framework-action", "museum-action", "laboratory-action", "flea-market-action"]
        .includes(event)) return player.hand?.[args[0]]?.type;
}

// One server-only journal per game. The snapshot retains its file key and
// sealed bot commands. Nothing is added to the room or player messages
function createJournal(game, dir = directory) {
    const {room, state} = game;
    let file, owner;
    const journal = {
        join() {
            if (!file && room.phase) journal.start(true);
        },
        start(resuming = false) {
            file = owner = undefined;
            if (!room.phase) return;
            const humans = humanSlots();
            if (!humans.length || !room.playerSlots.some(id => id && room.botIds.includes(id))) return;
            protect(() => {
                fs.mkdirSync(dir, {recursive: true, mode: 0o700});
                const previous = resuming && state.localJournal;
                if (previous && /^[0-9TZ_-]{20,30}-[a-f0-9-]{36}$/.test(previous.key)
                    && fs.existsSync(join(dir, previous.key + ".jsonl"))) {
                    file = join(dir, previous.key + ".jsonl");
                } else {
                    const key = new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID();
                    file = join(dir, key + ".jsonl");
                    fs.writeFileSync(file, "", {mode: 0o600, flag: "wx"});
                    state.localJournal = {key, hidden: [], step: 0};
                }
                // In a shared game only retain the public record
                if (humans.length === 1) owner = room.playerSlots[humans[0]];
                const {characters, districts, starting, rules, timer} = room.gameSetup || {};
                write({type: resuming ? "resume" : "start", version: 1,
                    setup: {characters, districts, starting, rules, timer}});
            });
        },
        record(slot, event, args, apply) {
            if (!file || !room.phase || event === "send-emote") return apply();
            const player = state.players[slot];
            const revision = room.stateRevision, draft = player?.banditDraft;
            const bot = room.botIds.includes(room.playerSlots[slot]);
            const personal = !bot && owner != null && room.playerSlots[slot] === owner && humanSlots().length === 1;
            const move = protect(() => {
                const entry = {
                    type: "decision", slot, bot, event, revision, round: room.roundNumber,
                    turn: room.turnId, phase: room.phase, role: room.currentCharacter
                };
                if (personal && player) entry.before = structuredClone(view(player));
                if (event === "timeout" || event === "skip-empty-turn")
                    entry.automatic = player?.action || "end-turn";
                if (bot || personal) {
                    entry.args = args.map(argument);
                    if (player) entry.selected = selection(player, event, args);
                }
                return entry;
            });
            // Do not catch or repeat a game action if the recorder fails
            const result = apply();
            if (move && (room.stateRevision !== revision || player?.banditDraft !== draft)) protect(() => {
                move.step = ++state.localJournal.step;
                if (bot) {
                    state.localJournal.hidden.push({step: move.step, args: move.args, selected: move.selected});
                    delete move.args;
                    delete move.selected;
                }
                write(move);
                if (!room.phase) {
                    write({type: "finish", botCommands: state.localJournal.hidden});
                    delete state.localJournal;
                    const completed = file;
                    file = owner = undefined;
                    require("./journal-report.cjs").writeReport(completed);
                }
            });
            return result;
        }
    };
    function humanSlots() {
        return room.playerSlots.flatMap((id, slot) => id && !room.botIds.includes(id) ? [slot] : []);
    }
    function write(entry) {
        const humans = humanSlots();
        const seat = humans.length === 1 && owner != null && room.playerSlots.indexOf(owner) === humans[0]
            ? humans[0] : null;
        const row = {at: new Date().toISOString(), ...entry, humanSlots: humans,
            player: seat == null || !state.players[seat] ? undefined : view(state.players[seat]),
            room: pick(room, fields)};
        fs.appendFileSync(file, JSON.stringify(row, withoutIds) + "\n", {
            flag: fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW
        });
    }
    function protect(fn) {
        try { return fn(); }
        catch (error) {
            console.warn("Citadels local journal unavailable", error.code || error.message);
            file = owner = undefined;
        }
    }
    return journal;
}

module.exports = {createJournal, directory};

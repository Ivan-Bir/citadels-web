// Headless five-seat tournament. Only the match harness sees the deal audit.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {availableParallelism} from "node:os";
import {pathToFileURL} from "node:url";
import {isMainThread, Worker, workerData, parentPort} from "node:worker_threads";
import {strategies, strategyFactories, variants, variantFactories, adaptive, adaptiveFactories} from "../strategies.mjs";
import {isResourceDistrict} from "../development.mjs";
import api from "../../public/setup.js";
import {playMatch} from "./bot-match.mjs";

const config = api.parseSetup(readFileSync(new URL("../setup-v1.json", import.meta.url), "utf8"));
Object.assign(config.districts.unique, {arsenal: 3, old_chest: 3});
config.rules.preventRepeatedRandomDiscard = true;
const seedFor = text => createHash("sha256").update(text).digest().readUInt32LE(0) % 2147483646 + 1;
const builds = new Set(["build", "build-mirror", "framework-action", "build-necropolis", "build-den-of-thieves"]);

// Keep В on its original schedule. Labels identify rotating participants,
// while the original factory retains the policy's phase changes and memory.
function controlLineup(equal) {
    const factories = [];
    const profiles = Array.from("АБВГД", (label, i) => {
        const tempo = equal || i === 2;
        const profile = tempo ? adaptive[2] : strategies[4];
        factories.push(tempo ? adaptiveFactories[2] : strategyFactories[4]);
        return {...profile, policy: profile.id, id: profile.id + "_" + i, name: label + " · " + profile.name};
    });
    return {profiles, factories};
}

const lineups = new Map([
    [false, {profiles: strategies, factories: strategyFactories}],
    [true, {profiles: variants, factories: variantFactories}],
    ["adaptive", {profiles: adaptive, factories: adaptiveFactories}],
    ["control-mixed", controlLineup(false)],
    ["control-equal", controlLineup(true)]
]);

export function getLineup(key) {
    if (!lineups.has(key)) throw new Error("Unknown tournament lineup: " + key);
    return lineups.get(key);
}

// Five relabelings of a cycle and their reversals: each profile occupies
// each seat twice, with every other profile among its two predecessors five times.
export function seating(block, interval) {
    const base = [0, 1, 3, 2, 4];
    const names = base.map(id => base.indexOf(id));
    if (block) {
        for (let i = names.length - 1; i > 0; i--) {
            const j = seedFor("seats/" + block + "/" + i) % (i + 1);
            [names[i], names[j]] = [names[j], names[i]];
        }
    }
    if (interval >= 5) base.reverse();
    return base.map(id => names[(id + interval) % 5]);
}

// Observe the same public event once, before fan-out to the five seats.
// One-time receipts may already be gone by the next decision.
function trackDevelopment(stats) {
    let revision = -1, reached = false;
    for (const s of stats) Object.assign(s, {setupRound: null, firstSetup: false, colorGold: 0,
        districtGold: 0, districtCards: 0, districtCosts: 0});
    return room => {
        if (room.stateRevision <= revision) return;
        revision = room.stateRevision;
        const color = room.districtIncome, resource = room.resourceGain;
        if (color) stats[color.slot].colorGold += color.gold;
        if (resource) {
            stats[resource.slot].districtGold += Math.max(0, resource.gold - 2);
            stats[resource.slot].districtCards += Math.max(0, resource.cards - 1);
        }
        for (const r of room.payoutReceipts ?? []) {
            if (!r.district || r.slot == null) continue;
            stats[r.slot].districtGold += Math.max(0, r.gold ?? 0);
            stats[r.slot].districtCards += Math.max(0, r.cards ?? 0);
            stats[r.slot].districtCosts += Math.max(0, -(r.gold ?? 0));
        }
        for (let i = 0; i < stats.length; i++) {
            const s = stats[i];
            if (!s.setupRound && api.getCityDistrictCount(room.playerDistricts[i]) >= room.citySize - 1) {
                s.setupRound = room.roundNumber;
                s.firstSetup = !reached;
                reached = true;
            }
        }
    };
}

function measure(seats, dealSeed, seed, crown, onDeal, lineup) {
    const stats = seats.map(() => ({firstPicks: 0, roles: Array(9).fill(0), built: 0, buildTurns: 0,
        turns: 0, taxed: 0, coins: 0, cards: 0, killed: 0, robbed: 0, swapped: 0, hitRounds: 0}));
    const owners = new Map();
    const lastHit = Array(5).fill(0);
    let lastTurn, lastBuild, initialOffer, final;
    const {factories} = getLineup(lineup);
    const result = playMatch({config, factories: seats.map(id => factories[id]), dealSeed, seed, crown, onDeal,
        onState: lineup ? trackDevelopment(stats) : undefined,
        onDecision(move, {slot, room, player}) {
            const s = stats[slot];
            const {event, args} = move;
            if (event === "take-character") {
                if (slot === room.king) {
                    s.firstPicks++;
                    owners.clear();
                    if (room.roundNumber === 1) {
                        assert.equal(slot, crown);
                        initialOffer = player.choose.join(",");
                    }
                }
                const role = player.choose[args[0]];
                owners.set(role, slot);
                s.roles[Number(role[0]) - 1]++;
                return;
            }
            if (room.turnId !== lastTurn) {
                s.turns++;
                lastTurn = room.turnId;
            }
            if (lastBuild) {
                if (room.turnId === lastBuild.turn && room.tax > lastBuild.tax)
                    stats[lastBuild.slot].taxed += room.tax - lastBuild.tax;
                lastBuild = null;
            }
            if (builds.has(event)) {
                if (s.lastBuild !== room.turnId) s.buildTurns++;
                s.lastBuild = room.turnId;
                s.built++;
                lastBuild = {slot, turn: room.turnId, tax: room.tax};
            }
            if (event === "take-resources") s[args[0] === "coins" ? "coins" : "cards"]++;
            const hit = (seat, type) => {
                if (seat == null || seat === slot) return;
                stats[seat][type]++;
                if (lastHit[seat] !== room.roundNumber) stats[seat].hitRounds++;
                lastHit[seat] = room.roundNumber;
            };
            if (event === "kill-character") hit(owners.get(args[0]), "killed");
            if (event === "rob-character") hit(owners.get(args[0]), "robbed");
            if (event === "exchange-hand") hit(args[0], "swapped");
        },
        onEnd(room) { final = room; }
    });
    assert.ok(initialOffer && final.ender != null);
    const rows = stats.map((s, seat) => {
        delete s.lastBuild;
        assert.equal(s.roles.reduce((a, b) => a + b, 0), result.rounds);
        const winner = result.winners.includes(seat);
        if (lineup) {
            const city = final.playerDistricts[seat];
            s.resourceDistricts = city.filter(c => isResourceDistrict(c.type)).length;
            s.specialDistricts = city.filter(c => api.getDistrictType(c) === 9).length;
            const {bonuses, nominal, total} = final.playerScoreDetails[seat];
            assert.equal(total, result.scores[seat]);
            assert.equal(nominal + bonuses.reduce((n, b) => n + b.points, 0), total);
            s.bonuses = Object.fromEntries(bonuses.map(b => [b.id, b.points]));
            s.specialPoints = bonuses.reduce((n, b) => n +
                (api.districts[b.id]?.type === 9 && b.id !== "secret_vault" ? b.points : 0), 0);
        }
        return {...s, strategy: seats[seat], seat, win: winner ? 1 / result.winners.length : 0,
            score: result.scores[seat], size: api.getCityDistrictCount(final.playerDistricts[seat]),
            gold: final.playerGold[seat], hand: final.playerHand[seat], firstCity: final.ender === seat};
    });
    return {seed, crown, initialOffer, rows, rounds: result.rounds, steps: result.steps, tie: result.winners.length > 1};
}

export function runBlock(block, sets = 20, progress = () => {}, lineup = false, passes = 1) {
    const dealSeed = seedFor("districts/" + block);
    let deal, checked = 0;
    const games = [];
    for (let section = 0; section < 10 * passes; section++) {
        const interval = section % 10;
        const pass = Math.floor(section / 10);
        const seats = seating(block, interval);
        for (let pair = 0; pair < sets; pair++) {
            const seed = seedFor(["roles", block, interval, pair + pass * sets].join("/"));
            let offer;
            for (let crown = 0; crown < 5; crown++) {
                const game = measure(seats, dealSeed, seed, crown, start => {
                    const signature = JSON.stringify(start);
                    deal ??= signature;
                    assert.equal(signature, deal, "Starting hands or district deck changed");
                    checked++;
                }, lineup);
                offer ??= game.initialOffer;
                assert.equal(game.initialOffer, offer, "First set of roles changed between crown seats");
                games.push({interval, ...(passes > 1 ? {pass} : {}), ...game});
            }
        }
        progress(games.length);
    }
    assert.equal(checked, games.length);
    const {hands, deck} = JSON.parse(deal);
    assert.ok(hands.length === 5 && hands.every(hand => hand.length === 4) && deck.length === 80);
    return {block, dealSeed, dealId: createHash("sha256").update(deal).digest("hex"), hands, checked, games};
}

async function tournament(lineup, passes) {
    const blocks = Array(10);
    let next = 0;
    async function runWorker() {
        while (next < blocks.length) {
            const block = next++;
            const worker = new Worker(new URL(import.meta.url), {workerData: {block, tournament: true, lineup, passes}});
            await new Promise((resolve, reject) => {
                worker.on("message", message => {
                    if (message.games) blocks[block] = message;
                    else if (message.done % 500 === 0) console.error("block", block + 1, message.done);
                });
                worker.on("error", reject);
                worker.on("exit", code => code || !blocks[block] ? reject(new Error("Block failed: " + block)) : resolve());
            });
        }
    }
    const workers = Math.min(10, Math.max(1, availableParallelism() - 2));
    await Promise.all(Array.from({length: workers}, runWorker));
    assert.equal(new Set(blocks.map(b => b.dealId)).size, 10);
    assert.equal(blocks.reduce((n, b) => n + b.checked, 0), 10000 * passes);
    const {profiles} = getLineup(lineup);
    process.stdout.write(JSON.stringify({strategies: profiles, config, blocks}) + "\n");
}

if (!isMainThread && workerData?.tournament === true) {
    const result = runBlock(workerData.block, 20, done => parentPort.postMessage({done}), workerData.lineup, workerData.passes);
    parentPort.postMessage(result);
} else if (isMainThread && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const options = process.argv.slice(2).filter(arg => arg !== "--double");
    if (options.length > 1) throw new Error("Choose one tournament lineup");
    const lineup = !options.length ? false : options[0] === "--variants" ? true : options[0].replace(/^--/, "");
    getLineup(lineup);
    await tournament(lineup, process.argv.includes("--double") ? 2 : 1);
}

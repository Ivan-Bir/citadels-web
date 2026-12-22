import {parseArgs} from "node:util";
import {pathToFileURL} from "node:url";
import {createBot} from "../index.mjs";
import {playMatch} from "./bot-match.mjs";

const seats = 5;

// In a comparison the candidate plays every seat on the same initial deal.
// Award one win per game, split equally in the case of a tie.
export function runSeries({games = 100, seed = 1, against} = {}) {
    if (!Number.isSafeInteger(games) || games < 1 || (against && games % seats))
        throw new RangeError("Use a positive game count, divisible by five for comparisons");
    if (against && typeof against !== "function") throw new TypeError("Expected a bot factory");
    const results = Array.from({length: seats}, () => ({wins: 0, points: 0}));
    let min = Infinity, max = 0, rounds = 0, commands = 0, ties = 0;
    const candidate = {wins: 0, points: 0};
    for (let i = 0; i < games; i++) {
        const deal = seed + (against ? Math.floor(i / seats) : i);
        const slot = i % seats;
        const factories = Array(seats).fill(against ?? createBot);
        factories[slot] = createBot;
        let result;
        try {
            result = playMatch({seed: deal, factories});
            if (!result.winners.length) throw new Error("Game has no winner");
        } catch (cause) {
            throw new Error("Failed game " + (i + 1) + ", seed " + deal + ", candidate seat " + slot, {cause});
        }
        min = Math.min(min, result.rounds);
        max = Math.max(max, result.rounds);
        rounds += result.rounds;
        commands += result.steps;
        if (result.winners.length > 1) ties++;
        for (const [seat, stats] of results.entries()) {
            const win = result.winners.includes(seat) ? 1 / result.winners.length : 0;
            stats.wins += win;
            stats.points += result.scores[seat];
            if (against && seat === slot) {
                candidate.wins += win;
                candidate.points += result.scores[seat];
            }
        }
    }
    return {games, seed, deals: against ? games / seats : games, ties, commands,
        rounds: {min, max, mean: rounds / games},
        bySeat: results.map(s => ({winRate: s.wins / games, meanScore: s.points / games})),
        ...(against ? {candidate: {winRate: candidate.wins / games, meanScore: candidate.points / games}} : {})};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const {values} = parseArgs({options: {
        games: {type: "string", default: "100"}, seed: {type: "string", default: "1"}, against: {type: "string"}
    }});
    const against = values.against && (await import(pathToFileURL(values.against))).createBot;
    if (values.against && typeof against !== "function") throw new Error("Module must export createBot");
    console.log(JSON.stringify(runSeries({games: Number(values.games), seed: Number(values.seed), against}), null, 2));
}

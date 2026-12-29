import {firstBuildMarked} from "./observations.mjs";

const defaultActionDelay = 1500;

const opening = new Set(["kill-character", "bewitch-character", "magistrate-character", "puppeteer-swap"]);
const construction = new Set(["build", "build-mirror", "build-den-of-thieves", "cardinal-sell"]);

function thinkingTime({room, player, move: {event}, slot}, random) {
    if (opening.has(event)) return 3000 + 2000 * random();
    if (event === "threat-character") return 2000 + 2000 * random();
    if (event === "blackmailed-response") return 2000 + 1000 * random();
    if (event === "blackmailed-open" || event === "magistrate-open") {
        // Only the responding token owner knows the side. Both sides
        // span the same range, with a slight bias toward a longer reveal
        const real = event === "magistrate-open" ? player.trueMagistrated : player.trueBlackmailed;
        const u = random();
        return 3000 + 2000 * u + (real === room.currentCharacter ? 1500 * u * (1 - u) : 0);
    }
    const building = construction.has(event);
    const passing = event === "end-turn" && player.hand.length && !room.buildingBan && room.buildDistricts > 0;
    if ((building || passing) && firstBuildMarked(room) && !room.playerCharacter[slot].includes("1_3"))
        return 1000 + 2000 * random();
    if (building || event === "build-necropolis" || event === "framework-action") return 1000;
    return defaultActionDelay;
}

// Leave time for the server to accept a reply and for subsequent
// commands in the same main turn. Disabled timers have a null deadline
export function actionDelay(decision, {random = Math.random, now = Date.now(), startedAt = now} = {}) {
    const elapsed = Math.max(0, now - startedAt);
    const delay = Math.max(0, Math.round(thinkingTime(decision, random)) - elapsed);
    const {timer} = decision.room;
    if (timer?.ownerSlot !== decision.slot || !Number.isFinite(timer.endsAt)) return delay;
    const remaining = timer.endsAt - now;
    const reserve = timer.kind === "main" ? Math.max(250, Math.ceil(remaining / 2)) : 250;
    return Math.max(0, Math.min(delay, remaining - reserve));
}

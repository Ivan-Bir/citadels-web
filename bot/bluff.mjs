// Reproducible variation from our private hand, independent of the
// engine's random draws and any other player's hidden information
export function privateDraw(ctx) {
    let seed = ctx.room.roundNumber;
    for (const card of ctx.player.hand)
        for (const letter of card.type) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619);
    return (seed >>> 0) / 2 ** 32;
}

// A refusal on the genuine token can take the whole purse
// A bluff earns at most the fee, and only when the victim pays
export function varyThreat(ctx, ranked) {
    const [real, bluff] = ranked;
    // Two empty spaces can already be a finishing turn for a Scholar
    // or Wizard. Keep the highest-impact real target in a close race
    if (ctx.players < 4 || ctx.room.phase !== 2 || ctx.closest <= 2 || !ctx.player.hand.length ||
        !(real?.score > 0 && bluff?.score > 0)) return ranked;
    const usual = real.score + 0.5 * (bluff.bluffScore ?? 0);
    const reversed = bluff.score + 0.5 * (real.bluffScore ?? 0);
    const floor = 0.65;
    const chance = 0.5 * Math.min(1, Math.max(0, reversed / usual - floor) / (1 - floor));
    return privateDraw(ctx) < chance ? [bluff, real, ...ranked.slice(2)] : ranked;
}

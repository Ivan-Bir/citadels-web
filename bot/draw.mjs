// Unknown cards include hidden hands and the unknown discard. Treat their
// positions as exchangeable, never as the actual contents of the draw pile.
export function initialCounts(setup) {
    return {...setup.districts?.basic, ...setup.districts?.unique};
}

export function unseenDistricts({room, player, setup, knownHands, knownDiscard, inventoryAdjustments, mirrorCopies, startingCounts}) {
    const counts = {...(startingCounts ?? initialCounts(setup))};
    for (const [type, delta] of Object.entries(inventoryAdjustments ?? {}))
        counts[type] = Math.max(0, (counts[type] ?? 0) + delta);
    const remove = type => {
        if (counts[type] > 0) counts[type]--;
    };
    for (const card of player.hand) remove(card.type);
    for (const type of knownDiscard ?? []) remove(type);
    for (const cards of Object.values(knownHands ?? {})) cards.forEach(remove);
    for (const city of Object.values(room.playerDistricts)) {
        for (const card of city) {
            if (mirrorCopies?.has(card.instanceId)) {
                remove("mirror_hall");
                continue;
            }
            remove(card.type);
            for (const exhibit of card.exposition ?? []) remove(exhibit.type);
        }
    }
    return {counts, total: Object.values(counts).reduce((sum, n) => sum + n, 0)};
}

// Probability of one or more hits when sampling without replacement.
export function hitChance(total, hits, seen) {
    if (total <= 0 || hits <= 0 || seen <= 0) return 0;
    if (total - hits < seen) return 1;
    let miss = 1;
    for (let i = 0; i < seen; i++) miss *= (total - hits - i) / (total - i);
    return 1 - miss;
}

export function combinations(n, k) {
    if (k > n || k < 0) return 0;
    k = Math.min(k, n - k);
    let result = 1;
    for (let i = 1; i <= k; i++) result = result * (n - i + 1) / i;
    return result;
}

// On very large decks the probability still fits even when the number
// of physical draws does not. Only those draws need logarithms
function groupWeight(total, selected) {
    const ways = combinations(total, selected);
    if (Number.isFinite(ways)) return (...groups) =>
        groups.reduce((product, [n, k]) => product * combinations(n, k), 1) / ways;
    const log = [0];
    for (let i = 1; i <= total; i++) log.push(log[i - 1] + Math.log(i));
    const choose = (n, k) => log[n] - log[k] - log[n - k];
    const denominator = choose(total, selected);
    return (...groups) => Math.exp(groups.reduce((sum, pair) => sum + choose(...pair), -denominator));
}

// Return the probability of missing, grouped by the number of known
// discards consumed. This also lets a second search follow a failed first.
function misses(size, hits, draw, discard, known, knownHits, recycled, next) {
    if (!known || !recycled) return (1 - hitChance(size, hits, draw)) * (next ? next(0) : 1);
    const probability = groupWeight(discard, recycled);
    let miss = 0;
    for (let k = Math.max(0, recycled - (discard - known)); k <= Math.min(recycled, known - knownHits); k++) {
        const weight = probability([known - knownHits, k], [discard - known, recycled - k]);
        miss += weight * (1 - hitChance(size, hits, draw - k)) * (next ? next(k) : 1);
    }
    return Math.min(1, miss);
}

// Cards in the unseen pool are exchangeable, but known discards can only
// appear after the deck runs out. Condition on how many of those cards are
// in the recycled part of the draw. The remaining slots all sample the same
// unknown pool without replacement, including across the shuffle boundary.
export function drawSample(view, requested) {
    if (!Number.isSafeInteger(requested) || requested < 0) throw new RangeError("Invalid draw size");
    const {room, knownDiscard = [], peek = []} = view;
    const unseen = view.unseen ?? unseenDistricts(view);
    const deck = room.districtDeckCount ?? unseen.total;
    const discard = room.districtDiscardCount ?? knownDiscard.length;
    const seen = Math.min(requested, deck + discard, unseen.total + knownDiscard.length);
    const recycled = Math.max(0, seen - deck);
    const known = recycled ? knownDiscard : [];
    const top = peek.slice(0, Math.min(deck, seen)).map(card => card.type);
    const counts = known.length ? {...unseen.counts} : unseen.counts;
    for (const type of known) counts[type] = (counts[type] ?? 0) + 1;
    const total = unseen.total + known.length;
    function chance(types, hits, kept = seen) {
        if (!kept || !hits) return 0;
        if (!top.length && !known.length) return hitChance(total, hits, kept);
        const unknown = unseen.total - top.length;
        const topHits = top.filter(type => types.has(type)).length;
        const knownHits = known.filter(type => types.has(type)).length;
        const randomHits = hits - topHits - knownHits;
        if (kept === seen) return topHits ? 1 : 1 - misses(unknown, randomHits,
            seen - top.length, discard, known.length, knownHits, recycled);
        // The Bandit takes a random subset after the full draw. Condition on
        // how many retained positions came from the preview and the reshuffle
        const middle = seen - top.length - recycled;
        const probability = groupWeight(seen, kept);
        let miss = 0;
        for (let i = 0; i <= Math.min(top.length - topHits, kept); i++) {
            for (let j = Math.max(0, kept - i - middle); j <= Math.min(recycled, kept - i); j++) {
                const weight = probability([top.length - topHits, i], [recycled, j], [middle, kept - i - j]);
                miss += weight * misses(unknown, randomHits, kept - i, discard, known.length, knownHits, j);
            }
        }
        return Math.max(0, Math.min(1, 1 - miss));
    }
    return {counts, total, seen, chance, uniform: !top.length && !known.length};
}

// At draft time an ability can be followed by an ordinary card resource.
// If even the funded search missed, every cheaper out is still available.
// Rejected Scholar cards are misses too, even if recycled straight away.
export function followUpChance(view, first, funded, width, affordable, rejected) {
    const {districtDeckCount: deck, districtDiscardCount: discard} = view.room;
    const known = view.knownDiscard ?? [];
    const unseen = view.unseen ?? unseenDistricts(view);
    const count = types => [...types].reduce((n, type) => n + (unseen.counts[type] ?? 0), 0);
    const knownCount = types => known.filter(type => types.has(type)).length;
    const recycled = Math.max(0, first - deck);
    const left = deck + discard - first;
    const next = Math.min(width, left + rejected);
    const fromDiscard = Math.max(0, next - Math.max(0, deck - first));
    if (!next || !affordable.size) return 0;
    const remainingHits = count(affordable), knownHits = knownCount(affordable);
    const firstMiss = nextStep => misses(unseen.total, count(funded), first, discard, known.length,
        knownCount(funded), recycled, nextStep);
    const missed = firstMiss();
    if (!missed) return 0;
    const both = firstMiss(k => {
        // When the first draw already shuffled the pile, all remaining
        // cards are in the new deck. Only fresh rejects can follow it.
        const size = unseen.total - first + k;
        if (recycled) {
            const rest = Math.min(left, next);
            return misses(size, remainingHits, rest, discard - recycled, known.length - k, knownHits, rest);
        }
        return misses(size, remainingHits, next, discard + rejected, known.length + rejected, knownHits, fromDiscard);
    });
    return Math.max(0, Math.min(1, 1 - both / missed));
}

export function sampleOdds(sample, match, kept) {
    const types = sample.uniform ? null : new Set();
    let hits = 0;
    for (const type in sample.counts) {
        if (sample.counts[type] && match(type)) {
            types?.add(type);
            hits += sample.counts[type];
        }
    }
    const chance = sample.chance(types, hits, kept);
    return {total: sample.total, seen: sample.seen, hits, chance, missChance: 1 - chance};
}

export function districtCard(api, type) {
    const {type: kind, cost} = api.districts[type];
    return {type, kind, cost};
}

// Enumerate unordered draws only when the number of distinct hands is
// small. Weight by physical copies, including repeated district types
export function eachDrawGroup(api, {counts, total, uniform}, seen, visit) {
    if (!uniform || seen <= 1 || seen > 6) return false;
    const types = Object.keys(counts).filter(type => counts[type]);
    const ways = combinations(total, seen);
    const branches = Math.min(ways, combinations(types.length + seen - 1, seen));
    if (!ways || branches > 1800) return false;
    const hand = [];
    function draw(start, left, weight) {
        if (!left) {
            visit(hand.slice(), weight / ways);
            return;
        }
        for (let i = start; i < types.length; i++) {
            const type = types[i];
            const count = Math.min(left, counts[type]);
            for (let n = 1; n <= count; n++) {
                hand.push(districtCard(api, type));
                draw(i + 1, left - n, weight * combinations(counts[type], n));
            }
            hand.length -= count;
        }
    }
    draw(0, seen, 1);
    return true;
}

// Arbitrary predicates apply to one candidate. The event is seeing at
// least one matching copy, irrespective of how many cards may be kept.
export function drawOdds(api, view, {seen = 2, match}) {
    return sampleOdds(drawSample(view, seen), type => match(districtCard(api, type)));
}

// A multi-card draw may hit more than one type.
export function drawProfile(counts, seen = 2) {
    const total = Object.values(counts).reduce((n, count) => n + count, 0);
    return Object.fromEntries(Object.entries(counts).map(([type, count]) =>
        [type, hitChance(total, count, seen)]));
}

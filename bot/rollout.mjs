import { privateCards } from "./draft-features.mjs";
import { tableBoard } from "./table-features.mjs";
import { prepare, decodeNetwork, rankIndex } from "./network.mjs";
import { tableState } from "./position-weights.mjs";
import { districtCard } from "./draw.mjs";
import { context } from "./position.mjs";
import { knownHouseDiscard } from "./observations.mjs";
import { play, chooseCard } from "./actions.mjs";
import { draftTree, conditionDraft } from "./scenarios.mjs";
import { withForecast } from "./roles.mjs";
import { distribution, planAttack } from "./read-table.mjs";
import { tactics } from "./tactics.mjs";
import { finance } from "./finance.mjs";
// The shared game rules run with an isolated random stream and no live room
const net = decodeNetwork(tableState);
const turns = 14;
const delta = 0.24;
const prior = 1.24;
function generator(x) {
    return () => {
        x = (Math.imul(1664525, x) + 1013904223) >>> 0;
        return x / 4294967296;
    };
}
// Deal without replacement. The unseen pool has already removed known
// cards, museum displays, public builds and observed discards
function sample(ctx, rng) {
    const deck = [];
    const { room, api, rivals, slot, player } = ctx;
    for (const [type, n] of Object.entries(ctx.unseen.counts))
        for (let j = 0; j < n; j++) deck.push(districtCard(api, type));
    for (let j = deck.length - 1; j > 0; j--) {
        const i = Math.floor(rng() * (j + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const hands = { [slot]: player.hand };
    for (const p of rivals) {
        const cards = p.known.map((type) => districtCard(api, type));
        while (cards.length < p.cards && deck.length) cards.push(deck.pop());
        if (cards.length !== p.cards) return null;
        hands[p.slot] = cards;
    }
    return {
        hands,
        deck: deck.slice(0, room.districtDeckCount),
        discard: deck.slice(room.districtDeckCount).concat((ctx.knownDiscard || []).map((id) => districtCard(api, id))),
    };
}
// The selected path is used to set up the hypothetical round, never
// handed to any of its policies. Each plays from its own synthetic seat
function run(ctx, o, z, sample, i, createSimulation) {
    const game = createSimulation(generator(i + 124949));
    const { room: r, state: s } = game;
    const { room, api, setup, pickOrder, slot, weights } = ctx;
    const { deck, hands, discard } = structuredClone(sample);
    const roles = room.characterInGame;
    const names = room.playerSlots.map((u, j) => (u == null ? null : "v" + j));
    Object.assign(r, {
        phase: 1,
        playerSlots: names,
        playerGold: { ...room.playerGold },
        playerHand: { ...room.playerHand },
        playerDistricts: structuredClone(room.playerDistricts),
        playerScore: { ...room.playerScore },
        playerScoreDetails: structuredClone(room.playerScoreDetails ?? {}),
        king: room.king,
        turnId: room.turnId,
        roundNumber: room.roundNumber,
        stateRevision: room.stateRevision,
        timerSettings: { enabled: false },
        characterInGame: roles.slice(),
        characterFace: room.characterFace.slice(),
        citySize: room.citySize,
        tax: room.tax,
        districtDeckCount: deck.length,
        districtDiscardCount: discard.length,
        buildingBan: room.buildingBan,
        currentCharacter: "0",
        puppeteerMarks: [],
        banditMarks: {},
        banditShareSlot: null,
        nextRoundBuildingBan: room.nextRoundBuildingBan,
        magistrated: [],
        blackmailed: [],
        currentPlayer: pickOrder[4],
    });
    const role = (id) => roles[rankIndex(id)];
    const main = z.who.map(role);
    const rest = role(z.rest),
        hidden = roles.filter((k) => !r.characterFace.includes(k) && !main.includes(k) && k !== rest);
    Object.assign(s, {
        playersCount: 5,
        gameRules: setup.rules,
        maxDistricts: room.citySize,
        currentIndCharacter: 0,
        theaterQueue: [],
        theaterExchanges: [],
        theaterCursor: 0,
        districtDeck: deck,
        districtDiscard: discard,
        draftOrder: pickOrder.slice(0, 4),
        characterDeck: [main[4], rest],
        randomDiscards: [...r.characterFace, ...hidden],
        discarded: hidden,
        previousRandomDiscards: [],
        nextDistrictId: 5000,
    });
    const knownDiscard = knownHouseDiscard(ctx);
    const memories = {};
    for (const [j, id] of pickOrder.entries()) {
        const c = main[j];
        const points = r.playerScoreDetails[id]?.bonuses?.find((x) => x.id === "moneylender")?.points ?? 0;
        s.players[id] = {
            hand: hands[id],
            character: j === 4 ? [] : [c],
            action: j === 4 ? "choose" : null,
            moneylenderPoints: points,
        };
        if (j < 4) s.characterRoles[c] = id;
        r.playerCharacter[id] = j === 4 ? [] : [0];
        const offers = roles.filter((k) => main.slice(j).includes(k) || k === rest);
        const info = (memories[id] = {
            offers,
            before: pickOrder.slice(0, j),
            firstSlot: pickOrder[0],
            lastPickSlot: pickOrder[4],
            unusedRole: j === 4 ? rest : undefined,
            hiddenDiscards: !j ? hidden : knownDiscard ? [knownDiscard] : [],
        });
        if (c[0] <= "2" && c !== "1_4" && c !== "2_3" && c !== "2_4") {
            const earlier = {
                ...room,
                playerCharacter: Object.fromEntries(pickOrder.map((k, v) => [k, v < j ? [0] : []])),
                currentPlayer: id,
            };
            const start = context(api, {
                room: earlier,
                slot: id,
                setup,
                player: { hand: hands[id], character: [], choose: offers, action: "choose" },
            });
            info.tree = draftTree({ ...start, weights }, [], c)?.get(c);
        }
    }
    game.slotEventHandlers["take-character"](pickOrder[4], 0);
    let steps = 0;
    while (r.phase && r.roundNumber === room.roundNumber) {
        const id = r.currentPlayer,
            player = s.players[id],
            d = memories[id];
        const other = id !== slot;
        const current = context(api, {
            slot: id,
            player,
            room: r,
            setup,
            unusedRole: d.unusedRole,
            hiddenDiscards: d.hiddenDiscards,
            knownHands: {},
        });
        current.weights = weights;
        if (d.tree && player.character.includes(d.tree.role)) {
            current.scenario = conditionDraft(d.tree, current);
            if (current.scenario) current.outlook = d.tree.outlook;
        }
        if (!other) {
            current.fiveSeat = true;
            current.seatOdds = distribution(current, o.table);
        }
        const acting = withForecast(current, r.currentCharacter, d);
        const special = other ? null : tactics(acting) ?? planAttack(acting, d);
        const move = r.phase === 3 ? chooseCard(acting) : special ?? play(acting, d);
        const action = other ? move : finance(acting, move);
        if (++steps > 120) return null;
        game.slotEventHandlers[action.event](id, ...action.args);
    }
    const top = Math.max(...ctx.rivals.map((p) => r.playerScore[p.slot]));
    const gap = r.playerScore[slot] - top;
    if (!r.phase)
        return (
            0.92 * (r.winnerPlayers.includes(slot) ? 1 / r.winnerPlayers.length : 0) + 0.08 / (1 + Math.exp(-gap / 3))
        );
    function score(p) {
        return (
            r.playerScore[p] +
            0.65 * Math.min(5, r.playerGold[p]) +
            0.8 * Math.min(2, r.playerHand[p]) +
            2.2 * api.getCityDistrictCount(r.playerDistricts[p]) +
            Number(r.king === p)
        );
    }
    const own = score(slot) + 1.65;
    const seats = ctx.pickOrder.map((id) => {
        const city = r.playerDistricts[id];
        return {
            slot: id,
            city,
            points: r.playerScore[id],
            left: r.citySize - api.getCityDistrictCount(city),
            cards: r.playerHand[id],
            gold: r.playerGold[id],
        };
    });
    const at = seats.findIndex((p) => p.slot === r.king);
    const order = seats.slice(at).concat(seats.slice(0, at));
    const id = order.findIndex((p) => p.slot === slot);
    const x = tableBoard(api, setup, r.roundNumber, r.buildingBan, r.tax, order, id);
    const cf = prepare(net, [...x, ...privateCards(api, setup, order[id], s.players[slot].hand)])([])[0];
    const v = 0.24 + cf;
    if (ctx.closest > 1)
        return 0.72 * v + 0.28 / (1 + ctx.rivals.reduce((a, p) => a + Math.exp((score(p.slot) - own) / 4), 0));
    return 1 / (1 + ctx.rivals.reduce((a, p) => a + Math.exp((score(p.slot) - own) / 4), 0));
}
export function fiveSeatPlayout(createSimulation) {
    return (ctx, ranking) => playout(ctx, ranking, createSimulation);
}

function playout(ctx, ranking, createSimulation) {
    const { me, room } = ctx;
    if (
        !ranking[0]?.table?.paths ||
        !room.playerSlots ||
        room.buildingBan ||
        ctx.gap > 13 ||
        (ctx.closest <= 2 && me.left > 3)
    )
        return;
    const late = ctx.closest === 1;
    const top = ranking[0].tableScore;
    const canRace = (o) =>
        !!o.race ||
        o.finish?.chance > 0.2 ||
        (["7_1", "7_3", "3_2", "8_3"].includes(o.role) && me.left <= 2 && me.gold >= 2);
    // Spend the wider search on a possible finish. A two-space race can
    // be won from an empty hand by an Architect or Scholar with enough cash
    const choices = ranking
        .filter(
            (o, j) =>
                j === 0 ||
                o.tableScore >= top - (late ? delta : ctx.closest === 2 ? 0.12 : 0.065) ||
                (late && canRace(o) && o.tableScore >= top - 0.37)
        )
        .slice(0, late ? 5 : ctx.closest === 2 ? 3 : 2);
    if (choices.length < 2) return;
    const count = late ? turns : ctx.closest === 2 ? 9 : 7;
    const rng = generator(52111 + room.roundNumber * 313 + me.points * 881);
    const start = rng(),
        total = new Map();
    for (const o of choices)
        total.set(
            o,
            o.table.paths.reduce((s, x) => s + x.mass, 0)
        );
    let active = choices.slice();
    // The same hypothetical hands and draw order are used for competing
    // moves. Alternate strata so early pruning covers the entire posterior
    for (let t = 0; t < count; t++) {
        const state = sample(ctx, rng),
            n = (start + (t % 2 === 0 ? t / 2 : Math.ceil(count / 2) + (t - 1) / 2)) / count;
        if (!state) return;
        for (const o of active) {
            const paths = o.table.paths;
            let w = ((n + start) % 1) * total.get(o),
                chosen;
            for (const path of paths) {
                w -= path.mass;
                if (w <= 0) {
                    chosen = path;
                    break;
                }
            }
            const raw = run(ctx, o, chosen ?? paths.at(-1), state, t, createSimulation);
            if (!Number.isFinite(raw)) return;
            o.roll = (o.roll || 0) + raw;
            o.samples = t + 1;
        }
        if ((t === 4 || t === 8) && active.length > 2) {
            for (const o of active) o.revised = o.tableScore + ((late ? prior : prior * 0.78) * o.roll) / o.samples;
            active.sort((a, b) => b.revised - a.revised);
            const cut = t === 4 ? 0.18 : 0.09;
            active = active.filter((o, i) => i < 2 || o.revised >= active[0].revised - cut);
        }
    }
    for (const o of active) o.revised = o.tableScore + ((late ? prior : prior * 0.78) * o.roll) / o.samples;
    active.sort((a, b) => b.revised - a.revised);
    const pick = active[0];
    if (pick !== ranking[0]) ranking.unshift(...ranking.splice(ranking.indexOf(pick), 1));
}

import test from "node:test";
import assert from "node:assert/strict";
import setup from "../public/setup.js";
import {playMatch} from "../bot/tools/bot-match.mjs";

for (let players = 2; players <= 8; players++) {
    test("a hidden match finishes with " + players + " independently seated clients", () => {
        const config = setup.getDefaultSetup(players);
        Object.assign(config.rules, {hidePlayerNames: true, preventRoyalDiscard: true,
            predictableDiscard: true, preventRepeatedRandomDiscard: true});
        Object.assign(config.starting, {handSize: 5, exactUnique: true, balanced: true});
        Object.assign(config.districts.unique, {masons_guild: 3, architects_workshop: 1});
        const seats = new Set();
        const result = playMatch({config, players, seed: 2026, onDecision(move, {slot, room, player}) {
            seats.add(slot);
            assert.equal(slot, room.currentPlayer);
            assert.equal(room.namesHidden, true);
            const user = room.playerSlots[slot];
            assert.match(user, /^(host|player-\d+)$/);
            assert.equal(room.playerSlots.filter(id => id && /^(host|player-\d+)$/.test(id)).length, 1);
            assert.equal(room.playerNames[user], "Игрок " + (slot + 1));
            assert.equal(room.playerHand[slot], player.hand.length);
            assert.equal(room.playerAliases, undefined);
        }});
        assert.equal(seats.size, players);
        assert.ok(result.winners.length > 0);
    });
}

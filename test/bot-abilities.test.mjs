import test from "node:test";
import assert from "node:assert/strict";
import api from "../public/setup.js";
import {createBot} from "../bot/index.mjs";
import {createBotClient} from "../bot/client.mjs";
import {adaptiveFactories} from "../bot/strategies.mjs";
import {playMatch} from "../bot/tools/bot-match.mjs";
import {botPreset, secondLine} from "../bot/tools/bot-preset.mjs";
import support from "../test-support/game.cjs";

// Arrange a turn on the server, then reconnect the seat through the normal transport.
// Only the test can inspect the resulting hands and the game state.
function turn(role, action, arrange, config = botPreset()) {
    const {game} = support.createRoom(5, (target, event, data) => {
        if (event === "message" || event === "setup-error") assert.fail(data);
        if (target === "host" || target.has?.("host")) client.receive(event, data);
    });
    let sent;
    const client = createBotClient({
        userId: "host",
        send(event, ...args) {
            sent = {event, args};
            game.userEvent("host", event, args);
        }
    }, createBot(api));
    const rank = Number(role[0]);
    config.characters[rank - 1] = role;
    game.userEvent("host", "start-game", [config.characters, config.districts.unique, null,
        support.timer, config.districts.basic]);
    const {room, state} = game;
    assert.equal(room.phase, 1);
    Object.assign(room, {phase: 2, currentPlayer: 0, currentCharacter: role, turnId: 1, king: 0,
        tookResource: true, buildDistricts: 1, characterFace: []});
    state.currentIndCharacter = rank;
    state.characterRoles[role] = 0;
    const player = state.players[0];
    Object.assign(player, {action, character: [role], choose: null, hand: []});
    for (const slot of Object.keys(state.players)) room.playerCharacter[slot] = [slot === "0" ? role : 0];
    arrange(room, player, state);
    room.playerHand[0] = player.hand.length;
    game.refreshScoreDetails();
    game.userJoin({userId: "host", userName: "Bot"});
    return {
        room, player,
        act(event) {
            assert.ok(client.act());
            assert.equal(sent.event, event);
            return sent.args;
        }
    };
}

test("Bandit can demand tribute and share future gains even if every rival is penniless", () => {
    const {room, player, act} = turn("2_4", "bandit-action", room => {
        for (const slot in room.playerGold) room.playerGold[slot] = 0;
        room.characterFace = ["3_1", "5_1"];
        room.assassined = "7_1";
    });
    const revision = room.stateRevision;
    const [, , first] = act("bandit-mark");
    assert.equal(room.stateRevision, revision);
    assert.equal(player.banditDraft, first);
    const [, , second] = act("bandit-mark");
    assert.notEqual(first, second);
    assert.ok([first, second].every(role => api.canBanditMark(room, role)));
    assert.deepEqual(room.banditMarks, {tribute: first, share: second});
    assert.equal(player.action, null);
});

test("Spy names a possible color in a special-only deck and finishes the inspection", () => {
    const config = botPreset();
    config.districts.basic = {};
    const {room, player, act} = turn("2_3", "spy-action", () => {}, config);
    const [target, color] = act("spy-choose-player");
    assert.equal(color, 9);
    assert.equal(room.spyTarget, target);
    assert.equal(room.playerGold[target], 0);
    assert.equal(room.playerGold[0], 4);
    assert.equal(player.hand.length, 4);
    act("spy-cards-end");
    assert.equal(room.phase, 2);
    assert.equal(room.playerHand[target], 4);
    assert.equal(room.spyTarget, null);
});

test("Shaman returns the only card when both piles are empty and does not try to keep another", () => {
    const {room, player, act} = turn("3_4", "shaman-target", (room, player, state) => {
        state.districtDeck = [];
        state.districtDiscard = [];
    });
    const [target] = act("shaman-target");
    act("shaman-card");
    assert.equal(room.playerHand[target], 3);
    assert.equal(player.choose.length, 1);
    act("shaman-return");
    assert.equal(room.playerHand[target], 4);
    assert.equal(room.phase, 2);
    assert.equal(player.action, null);
    act("end-turn");
});

test("Collector searches by hand when it already holds every color missing from the city", () => {
    const {player, act} = turn("7_4", "collector-search", (room, player, state) => {
        room.playerDistricts[0] = ["temple", "manor", "prison", "market"].map(support.district);
        player.hand = [support.district("library")];
        state.districtDeck = ["keep", "castle", "harbor"].map(support.district);
    });
    assert.equal(act("collector-search")[0], "hand");
    assert.deepEqual(player.hand.map(c => c.type), ["library", "castle", "harbor"]);
    assert.equal(player.action, null);
});

for (const complete of [true, false]) {
    test("Collector avoids an exhausted color with " + (complete ? "all colors" : "one color missing"), () => {
        const config = botPreset();
        config.districts.unique = complete ? {library: 1} : {};
        const {player, act} = turn("7_4", "collector-search", (room, player, state) => {
            room.playerDistricts[0] = ["temple", "manor", "prison", "market"].map(support.district);
            if (complete) room.playerDistricts[0].push(support.district("library"));
            state.districtDeck = ["castle", "harbor"].map(support.district);
        }, config);
        act("collector-search");
        assert.deepEqual(player.hand.map(c => c.type), ["castle", "harbor"]);
    });
}

test("Restorer recovers Museum exhibits that now score in the Map Room", () => {
    const {room, player, act} = turn("9_4", "restorer-action", (room, player) => {
        room.ender = 1;
        room.playerDistricts[0] = ["museum", "map_room"].map(support.district);
        room.playerDistricts[0][0].exposition = ["church", "market"].map(support.district);
        player.hand = [support.district("palace")];
    });
    const before = room.playerScore[0];
    assert.equal(act("restore-district")[0], 0);
    assert.deepEqual(player.hand.map(c => c.type), ["museum", "church", "market"]);
    assert.equal(room.playerScore[0], before + 1);
});

test("Cardinal draws before spending the only build when the planned district adds no income", () => {
    const {room, act} = turn("5_3", "cardinal-action", (room, player, state) => {
        room.incomeAction = true;
        room.playerGold[0] = 8;
        room.playerDistricts[0] = ["palace", "dragon_gate", "castle", "school_of_magic"].map(support.district);
        player.hand = ["trading_post", "haunted_quarter", "prison"].map(support.district);
        state.districtDeck = [support.district("papal_residence")];
    });
    act("take-income");
    act("build");
    assert.equal(room.playerDistricts[0].at(-1).type, "papal_residence");
    assert.equal(room.playerScore[0], 30);
});

test("Cardinal builds a blue district before collecting its additional income", () => {
    const {room, act} = turn("5_3", "cardinal-action", (room, player) => {
        room.incomeAction = true;
        room.playerGold[0] = 6;
        room.playerDistricts[0] = [support.district("church")];
        player.hand = [support.district("cathedral")];
    });
    act("build");
    act("take-income");
    assert.equal(room.playerHand[0], 2);
});

function lastTurn(city, arrange) {
    return turn("5_1", null, (room, player, state) => {
        room.ender = 1;
        room.buildDistricts = 0;
        room.playerGold[0] = 0;
        room.playerDistricts[0] = city.map(support.district);
        room.playerDistricts[1] = ["castle", "palace", "cathedral", "harbor", "town_hall", "tavern", "watchtower"].map(support.district);
        // A randomly dealt Secret Vault would change the final standings
        for (const slot of [1, 2, 3, 4]) {
            room.playerCharacter[slot] = [room.characterInGame[slot - 1]];
            state.players[slot].hand = [];
            room.playerHand[slot] = 0;
        }
        arrange(room, player, state);
    });
}

test("Museum empties the hand so the Park adds two Map Room points before scoring", () => {
    const {room, act} = lastTurn(["museum", "park", "map_room", "manor", "fortress", "harbor"],
        (room, player, state) => {
            player.hand = [support.district("market")];
            state.districtDeck = ["tavern", "church"].map(support.district);
        });
    assert.equal(room.playerScore[0], 28);
    act("museum-action");
    act("end-turn");
    assert.equal(room.playerScore[0], 30);
    assert.deepEqual(room.winnerPlayers, [0]);
});

test("Forge can still fund a last build before the Park would draw", () => {
    const {room, act} = lastTurn(["forgery", "park", "church", "manor", "fortress", "harbor"],
        (room, player, state) => {
            room.playerGold[0] = 7;
            room.buildDistricts = 1;
            state.districtDeck = ["market", "barracks", "temple"].map(support.district);
        });
    assert.equal(room.playerScore[0], 28);
    act("forgery-action");
    act("build");
    act("end-turn");
    assert.equal(room.playerScore[0], 33);
    assert.deepEqual(room.winnerPlayers, [0]);
});

test("A completed city may spend its Arsenal to beat the leader and retain the first city bonus", () => {
    const {room, act} = lastTurn(["arsenal", "temple", "tavern", "watchtower", "market", "church", "manor"],
        room => {
            room.ender = 0;
            room.playerDistricts[1] = ["dragon_gate", "palace", "castle", "manor"].map(support.district);
        });
    assert.equal(room.playerScore[0], 20);
    assert.equal(room.playerScore[1], 21);
    assert.deepEqual(act("arsenal-destroy"), [1, 0, 0]);
    act("end-turn");
    assert.equal(room.playerScore[0], 14);
    assert.equal(room.playerScore[1], 12);
    assert.deepEqual(room.winnerPlayers, [0]);
});

test("Two Houses can block distinct next-round plans without revealing their targets", () => {
    const {room, player, act} = turn("5_1", null, room => {
        room.king = 1;
        room.playerDistricts[0] = ["conspirators_house", "conspirators_house"].map(support.district);
        room.playerDistricts[1] = ["palace", "manor", "monastery", "prison", "harbor"].map(support.district);
        room.playerGold[1] = 7;
    });
    const [first, role] = act("conspirators-house-action");
    assert.equal(role, "7_1");
    const [second, other] = act("conspirators-house-action");
    assert.notEqual(first, second);
    assert.notEqual(role, other);
    assert.deepEqual(player.conspiratorTargets.map(t => t.characterId), [role, other]);
    assert.ok(room.conspiratorEffects.every(effect => !("characterId" in effect)));
    act("end-turn");
});

test("A House is pointless when this round ends the game", () => {
    const {act} = lastTurn(["conspirators_house"], () => {});
    act("end-turn");
});

test("Sculptor rechecks Basilica parity after the first decoration and pays twice", () => {
    const {room, player, act} = turn("9_1", "artist-action", (room, player) => {
        room.playerDistricts[0] = ["tavern", "market", "basilica"].map(support.district);
        room.playerGold[0] = 5;
        player.artistAction = 2;
    });
    const before = room.playerScore[0];
    act("beautify");
    assert.equal(player.artistAction, 1);
    act("beautify");
    assert.equal(player.artistAction, 0);
    assert.deepEqual(room.playerDistricts[0].map(c => c.decoration || 0), [0, 1, 1]);
    assert.equal(room.playerGold[0], 3);
    assert.equal(room.playerScore[0], before + 5);
});

function strategistTurn(protectedCity) {
    const config = botPreset();
    config.characters[1] = "2_4";
    return turn("8_4", "strategist-action", room => {
        room.ender = 1;
        room.playerDistricts[1] = ["temple", "church", "manor", "castle", "prison", "market", "keep"].map(support.district);
        room.playerDistricts[0] = ["imperial_treasury", "map_room", "temple"].map(support.district);
        room.playerGold[0] = 3;
        room.buildDistricts = 0;
        if (protectedCity) room.banditShareSlot = 0;
    }, config);
}

test("Strategist can return an own district for a net scoring gain in the final round", () => {
    const {room, player, act} = strategistTurn(false);
    const before = room.playerScore[0];
    act("strategist-return");
    assert.equal(player.hand[0].type, "temple");
    assert.equal(room.playerGold[0], 4);
    assert.equal(room.playerScore[0], before + 1);
    assert.equal(player.action, null);
});

test("Strategist respects the Bandit's protection even when targeting their own city", () => {
    const {room, player, act} = strategistTurn(true);
    act("end-turn");
    assert.equal(room.phase, 0);
    assert.equal(room.playerDistricts[0].length, 3);
    assert.equal(player.hand.length, 0);
});

test("mixed matches resolve abilities of every character outside the two original bot presets", () => {
    const remaining = new Set(Object.keys(api.characterNames));
    for (const id of [...botPreset().characters, ...secondLine]) remaining.delete(id);
    // Count an effect only on a server response. A draft, an attempted command
    // or collecting zero income does not establish that the ability worked.
    function check({event, args, view}, after) {
        const {room, slot, player} = view;
        const role = room.currentCharacter;
        const gained = after.playerHand[slot] - room.playerHand[slot];
        const city = after.playerDistricts[slot];
        const income = after.districtIncome;
        if (event === "magistrate-open" && after.cityAction?.type === "confiscate") {
            assert.equal(city.at(-1).instanceId, room.playerDistricts[room.targetSlot].at(-1).instanceId);
            remaining.delete("1_3");
        }
        if (after.roleEffects?.some(f => f.type === "puppeteer-hit") &&
            after.payoutReceipts.some(r => r.role === "1_4" && r.gold > 0)) remaining.delete("1_4");
        if (event === "spy-cards-end" && after.playerHand[room.spyTarget] === player.choose.length)
            remaining.delete("2_3");
        if (after.banditMarks?.share && after.payoutReceipts?.some(r => r.role === "2_4" && (r.cards || r.gold)))
            remaining.delete("2_4");
        if (event === "seer-return" && gained === -1 && after.seerReturnSlot == null) remaining.delete("3_3");
        if (event === "shaman-keep" && gained === 1 && after.phase === 2) remaining.delete("3_4");
        if (role === "4_3" && after.king === slot && income?.cards > 0) remaining.delete(role);
        if (role === "4_4" && income?.cards > 0 && income.gold > 0) remaining.delete(role);
        if (event === "cardinal-sell" && room.playerGold[args[0]] - after.playerGold[args[0]] === args[2].length &&
            after.playerHand[args[0]] > room.playerHand[args[0]]) remaining.delete("5_3");
        if (role === "5_4" && income?.gold > 0 && income.gold === 2 * api.getColorIncome(city, 5))
            remaining.delete(role);
        if (role === "6_3" && city.length > room.playerDistricts[slot].length &&
            api.hasUnlimitedColorBuild(role, city.at(-1)) && after.buildDistricts === room.buildDistricts)
            remaining.delete(role);
        if (role === "6_4" && income?.points > 0 && after.playerScore[slot] === room.playerScore[slot] + income.points)
            remaining.delete(role);
        if (event === "scholar-response" && player.choose.length === 7 && gained === 1 &&
            after.districtDiscardCount === room.districtDiscardCount + 6) remaining.delete("7_3");
        if (event === "collector-search" && gained > 0) remaining.delete("7_4");
        if (event === "seize-district" && after.cityAction?.type === "seize") remaining.delete("8_3");
        if (event === "strategist-return" && after.cityAction?.type === "return" &&
            after.playerHand[args[0]] > room.playerHand[args[0]]) remaining.delete("8_4");
        if (event === "beautify" && city[args[1]].decoration && after.playerGold[slot] === room.playerGold[slot] - 1)
            remaining.delete("9_1");
        if (event === "restore-district" && after.cityAction?.type === "restore" &&
            city[args[0]].instanceId !== room.playerDistricts[slot][args[0]].instanceId) remaining.delete("9_4");
    }

    for (const [players, seed, noRepeat, characters] of [
        [8, 4,      false, ["1_4", "2_4", "3_4", "4_4", "5_4", "6_4", "7_2", "8_1", "9_1"]],
        [8, 17,     false, ["1_4", "2_4", "3_4", "4_4", "5_4", "6_4", "7_2", "8_1", "9_1"]],
        [8, 1,      true,  ["1_3", "2_4", "3_3", "4_2", "5_3", "6_4", "7_3", "8_4", "9_2"]],
        [8, 7,      false, ["1_4", "2_4", "3_4", "4_4", "5_4", "6_4", "7_2", "8_1", "9_1"]],
        [8, 8,      false, ["1_4", "2_4", "3_4", "4_4", "5_4", "6_4", "7_2", "8_1", "9_1"]],
        [6, 842343, true,  ["1_4", "2_3", "3_2", "4_3", "5_3", "6_3", "7_4", "8_3", "9_2"]],
        [6, 1,      true,  ["1_4", "2_3", "3_2", "4_3", "5_3", "6_3", "7_4", "8_3", "9_2"]],
        [8, 237959, true,  ["1_3", "2_4", "3_3", "4_2", "5_3", "6_4", "7_3", "8_4", "9_2"]],
        // The Vizier receives both a card and a coin in the sixth round
        [5, 41,     false, ["1_1", "2_3", "3_2", "4_4", "5_4", "6_2", "7_2", "8_1", "9_4"]],
        [5, 6,      false, ["1_1", "2_3", "3_2", "4_4", "5_4", "6_2", "7_2", "8_1", "9_4"]],
        [5, 6164,   false, ["1_1", "2_3", "3_2", "4_4", "5_4", "6_2", "7_2", "8_1", "9_4"]]
    ]) {
        const config = botPreset();
        config.characters = characters;
        config.rules.preventRepeatedRandomDiscard = noRepeat;
        let pending;
        playMatch({players, seed, config, factories: Array(players).fill(adaptiveFactories[2]),
            onDecision({event, args}, view) { pending = {event, args, view}; },
            onState(after) {
                if (pending) check(pending, after);
                pending = null;
            }
        });
    }
    assert.deepEqual([...remaining], []);
});

// These positions compare against passing, then let GameState apply
// the actual tiebreaks after the last character ends the round
function emptyHands(room, state) {
    for (const [slot, p] of Object.entries(state.players)) {
        p.hand = [];
        room.playerHand[slot] = 0;
    }
}

function treasuryFinal(role, gold) {
    return turn(role, role === "9_1" ? "artist-action" : "warlord-action", (room, player, state) => {
        emptyHands(room, state);
        room.ender = 1;
        room.playerGold[0] = gold;
        room.playerDistricts[0] = ["imperial_treasury", "castle", "church", "barracks", "market"].map(support.district);
        room.playerDistricts[1] = ["manor", "castle", "tavern", "market", "church", "prison", "monastery"].map(support.district);
        if (role === "9_1") player.artistAction = 2;
        else room.playerDistricts[2] = ["palace", "castle", "cathedral", "town_hall", "monastery"].map(support.district);
    });
}

test("two decorations win through Treasury even when a single decoration breaks even", () => {
    const {room, act} = treasuryFinal("9_1", 2);
    assert.equal(room.playerScore[0], room.playerScore[1]);
    act("beautify");
    assert.equal(room.playerScore[0], room.playerScore[1]);
    act("beautify");
    act("end-turn");
    assert.deepEqual(room.winnerPlayers, [0]);
    assert.equal(room.playerScore[0], 22);
    treasuryFinal("9_1", 1).act("end-turn");
});

test("Warlord keeps Treasury points when spending them would hand the game to a third seat", () => {
    const {room, act} = treasuryFinal("8_1", 4);
    assert.deepEqual([0, 1, 2].map(i => room.playerScore[i]), [23, 21, 22]);
    act("end-turn");
    assert.deepEqual(room.winnerPlayers, [0]);
    assert.equal(room.playerGold[0], 4);
});

test("Marshal refuses a losing tie on nominal cost but takes the same district to win", () => {
    const setup = leading => turn("8_3", "marshal-action", (room, player, state) => {
        emptyHands(room, state);
        room.playerGold[0] = 2;
        room.playerDistricts[0] = ["tavern", "temple", "watchtower", "prison", "church", "barracks"].map(support.district);
        room.playerDistricts[1] = ["castle", "palace", "fortress", leading ? "church" : "temple"].map(support.district);
        room.playerDistricts[2] = ["market"].map(support.district);
    });
    const losing = setup(true);
    assert.equal(losing.room.playerScore[0], 10);
    assert.equal(losing.room.playerScore[1], 16);
    losing.act("end-turn");
    assert.equal(losing.room.ender, null);
    const winning = setup(false);
    assert.deepEqual(winning.act("seize-district"), [2, 0]);
    assert.equal(winning.room.ender, 0);
    winning.act("end-turn");
    assert.deepEqual(winning.room.winnerPlayers, [0]);
});

test("Warlord breaks a rainbow before the last Sculptor can overtake the Treasury", () => {
    const config = api.getDefaultSetup(5);
    config.characters.push("9_1");
    const {room, act} = turn("8_1", "warlord-action", (room, player, state) => {
        emptyHands(room, state);
        room.ender = 1;
        room.playerGold[0] = 5;
        room.playerGold[2] = 2;
        room.playerDistricts[0] = ["imperial_treasury", "castle", "church", "barracks", "market"].map(support.district);
        room.playerDistricts[1] = ["manor", "castle", "tavern", "market", "church", "prison", "monastery"].map(support.district);
        room.playerDistricts[2] = ["palace", "monastery", "barracks", "docks", "well_of_wishes"].map(support.district);
        room.playerCharacter[1] = ["6_1"];
        room.playerCharacter[3] = ["4_1"];
        room.playerCharacter[4] = ["7_1"];
        state.characterRoles["9_1"] = 2;
        state.players[2].character = ["9_1"];
    }, config);
    assert.deepEqual([0, 1, 2].map(i => room.playerScore[i]), [24, 21, 22]);
    const [victim, index] = act("destroy");
    assert.equal(victim, 2);
    assert.ok([1, 2, 3].includes(index));
    assert.ok(room.playerScore[0] > room.playerScore[2] + 3);
    assert.ok(room.playerScore[0] > room.playerScore[1]);
    act("end-turn");
    assert.equal(room.currentCharacter, "9_1");
});

test("Sculptor funds two winning decorations before choosing a card resource", () => {
    for (const cash of [0, 1]) {
        const {act, room} = turn("9_1", "artist-action", (room, player, state) => {
            emptyHands(room, state);
            room.ender = 1;
            room.tookResource = false;
            room.playerGold[0] = cash;
            room.playerGold[2] = 5;
            player.artistAction = 2;
            room.playerDistricts[0] = ["palace", "monastery", "barracks", "docks", "well_of_wishes"].map(support.district);
            room.playerDistricts[1] = ["manor", "castle", "tavern", "market", "church", "prison", "monastery"].map(support.district);
            room.playerDistricts[2] = ["imperial_treasury", "castle", "church", "barracks", "market"].map(support.district);
        });
        assert.deepEqual(act("take-resources"), ["coins"]);
        act("beautify");
        act("beautify");
        act("end-turn");
        assert.equal(room.playerScore[0], 25);
        assert.deepEqual(room.winnerPlayers, [0]);
    }
});

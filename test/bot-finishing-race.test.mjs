import test from "node:test";
import assert from "node:assert/strict";
import {adaptiveFactories} from "../bot/strategies.mjs";
import {context} from "../bot/position.mjs";
import {botPreset} from "../bot/tools/bot-preset.mjs";
import api from "../public/setup.js";
import support from "../test-support/game.cjs";

function race(own, leader, hand, others = ["castle docks church", "manor church", "prison market barracks", "castle prison"]) {
    const setup = botPreset();
    setup.characters = ["1_3", "2_3", "3_1", "4_1", "5_4", "6_4", "7_2", "8_3", "9_4"];
    const city = [own, leader, ...others].map(s => s.split(" ").map(support.district));
    const details = city.map((c, i) => api.calculateDistrictScoreDetails(c, {crowned: !i, handCount: 1}));
    const room = {roundNumber: 9, phase: 1, currentPlayer: 0, currentCharacter: "0", king: 0, citySize: 7,
        playerSlots: city.map((_, i) => "p" + i), playerCharacter: city.map(() => []),
        characterInGame: setup.characters, characterFace: ["1_3"], playerDistricts: city,
        playerScore: details.map(d => d.total), playerScoreDetails: details, playerGold: [4, 2, 2, 2, 2, 2],
        playerHand: city.map(() => 1), districtDeckCount: 30, districtDiscardCount: 8};
    const player = {action: "choose", character: [], hand: [support.district(hand)],
        choose: setup.characters.filter(role => !["1_3", "3_1"].includes(role))};
    return {slot: 0, room, player, setup};
}

const decide = view => adaptiveFactories[2](api).decide(view).ranking;

test("the Moneylender can beat a first-city tie lost on nominal cost", () => {
    const view = race("forgery watchtower tavern cathedral castle trading_post",
        "church docks palace monument well_of_wishes", "quarry",
        ["exchange sloboda dragon_gate", "barracks prison seminary observatory cathedral",
            "docks market monastery library poor_house"]);
    const {room, setup, player} = view;
    setup.characters = ["1_4", "2_4", "3_4", "4_2", "5_3", "6_4", "7_2", "8_4", "9_2"];
    Object.assign(room, {characterInGame: setup.characters, characterFace: ["7_2", "5_3"],
        playerScore: [21, 21, 21, 18, 24], playerGold: [4, 5, 1, 1, 1], playerHand: [2, 5, 2, 3, 3]});
    player.hand.push(support.district("keep"));
    player.choose = ["1_4", "2_4", "4_2", "6_4", "8_4", "9_2"];
    const ranking = decide(view);
    const early = ranking.find(o => o.role === "1_4");
    assert.ok(early.safeFinish);
    assert.equal(early.race.total, 29);
    assert.equal(early.race.nominal, 22);
    assert.equal(ranking[0].role, "6_4");
    assert.equal(ranking[0].race.total, 31);
    assert.ok(ranking[0].race.overtakes);
    room.playerGold[1] = 0;
    assert.equal(decide(view)[0].role, "1_4");
});

test("protect the Memorial instead of letting another player take the crown after an early finish", () => {
    const view = race("memorial manor market trading_post church barracks",
        "castle palace manor prison cathedral trading_post", "docks");
    const ranking = decide(view);
    const early = ranking.find(r => r.role === "2_3");
    assert.equal(early.race.projected, 25);
    assert.equal(ranking[0].role, "4_1");
    assert.equal(ranking[0].race.total, 30);
    assert.ok(ranking[0].race.overtakes);
    // If the King is the known discard, the Spy keeps the bonus
    view.player.choose = view.player.choose.map(id => id === "4_1" ? "3_1" : id);
    const secure = decide(view)[0];
    assert.equal(secure.role, "2_3");
    assert.equal(secure.race.projected, 30);
});

test("a passing crown updates Memorial points even while the old score is still published", () => {
    const view = race("memorial manor market trading_post church barracks",
        "castle palace manor prison cathedral trading_post", "docks");
    const before = context(api, view).me.points;
    view.room.king = 1;
    assert.equal(context(api, view).me.points, before - 5);
    const updated = api.calculateDistrictScoreDetails(view.room.playerDistricts[0], {crowned: false});
    view.room.playerScoreDetails[0] = updated;
    view.room.playerScore[0] = updated.total;
    assert.equal(context(api, view).me.points, before - 5);
});

test("six trade points after a Tavern can offset surrendering first city", () => {
    const view = race("market trading_post docks harbor town_hall manor",
        "palace manor prison barracks cathedral temple", "tavern");
    const ranking = decide(view);
    assert.equal(ranking[0].role, "6_4");
    assert.equal(ranking[0].race.points, 6);
    assert.equal(ranking[0].race.total, 30);
    assert.equal(ranking.find(r => r.role === "2_3").race.total, 24);
});

test("two districts short, the Marshal values a funded capture and build in the draft", () => {
    const view = race("castle church tavern prison harbor", "castle palace cathedral monastery town_hall barracks",
        "manor", ["watchtower divination_tower castle church", "fortress town_hall palace cathedral castle",
            "fortress manor harbor", "monastery market palace"]);
    view.room.characterFace = ["7_2"];
    view.player.choose = view.setup.characters.slice(0, 8).filter(r => r !== "7_2");
    view.room.playerGold[0] = 6;
    const option = decide(view).find(r => r.role === "8_3");
    assert.equal(option.race.capture, "divination_tower");
    assert.equal(option.race.total, 26);
    assert.ok(option.race.combined);
    view.room.playerGold[0] = 0;
    assert.equal(decide(view).find(r => r.role === "8_3").race, undefined);
});

test("the next Magistrate pick is a reason to gain the crown, not to keep it during a building ban", () => {
    function king(first, ban) {
        const view = race("manor", "church", "castle", ["watchtower", "market", "prison", "tavern"]);
        const {room, player} = view;
        room.roundNumber = 2;
        room.nextRoundBuildingBan = ban;
        room.king = first ? 0 : 5;
        if (!first) room.playerCharacter[5] = [0];
        player.choose = view.setup.characters.filter(id => !room.characterFace.includes(id) &&
            id !== "9_4" && (first || id !== "7_2"));
        player.hand.push(support.district("temple"));
        room.playerHand.fill(2);
        return decide(view).find(r => r.role === "4_1").score;
    }
    assert.ok(king(false, false) > king(false, true));
    assert.equal(king(true, false), king(true, true));
});

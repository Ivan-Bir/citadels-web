"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const CitadelsSetup = require("../public/setup");

function clientGame() {
    const source = fs.readFileSync(require.resolve("../public/app.jsx"), "utf8");
    const start = source.indexOf("class Game extends React.Component");
    const context = vm.createContext({React: {Component: class {setState(change) {Object.assign(this.state, change);}}}, CitadelsSetup, localStorage: {}});
    return vm.runInContext(source.slice(start, source.indexOf("    render()", start)) + "}\nGame", context);
}

test("rank eight previews protect the revealed victim, while the victim can use buildings and build normally", () => {
    const Game = clientGame();
    for (const action of ["warlord-action", "marshal-action", "strategist-action", "diplomat-action"]) {
        const game = new Game(), emitted = [];
        Object.assign(game.state, {phase: 2, userSlot: 0, currentPlayer: 0, citySize: 7, buildDistricts: 1,
            player: {action, hand: [CitadelsSetup.districts.market]}, playerGold: {0: 10}, playerSlots: ["host", "guest"],
            playerDistricts: {0: [{type: "forgery", cost: 5}], 1: [{type: "temple", cost: 1}]}, banditShareSlot: 1});
        game.socket = {emit(...args) {emitted.push(args);}};
        assert.match(game.getRankEightTarget(1, 0).reason, /жетоном Разбойницы/);
        game.handleClickBuilding(1, 0);
        assert.deepEqual(emitted, []);
        game.state.banditShareSlot = 0;
        game.handleDistrictAction("forgery", 0);
        game.handleClickHandCard(0);
        assert.deepEqual(emitted, [["forgery-action", 0], ["build", 0]]);
    }
});

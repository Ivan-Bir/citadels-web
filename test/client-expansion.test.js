"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const setup = require("../public/setup");
const source = fs.readFileSync(require.resolve("../public/app.jsx"), "utf8");

// Exercise the real client event boundary, as in setup-client.test.js.
function gameClient(state, connect = false, environment = {}) {
    const handlers = {};
    const alerts = [];
    class Component {setState(change) {this.state = Object.assign({}, this.state, change);}}
    const context = vm.createContext({React: {Component}, CitadelsSetup: setup, localStorage: {},
        setTimeout, clearTimeout, popup: {alert: value => alerts.push(value.content)},
        window: {socket: {on(name, handler) {handlers[name] = handler;}}, matchMedia: () => ({matches: false})},
        document: {body: {style: {}}},
        CommonRoom: {roomInit(game) {game.userId = "host"; return {roomId: "test"};}, processCommonRoom() {}},
        ...environment
    });
    const start = source.indexOf("class Game extends React.Component");
    const end = source.indexOf("    render()", start);
    vm.runInContext(source.slice(start, end) + "}\nglobalThis.Game = Game;", context);
    const game = new context.Game();
    game.state = Object.assign(game.state, {phase: 2, currentPlayer: 0, userSlot: 0, buildDistricts: 1, player: {action: null, hand: []}, playerDistricts: {0: []}}, state);
    const emitted = [];
    game.socket = {emit(...args) {emitted.push(JSON.parse(JSON.stringify(args)));}, on(name, handler) {handlers[name] = handler;}};
    if (connect) {game.componentDidMount(); emitted.length = 0;}
    return {game, emitted, handlers, alerts};
}

function previewClient({width = 1200, ownHand = false} = {}) {
    const events = () => {
        const listeners = new Map();
        return {addEventListener(name, callback) {listeners.set(name, callback);},
            removeEventListener(name) {listeners.delete(name);},
            fire(name, event = {}) {if (listeners.has(name)) listeners.get(name)(event);}};
    };
    const window = Object.assign(events(), {innerWidth: width});
    const document = Object.assign(events(), {hidden: false});
    const timers = new Set(), classes = new Set();
    const node = Object.assign(events(), {isConnected: true, dataset: {}, querySelector() {return null;},
        matches(selector) {return ownHand && selector === ".control-section:has(.choose-card) .hand-section .card-item";},
        classList: {add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value)},
        setPointerCapture() {}, hasPointerCapture() {return false;}, closest() {return node;}});
    const {game} = gameClient({}, false, {window, document,
        setTimeout: callback => {timers.add(callback); return callback;}, clearTimeout: timer => timers.delete(timer)});
    const event = {pointerId: 1, button: 0, isPrimary: true, pointerType: "mouse", target: node, currentTarget: node,
        clientX: 10, clientY: 10, detail: 1, stopPropagation() {}, preventDefault() {}};
    return {game, node, event, window, document, timers, hold() {for (const callback of [...timers]) callback();}};
}

test("Philharmonic Hall opens the existing split picker and keeps the Moneylender's points option", () => {
    const {game, emitted} = gameClient({currentCharacter: "8_1", turnId: 7, incomeAction: true,
        playerDistricts: [[{type: "school_of_magic"}], [{type: "philharmonic"}]]});
    game.handleTakeIncome();
    assert.deepEqual(emitted.pop(), ["take-income", 7]);
    game.state.playerDistricts[0].push({type: "philharmonic"});
    for (const role of Object.keys(setup.characterNames).filter(setup.hasColorIncome)) {
        game.state.currentCharacter = role;
        game.handleTakeIncome();
        assert.equal(game.state.userAction, "mixed-income", role);
        assert.deepEqual(emitted, []);
        game.handleMixedIncome(1);
        assert.deepEqual(emitted.pop(), ["mixed-income", 1, 7]);
    }
    game.state.currentCharacter = "6_4";
    game.handleTakeIncome(7, true);
    assert.deepEqual(emitted, [["take-income", 7]]);
});

test("role history is opt-in per viewer and toggles locally without losing the current log", () => {
    const localStorage = {};
    const connect = userId => gameClient({}, true, {localStorage, CommonRoom: {
        roomInit(game) {game.userId = userId; return {roomId: "test"};}, processCommonRoom() {}
    }});
    const {game, handlers, emitted} = connect("host");
    const state = {phase: 2, currentPlayer: 0, playerSlots: ["host", "player"],
        roleHistory: {"1_3": {round: 1, actions: [{type: "warrants", roles: ["4_1", "5_1", "7_1"]}]}},
        skippedRoles: {"3_1": 1}};
    handlers.state(state);
    assert.equal(game.state.historyEnabled, false);
    game.handleToggleHistory();
    assert.equal(game.state.historyEnabled, true);
    assert.deepEqual(game.state.roleHistory, state.roleHistory);
    assert.deepEqual(game.state.skippedRoles, state.skippedRoles);
    handlers.state({...state, playerSlots: [null, "player"]});
    assert.equal(game.state.historyEnabled, true);
    assert.equal(connect("other").game.state.historyEnabled, false);
    const restored = connect("host");
    assert.equal(restored.game.state.historyEnabled, true);
    restored.game.handleToggleHistory();
    assert.equal(connect("host").game.state.historyEnabled, false);
    assert.deepEqual(emitted, []);
    assert.deepEqual(restored.emitted, []);
});

test("role history can be toggled for the session when browser settings are read-only", () => {
    const {game} = gameClient({}, true, {localStorage: Object.freeze({})});
    game.handleToggleHistory();
    assert.equal(game.state.historyEnabled, true);
    game.handleToggleHistory();
    assert.equal(game.state.historyEnabled, false);
});

test("the real blackmail token is visible only to its owner until public reveal", () => {
    const {game} = gameClient({blackmailed: ["4_2", "6_2"]});
    assert.equal(game.isTrueBlackmail("4_2"), false);
    assert.equal(game.isTrueBlackmail("6_2"), false);
    game.state.player.trueBlackmailed = "6_2";
    assert.equal(game.isTrueBlackmail("6_2"), true);
    game.state.blackmailed = [];
    assert.equal(game.isTrueBlackmail("6_2"), false);
    game.state.trueBlackmailed = "6_2";
    assert.equal(game.isTrueBlackmail("6_2"), true);
});

test("leaving a seat clears its private hand before either spectator update can render", () => {
    for (const publicFirst of [true, false]) {
        const {game, handlers} = gameClient({
            userAction: "museum", districtSource: 0,
            player: {action: null, hand: [{type: "quarry", kind: 9, cost: 5}], character: ["4_1"]}
        }, true);
        const leave = () => handlers.state({phase: 2, currentPlayer: 0, playerSlots: [null, "other"]});
        const clear = () => handlers["player-state"]({});
        (publicFirst ? leave : clear)();
        assert.equal(game.state.player, null);
        assert.equal(game.state.userAction, null);
        (publicFirst ? clear : leave)();
        assert.equal(game.state.userSlot, -1);
        handlers["player-state"]({hand: [{type: "temple"}]});
        assert.equal(game.state.player, null);
        handlers.state({phase: 2, currentPlayer: 0, playerSlots: ["other", "host"]});
        handlers["player-state"]({hand: [{type: "church"}]});
        assert.equal(game.state.player.hand[0].type, "church");
    }
});

test("district zoom has a separate cache key and preserves versioned card art and character tokens", () => {
    const start = source.indexOf("const cardImageVersions");
    const end = source.indexOf("function setupValueClass", start);
    const images = vm.runInNewContext(source.slice(start, end) + "\ncardImages");
    for (const [type, url] of [
        ["manor", "manor.jpg"], ["citadel", "citadel.jpg?v=2"],
        ["architects_workshop", "architects_workshop.jpg?v=3"],
        ["conspirators_house", "conspirators_house.jpg?v=3"],
        ["masons_guild", "fountain_of_fortune.jpg?v=2"], ["philharmonic", "philharmonic.jpg?v=3"]
    ]) {
        const {backgroundImage, backgroundImageZoomed} = images({type}, {district: setup.districts[type]});
        assert.equal(backgroundImage, `url(/citadels/cards/${url})`);
        assert.equal(backgroundImageZoomed, `url(/citadels/cards/${url}${url.includes("?") ? "&" : "?"}zoom=1)`);
    }
    const token = images("1_4", {isCharacter: true, isToken: true});
    assert.equal(token.backgroundImage, "url(/citadels/character-tokens/1_4.jpg)");
    assert.equal(token.backgroundImageZoomed, "url(/citadels/characters/1_4.jpg?v=3)");
});

test("loupe preview lasts only while pressed and release never selects the card", () => {
    const {game, node, event, window} = previewClient();
    let selected = 0;
    game.handleCardZoomClick(event);
    assert.equal(node.classList.contains("zoomed"), true);
    window.fire("pointerup", {pointerId: 1});
    assert.equal(node.classList.contains("zoomed"), false);
    game.handleCardClick(event, () => selected++);
    assert.equal(selected, 0);
    game.handleCardPress(event);
    window.fire("pointerup", {pointerId: 1});
    game.handleCardClick(event, () => selected++);
    assert.equal(selected, 1);
});

test("holding a card previews it, while cancellation and unmount clear pending gestures", () => {
    for (const cancel of [x => x.window.fire("pointercancel", {pointerId: 1}), x => x.window.fire("blur"),
        x => {x.document.hidden = true; x.document.fire("visibilitychange");}, x => x.game.componentWillUnmount()]) {
        const x = previewClient();
        x.game.handleCardPress(x.event);
        x.hold();
        assert.equal(x.node.classList.contains("zoomed"), true);
        cancel(x);
        assert.equal(x.node.classList.contains("zoomed"), false);
        let selected = false;
        x.game.handleCardClick(x.event, () => {selected = true;});
        assert.equal(selected, false);
        const pending = previewClient();
        pending.game.handleCardPress(pending.event);
        cancel(pending);
        pending.hold();
        assert.equal(pending.node.classList.contains("zoomed"), false);
    }
});

test("mobile own-hand fan supports hold preview without selecting a card", () => {
    const x = previewClient({width: 600, ownHand: true});
    x.event.pointerType = "touch";
    x.game.handleCardPress(x.event);
    x.hold();
    assert.equal(x.node.classList.contains("zoomed"), true);
    x.window.fire("pointerup", {pointerId: 1});
    assert.equal(x.node.classList.contains("zoomed"), false);
    let selected = false;
    x.game.handleCardClick(x.event, () => {selected = true;});
    assert.equal(selected, false);
});

test("moving a mobile own-hand press cancels its pending preview", () => {
    const x = previewClient({width: 600, ownHand: true});
    x.event.pointerType = "touch";
    x.game.handleCardPress(x.event);
    x.window.fire("pointermove", {pointerId: 1, clientX: 19, clientY: 10});
    assert.equal(x.timers.size, 0);
    x.hold();
    assert.equal(x.node.classList.contains("zoomed"), false);
});

test("other mobile cards retain loupe preview without starting a hold", () => {
    const x = previewClient({width: 600});
    x.event.pointerType = "touch";
    x.game.handleCardPress(x.event);
    assert.equal(x.timers.size, 0);
    x.hold();
    assert.equal(x.node.classList.contains("zoomed"), false);
    x.game.handleCardZoomClick(x.event);
    assert.equal(x.node.classList.contains("zoomed"), true);
    x.game.handleBodyRelease();
});

test("Judicial Chamber explains a blocked hand click without blocking Museum selection", () => {
    const {game, emitted, alerts} = gameClient({buildingBan: true, playerGold: {0: 10},
        player: {action: null, hand: [{type: "temple", cost: 1, kind: 5}]},
        playerDistricts: {0: [{type: "temple"}, {type: "museum"}]}});
    game.handleClickHandCard(0);
    assert.deepEqual(alerts, ["Строительство запрещено Судейской палатой"]);
    assert.deepEqual(emitted, []);
    game.setUserAction("museum", {districtSource: 1});
    game.handleClickHandCard(0);
    assert.deepEqual(emitted, [["museum-action", 0, 1]]);
    assert.equal(alerts.length, 1);
});

test("Warlord destroys an available Chamber in one click during an active ban", () => {
    const chamber = {type: "judicial_chamber", cost: 3, instanceId: "district-12"};
    const {game, emitted, alerts} = gameClient({buildingBan: true, player: {action: "warlord-action"},
        playerGold: {0: 1}, playerDistricts: {0: [], 1: [chamber]}});
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, []);
    game.state.playerGold[0] = 2;
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, [["destroy", 1, 0]]);
    assert.deepEqual(alerts, []);
});

test("Mirror targets explain each prohibition and reject the same targets on click", () => {
    const {game, emitted} = gameClient({citySize: 7, currentCharacter: "4_1", playerGold: {0: 6},
        player: {action: null, hand: [{type: "mirror_hall", cost: 6, kind: 9}]},
        playerDistricts: {0: [{type: "temple", kind: 5}], 1: [{type: "theater"}, {type: "temple", kind: 5}, {type: "monument", kind: 9}, {type: "secret_vault"}]}});
    game.handleClickHandCard(0);
    for (const [slot, index, reason] of [[0, 0, "Можно копировать только чужой квартал"],
        [1, 0, "Зеркальный чертог не может копировать Театр"],
        [1, 1, "Превышен лимит повторяющихся кварталов"],
        [1, 3, "Тайное убежище нельзя построить"]]) {
        assert.equal(game.getMirrorTargetStatus(slot, index).reason, reason);
        assert.equal(game.canCopyMirrorTarget(slot, index), false);
        game.handleClickBuilding(slot, index);
        assert.deepEqual(emitted, []);
    }
    game.state.playerDistricts[0] = Array.from({length: 6}, () => ({type: "tavern"}));
    assert.equal(game.getMirrorTargetStatus(1, 2).available, true);
    game.state.playerDistricts[0] = [];
    game.state.buildingBan = true;
    assert.equal(game.getMirrorTargetStatus(1, 1).reason, "Строительство запрещено Судейской палатой");
    game.state.buildingBan = false;
    game.state.playerGold[0] = 5;
    assert.equal(game.getMirrorTargetStatus(1, 1).reason, "Недостаточно золота");
    game.state.playerGold[0] = 6;
    assert.equal(game.getMirrorTargetStatus(1, 1).available, true);
    assert.equal(game.getMirrorTargetStatus(1, 1).cost, 6);
    game.handleClickBuilding(1, 1);
    assert.deepEqual(emitted, [["build-mirror", 0, 1, 1]]);
});

test("the client quotes the current construction payment after permanent and per-factory reductions", () => {
    const {game} = gameClient({player: {hand: [{type: "museum", kind: 9, cost: 5, buildDiscount: 1}]}, playerDistricts: {0: [{type: "factory", kind: 9}, {type: "factory", kind: 9}]}});
    assert.equal(game.getBuildCost(0), 2);
});

test("hand construction hints quote the payable price before taking resources and explain exhausted limits", () => {
    const {game} = gameClient({tookResource: false, playerGold: {0: 2}, player: {action: null, hand: [{type: "museum", kind: 9, cost: 5, buildDiscount: 1}]}, playerDistricts: {0: [{type: "factory", kind: 9}, {type: "factory", kind: 9}]}});
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 2");
    game.state.buildDistricts = 0;
    assert.equal(game.getHandBuildHint(0), "Достигнут лимит строительства в ход");
    game.state.buildDistricts = 1;
    game.state.playerGold[0] = 1;
    assert.equal(game.getHandBuildHint(0), "Недостаточно золота");
});

test("hand hints distinguish response waits, role bans and card-specific construction exceptions", () => {
    const {game} = gameClient({citySize: 7, currentCharacter: "4_1", playerGold: {0: 20}, player: {action: null, hand: [{type: "temple", cost: 1, kind: 5}]}});
    const cases = [
        [{phase: 3}, "Строительство доступно только в основной ход"],
        [{phase: 2, currentPlayer: 1}, "Сейчас ход другого игрока"],
        [{currentPlayer: 0, buildingBan: true}, "Строительство запрещено Судейской палатой"],
        [{buildingBan: false, witched: "4_1", witchedstate: 2, buildDistricts: -1}, "Сначала завершите обязательное действие"],
        [{witched: null, blackmailed: ["4_1"]}, "Сначала завершите обязательное действие"],
        [{blackmailed: [], currentCharacter: "7_2"}, "Этот персонаж не может строить кварталы"],
        [{buildDistricts: 1, currentCharacter: "4_1"}, "Стоимость постройки: 1"]
    ];
    for (const [change, hint] of cases) {
        Object.assign(game.state, change);
        assert.equal(game.getHandBuildHint(0), hint);
    }
    game.state.player.action = "magistrate-open";
    assert.equal(game.getHandBuildHint(0), "Сначала завершите обязательное действие");
    game.state.player.action = null;
    game.state.playerDistricts[0] = [{type: "temple", kind: 5}];
    assert.equal(game.getHandBuildHint(0), "Превышен лимит повторяющихся кварталов");
    game.state.playerDistricts[0].push({type: "quarry", kind: 9});
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 1");
    game.state.playerDistricts[0].pop();
    game.state.currentCharacter = "3_2";
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 1");
    game.state.buildDistricts = 0;
    game.state.player.hand[0].wizard = true;
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 1");
    game.state.currentCharacter = "4_1";
    assert.equal(game.getHandBuildHint(0), "Превышен лимит повторяющихся кварталов");
    game.state.player.hand[0] = {type: "stable", cost: 2, kind: 9};
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 2");
    game.state.currentCharacter = "6_3";
    game.state.player.hand[0] = {type: "market", cost: 2, kind: 6};
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 2");
    game.state.buildDistricts = -1;
    assert.equal(game.getHandBuildHint(0), "Этот персонаж не может строить кварталы");
    game.state.buildDistricts = 1;
    game.state.player.hand[0] = {type: "secret_vault", cost: 0, kind: 9};
    assert.equal(game.getHandBuildHint(0), "Тайное убежище нельзя построить");
    game.state.player.hand[0] = {type: "monument", cost: 5, kind: 9};
    game.state.playerDistricts[0] = Array.from({length: 6}, () => ({type: "tavern"}));
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 5");
});

test("hand hints consider free replacements and quote the explicitly selected replacement", () => {
    const {game} = gameClient({citySize: 7, playerGold: {0: 0}, player: {action: null, hand: [{type: "necropolis", cost: 5, kind: 9}]}, playerDistricts: {0: [{type: "necropolis", kind: 9}]}});
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 5");
    assert.equal(game.getHandBuildStatus(0, {goldOnly: true}).reason, "Превышен лимит повторяющихся кварталов");
    game.setUserAction("necropolis", {buildTarget: 0});
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 0");
    game.handleStopUserAction();
    game.state.player.hand[0] = {type: "monument", cost: 5, kind: 9};
    game.state.playerDistricts[0] = [{type: "framework", kind: 9}, ...Array.from({length: 4}, () => ({type: "tavern"}))];
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 5");
    assert.equal(game.getHandBuildStatus(0, {goldOnly: true}).reason, "Недостаточно золота");
    assert.equal(game.getHandBuildStatus(0, {frameworkIndex: 0}).cost, 0);
    assert.equal(game.getHandBuildStatus(0, {frameworkIndex: 0}).reason, null);
    game.setUserAction("framework", {districtSource: 0});
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 0");
    game.state.player.hand[0] = {type: "framework", cost: 3, kind: 9};
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 0");
    assert.equal(game.getHandBuildStatus(0, {goldOnly: true}).reason, "Превышен лимит повторяющихся кварталов");
    game.state.buildingBan = true;
    assert.equal(game.getHandBuildHint(0), "Строительство запрещено Судейской палатой");
});

test("hand hints account for card payment and require an active Cardinal with a different funded buyer", () => {
    const {game} = gameClient({playerGold: {0: 1}, player: {action: null, hand: [{type: "den_of_thieves", cost: 6, kind: 9, buildDiscount: 1}, {type: "temple"}, {type: "market"}, {type: "tavern"}]}, playerDistricts: {0: [{type: "factory", kind: 9}]}});
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 4");
    assert.equal(game.getHandBuildStatus(0, {goldOnly: true}).reason, "Недостаточно золота");
    game.setUserAction("den_of_thieves", {buildTarget: 0});
    game.state.cardChosen = [1, 2];
    assert.equal(game.getHandBuildStatus(0).cost, 2);
    assert.equal(game.getHandBuildHint(0), "Недостаточно золота");
    game.state.cardChosen = [1, 2, 3];
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 1");
    game.handleStopUserAction();
    game.state.player.hand.pop();
    assert.equal(game.getHandBuildHint(0), "Недостаточно золота");
    const cardinal = gameClient({currentCharacter: "5_3", playerGold: {0: 3, 1: 1}, playerCharacter: {0: ["5_3"], 1: []}, player: {action: "cardinal-action", hand: [{type: "cathedral", cost: 5, kind: 5}, {type: "temple"}, {type: "tavern"}]}}).game;
    assert.equal(cardinal.getHandBuildHint(0), "Недостаточно золота");
    cardinal.state.playerGold[1] = 2;
    assert.equal(cardinal.getHandBuildHint(0), "Стоимость постройки: 5");
    assert.equal(cardinal.getHandBuildStatus(0, {goldOnly: true}).reason, "Недостаточно золота");
    cardinal.state.player.action = null;
    assert.equal(cardinal.getHandBuildHint(0), "Недостаточно золота");
    cardinal.state.player.action = "cardinal-action";
    cardinal.state.player.hand.pop();
    assert.equal(cardinal.getHandBuildHint(0), "Недостаточно золота");
});

test("Shaman blocks a colorless hand card and Mirror copy with an explanation", () => {
    const bridge = {type: "stone_bridge", cost: 3, kind: 0};
    const {game, emitted} = gameClient({
        currentCharacter: "4_1", playerGold: {0: 6},
        player: {action: null, shamanForbiddenKind: 0,
            hand: [bridge, {type: "mirror_hall", cost: 6, kind: 9}]},
        playerDistricts: {0: [], 1: [bridge]}
    });
    assert.match(game.getHandBuildStatus(0).reason, /Шаман/);
    assert.match(game.getHandBuildHint(0), /Шаман/);
    assert.equal(game.isHandBuildTargetBlocked(0), true);
    game.handleClickHandCard(0);
    assert.deepEqual(emitted, []);
    game.handleClickHandCard(1);
    assert.equal(game.canBuildMirrorItself(), true);
    assert.equal(game.getMirrorTargetStatus(1, 0).available, false);
    assert.match(game.getMirrorTargetStatus(1, 0).reason, /Шаман/);
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, []);
});

test("Mirror hand hints test copied district restrictions but retain the Mirror payment", () => {
    const {game} = gameClient({playerGold: {0: 6}, player: {action: null, hand: [{type: "mirror_hall", cost: 6, kind: 9}]}, playerDistricts: {0: [{type: "mirror_hall", kind: 9}], 1: [{type: "temple", kind: 5, cost: 1}]}});
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 6");
    assert.equal(game.getHandBuildStatus(0, {goldOnly: true}).reason, "Превышен лимит повторяющихся кварталов");
    game.state.playerGold[0] = 5;
    assert.equal(game.getHandBuildHint(0), "Недостаточно золота");
    game.state.playerGold[0] = 6;
    game.state.playerDistricts[1][0] = {type: "theater", kind: 9};
    assert.equal(game.getHandBuildHint(0), "Превышен лимит повторяющихся кварталов");
    game.state.buildDistricts = 0;
    game.state.playerDistricts[1][0] = {type: "stable", kind: 9};
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 6");
    assert.equal(game.getHandBuildStatus(0, {goldOnly: true}).reason, "Достигнут лимит строительства в ход");
    game.state.playerDistricts[0].push({type: "stable", kind: 9});
    assert.equal(game.getHandBuildHint(0), "Превышен лимит повторяющихся кварталов");
    game.state.currentCharacter = "6_3";
    game.state.playerDistricts[1][0] = {type: "market", kind: 6};
    assert.equal(game.getHandBuildHint(0), "Стоимость постройки: 6");
    game.state.buildDistricts = -1;
    assert.equal(game.getHandBuildHint(0), "Этот персонаж не может строить кварталы");
});

test("Vizier offers noble cards and Mirror copies after its ordinary build, including free Framework copies", () => {
    const {game} = gameClient({currentCharacter: "4_4", buildDistricts: 0, playerGold: {0: 6},
        player: {action: null, hand: [{type: "palace", cost: 5}, {type: "mirror_hall", kind: 9, cost: 6}]},
        playerDistricts: {0: [], 1: [{type: "manor", kind: 4, cost: 3}, {type: "market", kind: 6, cost: 2}]}});
    assert.equal(game.getHandBuildStatus(0).reason, null);
    game.handleClickHandCard(1);
    assert.equal(game.canCopyMirrorTarget(1, 0), true);
    assert.equal(game.canCopyMirrorTarget(1, 1), false);
    game.handleStopUserAction();
    game.state.playerGold[0] = 0;
    assert.equal(game.getHandBuildStatus(0).reason, "Недостаточно золота");
    game.state.playerDistricts[0] = [{type: "framework", kind: 9, cost: 3}];
    game.handleDistrictAction("framework", 0);
    game.handleClickHandCard(1);
    assert.equal(game.getMirrorTargetStatus(1, 0).reason, null);
    assert.equal(game.getMirrorTargetStatus(1, 0).cost, 0);
    assert.equal(game.canCopyMirrorTarget(1, 1), false);
    game.state.player.shamanForbiddenKind = 4;
    assert.match(game.getMirrorTargetStatus(1, 0).reason, /Шаман/);
});

test("reading hand construction hints preserves Museum, Laboratory, Seer and Cardinal card selection", () => {
    for (const [action, event] of [["museum", "museum-action"], ["laboratory", "laboratory-action"], ["seer-return", "seer-return"], ["cardinal-action-cards", null]]) {
        const {game, emitted} = gameClient({buildDistricts: 0, playerGold: {0: 0}, player: {action: action === "seer-return" ? action : null, hand: [{type: "market", kind: 6, cost: 2}, {type: "temple", kind: 5, cost: 1}]}, playerDistricts: {0: [{type: "temple", kind: 5}]}});
        if (action !== "seer-return") game.setUserAction(action, {districtSource: 0, buildTarget: 0});
        const stateBeforeHint = JSON.stringify(game.state);
        game.getHandBuildHint(1);
        assert.equal(JSON.stringify(game.state), stateBeforeHint);
        game.handleClickHandCard(1);
        if (action === "cardinal-action-cards") {
            assert.deepEqual(Array.from(game.state.cardChosen), [1]);
            assert.deepEqual(emitted, []);
        } else {
            assert.deepEqual(emitted, [action === "seer-return" ? [event, 1] : [event, 1, 0]]);
        }
    }
});

test("choosing one Museum sends that exact source index and clears the local selection", () => {
    const {game, emitted} = gameClient();
    game.setUserAction("museum", {districtSource: 3});
    game.handleClickHandCard(0);
    assert.deepEqual(emitted, [["museum-action", 0, 3]]);
    assert.equal(game.state.districtSource, null);
});

test("Mirror Hall lets the player cancel, build without copying, or select a foreign non-Theater district", () => {
    const {game, emitted} = gameClient({playerGold: {0: 6}, player: {hand: [{type: "mirror_hall", cost: 6, kind: 9}]}, playerDistricts: {0: [], 1: [{type: "theater"}, {type: "winery"}]}});
    game.handleClickHandCard(0);
    assert.equal(game.state.userAction, "mirror_hall");
    assert.deepEqual(emitted, []);
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, []);
    game.handleStopUserAction();
    assert.deepEqual(emitted, []);
    game.handleClickHandCard(0);
    game.handleClickBuilding(1, 1);
    assert.deepEqual(emitted, [["build-mirror", 0, 1, 1]]);
    game.handleClickHandCard(0);
    game.handleBuildMirror();
    assert.deepEqual(emitted[1], ["build-mirror", 0]);
});

test("Framework and Restorer wait for the Mirror choice and cancel a stale replacement", () => {
    for (const restore of [false, true]) {
        const {game, handlers, emitted} = gameClient({stateRevision: 21, currentCharacter: restore ? "9_4" : "5_3",
            buildDistricts: restore ? -1 : 1, playerGold: {0: 0, 1: 8}, playerSlots: ["host", "other"],
            player: {action: restore ? "restorer-action" : "cardinal-action", shamanForbiddenKind: 9,
                hand: [{type: "mirror_hall", kind: 9, cost: 6}]},
            playerDistricts: {0: [{type: restore ? "palace" : "framework", cost: 5}], 1: [{type: "temple", cost: 1, kind: 5}]}}, true);
        const open = () => {
            if (restore) game.handleClickBuilding(0, 0);
            else game.handleDistrictAction("framework", 0);
            game.handleClickHandCard(0);
            assert.equal(game.state.userAction, "mirror_hall");
        };
        open();
        assert.equal(game.canBuildMirrorItself(), false);
        assert.equal(game.getMirrorTargetStatus(1, 0).cost, 0);
        game.handleStopUserAction();
        open();
        handlers.state({phase: 2, currentPlayer: 0, playerSlots: game.state.playerSlots, stateRevision: 22});
        assert.equal(game.state.userAction, null);
        assert.deepEqual(emitted, []);
        open();
        game.handleClickBuilding(1, 0);
        assert.deepEqual(emitted, [[restore ? "restore-district" : "framework-action", 0, 0, 22, 1, 0]]);
    }
});

test("Tower peek is read-only: selecting a visible card cannot take it, and closing uses its own event", () => {
    const {game, emitted} = gameClient({phase: 3, player: {action: "district-peek", hand: [], choose: [{type: "manor"}]}});
    game.handleTakeCard(0);
    assert.deepEqual(emitted, []);
    game.handleCloseDistrictPeek();
    assert.deepEqual(emitted, [["district-peek-close"]]);
});

test("Warlord target payment includes every Great Wall before the client submits the action", () => {
    const {game, emitted} = gameClient({player: {action: "warlord-action", hand: []}, playerGold: {0: 1}, playerDistricts: {0: [], 1: [{type: "watchtower", cost: 1}, {type: "great_wall", cost: 6}, {type: "great_wall", cost: 6}]}});
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, []);
    game.state.playerGold[0] = 2;
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, [["destroy", 1, 0]]);
});

test("Marshal respects the repeat limit without treating Quarry as a transfer exception", () => {
    const rules = setup.normalizeRules({duplicateLimit: 1});
    const {game, emitted} = gameClient({gameSetup: {rules}, player: {action: "marshal-action", hand: []}, playerGold: {0: 9}, playerDistricts: {0: [{type: "tavern", cost: 1}, {type: "tavern", cost: 1}, {type: "quarry", cost: 4}], 1: [{type: "tavern", cost: 1}]}});
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, []);
    game.state.playerDistricts[0].shift();
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, [["seize-district", 1, 0]]);
});

test("a Diplomat can select either Keep first but cannot select protected cards on either side", () => {
    for (const first of [0, 1]) {
        const cards = ids => ids.map(type => ({type, cost: setup.districts[type].cost}));
        const {game, emitted} = gameClient({player: {action: "diplomat-action", hand: []}, playerGold: {0: 9}, citySize: 7,
            playerDistricts: {0: cards(["market", "keep", "catacombs"]), 1: cards(["monument", "keep", "temple"])}});
        for (const slot of [first, 1 - first]) {
            for (const neighbor of [0, 2]) {
                assert.match(game.getRankEightTarget(slot, neighbor).reason, /соседним Фортом/);
                game.handleClickBuilding(slot, neighbor);
                assert.deepEqual(Array.from(game.state.cardChosen), slot === first ? [] : [first, 1]);
            }
            assert.equal(game.getRankEightTarget(slot, 1).available, true);
            game.handleClickBuilding(slot, 1);
        }
        assert.deepEqual(emitted, [["exchange-districts", 1, 1, 1]]);
    }
});

test("Keep protection stops at the city edge and leaves adjacent Keeps vulnerable", () => {
    const city = ["keep", "keep", "monument", "market"].map(type => ({type}));
    assert.deepEqual(city.map((_, index) => Boolean(setup.getKeepProtection(city, index))), [false, false, true, false]);
});

test("Diplomat requires its completed-city flag and includes both Great Walls in the exchange payment", () => {
    const rules = setup.normalizeRules();
    const {game, emitted} = gameClient({citySize: 3, gameSetup: {rules}, player: {action: "diplomat-action", hand: []}, playerGold: {0: 0}, playerDistricts: {0: [{type: "tavern", cost: 1}], 1: [{type: "market", cost: 2}, {type: "great_wall", cost: 6}, {type: "great_wall", cost: 6}]}});
    game.handleClickBuilding(0, 0);
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, []);
    game.state.gameSetup.rules.diplomatCompleteCity = true;
    game.state.playerGold[0] = 2;
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, []);
    game.state.playerGold[0] = 3;
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, [["exchange-districts", 0, 1, 0]]);
});

test("Diplomat checks both receiving cities and allows exchanges that do not increase existing excess", () => {
    for (const ownCity of [[{type: "tavern", cost: 1}], [{type: "tavern", cost: 1}, {type: "tavern", cost: 1}, {type: "market", cost: 2}]]) {
        const {game, emitted} = gameClient({gameSetup: {rules: setup.normalizeRules()}, player: {action: "diplomat-action", hand: []}, playerGold: {0: 9}, playerDistricts: {0: ownCity, 1: [{type: "tavern", cost: 1}, {type: "temple", cost: 1}]}});
        game.handleClickBuilding(0, ownCity.length - 1);
        game.handleClickBuilding(1, ownCity.length === 1 ? 1 : 0);
        assert.deepEqual(emitted, []);
        if (ownCity.length > 1) game.handleClickBuilding(0, 0);
        game.handleClickBuilding(1, 0);
        assert.deepEqual(emitted, [["exchange-districts", 0, 1, 0]]);
    }
});

test("Magistrate cannot reveal an order to gain another copy unless its override is enabled", () => {
    const {game, emitted} = gameClient({targetSlot: 1, gameSetup: {rules: setup.normalizeRules()}, player: {action: "magistrate-open", hand: []}, playerDistricts: {0: [{type: "tavern", cost: 1}], 1: [{type: "tavern", cost: 1}]}});
    game.handleTokenOpen("yes");
    assert.deepEqual(emitted, []);
    game.state.gameSetup.rules.magistrateOverLimit = true;
    game.handleTokenOpen("yes");
    assert.deepEqual(emitted, [["magistrate-open", "yes"]]);
});

test("ordinary construction and Mirror results honor repeat caps while Quarry keeps its construction exception", () => {
    const {game, emitted} = gameClient({playerGold: {0: 6}, gameSetup: {rules: setup.normalizeRules({duplicateLimit: 1})}, player: {action: null, hand: [{type: "tavern", cost: 1}, {type: "mirror_hall", cost: 6}]}, playerDistricts: {0: [{type: "tavern", cost: 1}, {type: "tavern", cost: 1}], 1: [{type: "tavern", cost: 1}, {type: "market", cost: 2}]}});
    game.handleClickHandCard(0);
    assert.deepEqual(emitted, []);
    game.state.playerDistricts[0].push({type: "quarry", cost: 4});
    game.handleClickHandCard(0);
    assert.deepEqual(emitted, [["build", 0]]);
    game.state.playerDistricts[0].pop();
    game.handleClickHandCard(1);
    game.handleClickBuilding(1, 0);
    assert.equal(emitted.length, 1);
    game.handleClickBuilding(1, 1);
    assert.deepEqual(emitted[1], ["build-mirror", 1, 1, 1]);
});

test("the second Necropolis and Den of Thieves keep their hand index for gold and alternative payment", () => {
    for (const type of ["necropolis", "den_of_thieves"]) {
        const {game, emitted} = gameClient({player: {action: null, hand: [{type, cost: 6}, {type, cost: 6, buildDiscount: 2, wizard: true}, {type: "tavern", cost: 1}]}, playerDistricts: {0: [{type: "market", cost: 2}]}});
        game.handleClickHandCard(1);
        game.handleClickBuildForGold();
        assert.deepEqual(emitted, [["build", 1]]);
        game.handleClickHandCard(1);
        if (type === "necropolis") game.handleClickBuilding(0, 0);
        else game.handleApplyAction(0, [0]);
        assert.deepEqual(emitted[1], type === "necropolis" ? ["build-necropolis", 0, 1] : ["build-den-of-thieves", [0], 1]);
    }
});

test("district actions wait for Witch, Blackmailer and an out-of-turn Emperor response", () => {
    const blocked = [{currentCharacter: "1_2", player: {action: "witch-action", hand: []}},
        {currentCharacter: "1_2", witched: "4_1", witchedstate: 2}, {witched: "4_1", witchedstate: 2},
        {blackmailed: ["4_1"]}, {player: {action: "emperor-nores-action", hand: []}}, {player: {action: "blackmailed-response", hand: []}}];
    for (const change of blocked) {
        const {game, emitted} = gameClient(Object.assign({currentCharacter: "4_1", player: {action: null, hand: []}}, change));
        game.handleDistrictAction("divination_tower", 0);
        game.handleDistrictAction("catacombs", 1);
        assert.deepEqual(emitted, []);
    }
    const {game, emitted} = gameClient({currentCharacter: "4_1", tookResource: false});
    game.handleDistrictAction("divination_tower", 0);
    game.handleDistrictAction("catacombs", 1);
    assert.deepEqual(emitted, [["divination-tower-action", 0], ["catacombs-action", 1]]);
});

test("Cardinal finances the chosen Mirror copy using the original card payment and retains its target", () => {
    const {game, emitted} = gameClient({currentCharacter: "5_3", player: {action: "cardinal-action", hand: [{type: "mirror_hall", cost: 6, kind: 9}, ...Array.from({length: 6}, () => ({type: "tavern", cost: 1, kind: 6}))]}, playerGold: {0: 0, 1: 6}, playerCharacter: {0: ["5_3"], 1: []}, playerDistricts: {0: [], 1: [{type: "museum", cost: 4, kind: 9}]}});
    game.handleClickHandCard(0);
    game.handleClickBuilding(1, 0);
    assert.equal(game.state.userAction, "cardinal-action-player");
    assert.deepEqual(emitted, []);
    game.handleCardinalActionPlayer(1);
    for (let index = 1; index <= 6; index++) game.handleClickHandCard(index);
    game.handleCardinalActionCards();
    assert.deepEqual(emitted, [["cardinal-sell", 1, 0, [1, 2, 3, 4, 5, 6], 1, 0]]);
    assert.equal(game.state.mirrorTarget, null);
});

test("the selected discounted Necropolis can still use Cardinal financing from its gold choice", () => {
    const {game, emitted} = gameClient({currentCharacter: "5_3", player: {action: "cardinal-action", hand: [{type: "necropolis", cost: 5, kind: 9}, {type: "necropolis", cost: 5, kind: 9, buildDiscount: 2}, {type: "market", cost: 2}, {type: "temple", cost: 1}, {type: "tavern", cost: 1}]}, playerGold: {0: 0, 1: 3}, playerCharacter: {0: ["5_3"], 1: []}, playerDistricts: {0: [{type: "market", cost: 2}], 1: []}});
    game.handleClickHandCard(1);
    game.handleClickBuildForGold();
    assert.equal(game.state.userAction, "cardinal-action-player");
    assert.deepEqual(emitted, []);
    game.handleCardinalActionPlayer(1);
    for (const index of [2,3,4]) game.handleClickHandCard(index);
    game.handleCardinalActionCards();
    assert.deepEqual(emitted, [["cardinal-sell", 1, 1, [2,3,4]]]);
});


test("Diplomat clicking the first selected district again clears selection without exchanging", () => {
    for (const slot of [0, 1]) {
        const {game, emitted} = gameClient({player: {action: "diplomat-action", hand: []}, playerGold: {0: 9}, playerDistricts: {0: [{type: "tavern", cost: 1}], 1: [{type: "market", cost: 2}]}});
        game.handleClickBuilding(slot, 0);
        assert.deepEqual(Array.from(game.state.cardChosen), [slot, 0]);
        game.handleClickBuilding(slot, 0);
        assert.deepEqual(Array.from(game.state.cardChosen), []);
        assert.deepEqual(emitted, []);
    }
});

test("a Diplomat drops a retired seat's district and ignores clicks from the old table", () => {
    const own = [{type: "tavern", cost: 1}], other = [{type: "market", cost: 2}];
    const table = {phase: 2, currentPlayer: 0, playerSlots: ["host", null, "guest"],
        playerCharacter: {0: ["8_2"], 1: [0], 2: [0]}, playerDistricts: {0: own, 1: other, 2: other}};
    const retired = {...table, playerDistricts: {0: own, 2: other}, playerCharacter: {0: ["8_2"], 2: [0]}};
    const {game, handlers, emitted} = gameClient({...table, player: {action: "diplomat-action", hand: []},
        playerGold: {0: 5}}, true);
    game.handleClickBuilding(1, 0);
    handlers.state(table);
    assert.deepEqual(Array.from(game.state.cardChosen), [1, 0], "the empty seat is still participating");

    // Keep the old render while the removal has already arrived on the socket.
    const updates = [], apply = game.setState.bind(game);
    game.setState = change => updates.push(change);
    handlers.state(retired);
    game.handleClickBuilding(0, 0);
    assert.deepEqual(emitted, []);
    assert.deepEqual(Array.from(updates[0].cardChosen), []);
    game.setState = apply;
    updates.forEach(apply);
    game.handleClickBuilding(1, 0);
    assert.deepEqual(Array.from(game.state.cardChosen), [], "a stale click cannot select a missing district");
    game.handleClickBuilding(0, 0);
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, [], "the removed district cannot be the second side either");
    game.handleClickBuilding(2, 0);
    assert.deepEqual(emitted, [["exchange-districts", 0, 2, 0]]);
});

test("Mirror Hall clicking its hand card again cancels copying without building", () => {
    const {game, emitted} = gameClient({player: {hand: [{type: "mirror_hall", cost: 6, kind: 9}]}});
    game.handleClickHandCard(0);
    assert.equal(game.state.userAction, "mirror_hall");
    assert.equal(game.state.buildTarget, 0);
    game.handleClickHandCard(0);
    assert.equal(game.state.userAction, null);
    assert.equal(game.state.buildTarget, null);
    assert.deepEqual(Array.from(game.state.cardChosen), []);
    assert.deepEqual(emitted, []);
});


test("final city display reveals scored Secret Vaults without adding built districts", () => {
    const temple = {type: "temple", cost: 1, kind: 5};
    const {game, emitted} = gameClient({phase: 0, winnerPlayer: 0, playerDistricts: {0: [temple]}, playerScore: {0: 4},
        playerScoreDetails: {0: {citySize: 1, nominal: 1, bonuses: [{id: "secret_vault", label: "Тайное убежище", points: 3}], total: 4}}});
    const before = JSON.stringify(game.state);
    const displayed = game.getDisplayedDistricts(0);
    assert.deepEqual(Array.from(displayed, card => card.type), ["temple", "secret_vault"]);
    assert.equal(displayed[1].cost, 0);
    assert.equal(displayed[1].scoreOnly, true);
    assert.equal(JSON.stringify(game.state), before);
    assert.equal(setup.getPlayerScoreDetails(game.state, 0).citySize, 1);
    assert.equal(setup.getPlayerScoreDetails(game.state, 0).total, 4);
    assert.deepEqual(emitted, []);
});

test("final city display supports multiple Vaults and does not duplicate older displayed copies", () => {
    const {game} = gameClient({phase: 0, winnerPlayer: 1, playerDistricts: {0: [{type: "temple", cost: 1, kind: 5}]},
        playerScoreDetails: {0: {bonuses: [{id: "secret_vault", points: 6}]}}});
    assert.deepEqual(Array.from(game.getDisplayedDistricts(0), card => card.type), ["temple", "secret_vault", "secret_vault"]);
    game.state.playerDistricts[0].push({type: "secret_vault", cost: 0});
    assert.equal(game.getDisplayedDistricts(0).filter(card => card.type === "secret_vault").length, 2);
    assert.equal(game.state.playerDistricts[0].length, 2);
    game.state.phase = 2;
    game.state.playerDistricts[0].pop();
    assert.equal(game.getDisplayedDistricts(0).length, 1);
    game.state.phase = 0;
    game.state.winnerPlayer = null;
    assert.equal(game.getDisplayedDistricts(0).length, 1);
    game.state.gameEndReason = "aborted";
    assert.deepEqual(Array.from(game.getDisplayedDistricts(0), card => card.type), ["temple", "secret_vault", "secret_vault"]);
});

test("legacy final city display uses the public scored Vault bonus without reading private hand identities", () => {
    const {game} = gameClient({phase: 0, winnerPlayer: 0, ender: null, king: 1, citySize: 7,
        gameSetup: {rules: setup.normalizeRules()}, playerHand: {0: 1}, playerGold: {0: 2}, playerScore: {0: 4},
        playerDistricts: {0: [{type: "temple", cost: 1, kind: 5}]}});
    Object.defineProperty(game.state, "player", {get() {throw new Error("private hand was read");}});
    assert.deepEqual(Array.from(game.getDisplayedDistricts(0), card => card.type), ["temple", "secret_vault"]);
});


function fleaMarketClient(state = {}, connect = false) {
    return gameClient(Object.assign({turnId: 12, currentCharacter: "4_1", tookResource: false,
        playerGold: {0: 0}, playerSlots: ["host", "guest"], hostId: "host", userId: "host",
        player: {action: null, hand: [{type: "secret_vault", cost: 0, kind: 9, instanceId: "hand-1"},
            {type: "museum", cost: 5, kind: 9, instanceId: "hand-2"}]},
        playerDistricts: {0: [{type: "flea_market", cost: 2, kind: 9, instanceId: "market-1"},
            {type: "flea_market", cost: 2, kind: 9, instanceId: "market-2"}]}
    }, state), connect);
}

test("Flea Market immediately exchanges the clicked hand card using the activated source", () => {
    for (const tookResource of [false, true]) for (const index of [0, 1]) {
        const {game, emitted} = fleaMarketClient({tookResource, buildingBan: true, buildDistricts: 0, districtDeckCount: 0, districtDiscardCount: 0});
        game.handleDistrictAction("flea_market", 1);
        assert.equal(game.state.userAction, "flea_market");
        assert.deepEqual(emitted, []);
        game.handleClickHandCard(index);
        assert.deepEqual(emitted, [["flea-market-action", index, 1]]);
        assert.equal(game.state.userAction, null);
        assert.equal(game.state.fleaMarketContext, null);
        assert.equal(game.state.districtSource, null);
        assert.deepEqual(Array.from(game.state.cardChosen), []);
    }
});

test("Flea Market cancellation consumes nothing and stale Wizard choose does not block exchange", () => {
    const {game, emitted} = fleaMarketClient();
    game.state.player.choose = [{type: "tavern"}];
    game.state.player.action = "wizard-action";
    game.handleDistrictAction("flea_market", 0);
    game.handleStopUserAction();
    assert.deepEqual(emitted, []);
    assert.equal(game.state.fleaMarketContext, null);
    game.handleDistrictAction("flea_market", 0);
    game.handleClickHandCard(1);
    assert.deepEqual(emitted, [["flea-market-action", 1, 0]]);
    assert.equal(game.state.userAction, null);
});

test("Flea Market validates the exact unused source and requires a hand and an ordinary active turn", () => {
    const blocked = [
        {phase: 3}, {currentPlayer: 1}, {winnerPlayer: 0},
        {witched: "4_1", witchedstate: 2}, {blackmailed: ["4_1"]},
        ...["magistrate-open", "seer-return", "blackmailed-response", "blackmailed-open", "emperor-nores-action"]
            .map(action => ({player: {action, hand: [{type: "temple"}]}})),
        {player: {action: null, hand: []}},
        {playerDistricts: {0: [{type: "flea_market", actionsUsed: {flea_market: 12}}]}},
        {playerDistricts: {0: [{type: "museum"}]}}
    ];
    for (const state of blocked) {
        const {game, emitted} = fleaMarketClient(state);
        game.handleDistrictAction("flea_market", 0);
        assert.equal(game.state.userAction, null, JSON.stringify(state));
        assert.deepEqual(emitted, []);
    }
    for (const sourceIndex of [undefined, null, "0", -1, 0.5, 9]) {
        const {game} = fleaMarketClient();
        game.handleDistrictAction("flea_market", sourceIndex);
        assert.equal(game.state.userAction, null);
    }
    const {game} = fleaMarketClient();
    game.state.playerDistricts[0][0].actionsUsed = {flea_market: 11};
    game.handleDistrictAction("flea_market", 0);
    assert.equal(game.state.userAction, "flea_market");
});

test("Flea Market rejects stale hand, source, turn and mandatory-response contexts before exchanging", () => {
    const mutations = [
        game => game.state.player.hand.reverse(),
        game => game.state.player.hand.push({type: "temple"}),
        game => {game.state.player.hand[0].buildDiscount = 1;},
        game => game.state.playerDistricts[0].shift(),
        game => game.state.playerDistricts[0].reverse(),
        game => {game.state.playerDistricts[0][0] = {...game.state.playerDistricts[0][0], instanceId: "replacement"};},
        game => {game.state.playerDistricts[0][0].actionsUsed = {flea_market: 12};},
        game => {game.state.turnId++;},
        game => {game.state.phase = 3;},
        game => {game.state.player.action = "seer-return";},
        game => {game.state.witched = "4_1"; game.state.witchedstate = 2;},
        game => {game.state.blackmailed = ["4_1"];}
    ];
    for (const mutate of mutations) {
        const {game, emitted} = fleaMarketClient();
        game.handleDistrictAction("flea_market", 0);
        mutate(game);
        game.handleClickHandCard(0);
        assert.deepEqual(emitted, []);
        assert.equal(game.state.userAction, null);
        assert.equal(game.state.fleaMarketContext, null);
    }
    const {game, emitted} = fleaMarketClient();
    game.handleDistrictAction("flea_market", 0);
    game.state.player.hand.shift();
    game.handleClickHandCard(0);
    assert.equal(game.state.userAction, null);
    assert.deepEqual(emitted, []);
});

test("both real socket state handlers cancel stale Flea Market selections and retain unchanged contexts", () => {
    for (const kind of ["public", "private"]) {
        const {game, emitted, handlers} = fleaMarketClient({}, true);
        game.handleDistrictAction("flea_market", 1);
        if (kind === "private") {
            handlers["player-state"](JSON.parse(JSON.stringify(game.state.player)));
            assert.equal(game.state.userAction, "flea_market");
            handlers["player-state"]({...game.state.player, hand: game.state.player.hand.slice(1)});
        } else {
            const publicState = {phase: 2, currentPlayer: 0, playerSlots: ["host", "guest"],
                hostId: "host", turnId: 12, playerDistricts: JSON.parse(JSON.stringify(game.state.playerDistricts))};
            handlers.state(publicState);
            assert.equal(game.state.userAction, "flea_market");
            handlers.state({...publicState, playerDistricts: {0: publicState.playerDistricts[0].slice(0, 1)}});
        }
        assert.equal(game.state.userAction, null, kind);
        assert.equal(game.state.fleaMarketContext, null, kind);
        assert.deepEqual(Array.from(game.state.cardChosen), [], kind);
        assert.deepEqual(emitted, []);
    }
});

test("Framework only starts when the character can still build a legal hand card", () => {
    const card = (type, extra = {}) => ({type, cost: setup.districts[type].cost, kind: setup.districts[type].type, ...extra});
    const cases = [
        {buildDistricts: -1, currentCharacter: "7_2", hand: [card("temple"), card("stable")], allowed: false},
        {buildDistricts: 0, hand: [card("temple")], allowed: false},
        {buildDistricts: 0, hand: [card("stable")], allowed: true},
        {buildDistricts: 0, currentCharacter: "6_3", hand: [card("market")], allowed: true},
        {buildDistricts: 0, hand: [card("temple", {wizard: true})], allowed: true},
        {buildDistricts: 1, buildingBan: true, hand: [card("temple")], allowed: false},
        {buildDistricts: 1, hand: [card("secret_vault")], allowed: false},
        {buildDistricts: 1, hand: [card("temple")], allowed: true},
        {buildDistricts: 1, hand: [card("framework")], allowed: true},
        {buildDistricts: 1, hand: [], allowed: false}
    ];
    for (const {hand, allowed, ...state} of cases) {
        const {game, emitted} = gameClient({playerGold: {0: 0}, player: {action: null, hand},
            playerDistricts: {0: [card("framework")]}, ...state});
        game.handleDistrictAction("framework", 0);
        assert.equal(game.state.userAction, allowed ? "framework" : null, JSON.stringify(state) + JSON.stringify(hand));
        assert.deepEqual(emitted, []);
    }
});
test("Diplomat hints distinguish the first choice, the second choice and cancellation", () => {
    for (const slot of [0, 1]) {
        const {game, emitted} = gameClient({player: {action: "diplomat-action", hand: []}, playerGold: {0: 9},
            playerDistricts: {0: [{type: "tavern", cost: 1}], 1: [{type: "market", cost: 2}]}});
        for (const target of [0, 1])
            assert.equal(game.getRankEightTarget(target, 0).details, "Выберите первую сторону обмена");
        game.handleClickBuilding(slot, 0);
        assert.equal(game.getRankEightTarget(slot, 0).details, "Выберите вторую сторону обмена");
        const pair = game.getRankEightTarget(1 - slot, 0);
        assert.equal(pair.cost, 1);
        assert.equal(pair.details, null);
        game.state.playerGold[0] = 0;
        const blocked = game.getRankEightTarget(1 - slot, 0);
        assert.equal(blocked.cost, 1);
        assert.equal(blocked.reason, "Недостаточно золота: нужно 1");
        assert.equal(blocked.details, null);
        game.handleClickBuilding(slot, 0);
        assert.equal(game.getRankEightTarget(slot, 0).details, "Выберите первую сторону обмена");
        assert.deepEqual(emitted, []);
    }
});

test("Strategist previews the bank compensation, required reserve and retained discount, with Bishop protection under Witch control", () => {
    const {game, emitted} = gameClient({stateRevision: 17, currentCharacter: "8_4", citySize: 7,
        player: {action: "strategist-action", hand: []}, playerCharacter: {0: ["8_4"], 1: ["1_2"], 2: ["5_1"]},
        playerGold: {0: 5}, playerDistricts: {0: [], 1: [{type: "temple", cost: 1}], 2: [{type: "market", cost: 2, buildDiscount: 2}, {type: "great_wall", cost: 6}]},
        witched: "5_1", witchedstate: 1});
    assert.match(game.getRankEightTarget(1, 0).reason, /Епископ/);
    assert.equal(game.getRankEightTarget(2, 0).reserve, 5);
    assert.equal(game.getRankEightTarget(2, 0).compensation, 2);
    assert.match(game.getRankEightTarget(2, 0).details, /скидка.*2/i);
    assert.equal(game.getRankEightTarget(1, 0).details, null);
    game.state.playerDistricts[1][0].buildDiscount = 0;
    assert.equal(game.getRankEightTarget(1, 0).details, null);
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, []);
    game.handleClickBuilding(2, 0);
    assert.deepEqual(emitted, [["strategist-return", 2, 0, 17]]);
});

test("Restorer selects a city district first, sees only legal replacements and loses a stale selection", () => {
    const {game, emitted, handlers} = gameClient({stateRevision: 12, currentCharacter: "9_4", buildDistricts: -1,
        userSlot: 0, currentPlayer: 0, playerSlots: ["host", "other"], playerGold: {0: 0},
        player: {action: "restorer-action", shamanForbiddenKind: 5, hand: ["temple", "secret_vault", "market"].map(type => ({type, cost: setup.districts[type].cost}))},
        playerDistricts: {0: [{type: "catacombs", cost: 2}], 1: [{type: "tavern", cost: 1}]}}, true);
    game.handleClickBuilding(1, 0);
    assert.equal(game.state.userAction, null);
    game.handleClickBuilding(0, 0);
    assert.match(game.getHandBuildHint(0), /Шаман/);
    assert.match(game.getHandBuildHint(1), /убежище/i);
    assert.match(game.getHandBuildHint(2), /0.*1/);
    game.handleClickBuilding(0, 0);
    assert.equal(game.state.userAction, null);
    game.handleClickBuilding(0, 0);
    game.handleClickHandCard(0);
    assert.deepEqual(emitted, []);
    handlers.state({stateRevision: 13, currentPlayer: 0, playerSlots: ["host", "other"], phase: 2});
    assert.equal(game.state.userAction, null);
    game.handleClickBuilding(0, 0);
    game.handleClickHandCard(2);
    assert.deepEqual(emitted, [["restore-district", 0, 2, 13]]);
});

test("Restorer's hand and copy choices use the incoming discounted price against the outgoing nominal", () => {
    const {game, emitted} = gameClient({stateRevision: 9, currentCharacter: "9_4", buildDistricts: -1, playerGold: {0: 0},
        player: {action: "restorer-action", hand: [{type: "mirror_hall", cost: 6, kind: 9, buildDiscount: 1}]},
        playerDistricts: {0: [{type: "market", cost: 2}], 1: [{type: "cathedral", cost: 5, kind: 5}]}});
    assert.equal(game.getRestorerTarget(0, 0).available, true);
    game.handleClickBuilding(0, 0);
    assert.equal(game.isHandBuildTargetBlocked(0), false);
    game.handleClickHandCard(0);
    assert.equal(game.canCopyMirrorTarget(1, 0), true);
    game.handleClickBuilding(1, 0);
    assert.deepEqual(emitted, [["restore-district", 0, 0, 9, 1, 0]]);
    game.state.player.hand[0].buildDiscount = 0;
    assert.equal(game.getRestorerTarget(0, 0).available, false);
});

test("Bandit sends eligible role selections and leaves public placement to the server", () => {
    const {game, emitted, handlers} = gameClient({currentCharacter: "2_4", turnId: 2, banditMarks: {},
        characterInGame: ["1_2", "2_4", "3_4", "4_4", "5_4", "6_4"], characterFace: ["6_4"],
        assassined: "5_4", witched: "4_4", playerSlots: ["host", "other"], player: {action: "bandit-action", hand: []}}, true);
    for (const role of ["1_2", "6_4", "5_4"]) game.handleActionRank2(role);
    game.handleActionRank2("4_4");
    assert.deepEqual(emitted, [["bandit-mark", 2, "select", "4_4"]]);
    handlers["player-state"]({action: "bandit-action", banditDraft: "4_4", hand: []});
    assert.deepEqual(game.state.banditMarks, {});
    game.handleActionRank2("3_4");
    assert.deepEqual(emitted, [["bandit-mark", 2, "select", "4_4"], ["bandit-mark", 2, "select", "3_4"]]);
});

test("the Puppeteer can swap and predict a vacant seat with a role, but cannot target a removed seat", () => {
    const {game, handlers, emitted} = gameClient({currentCharacter: "1_4", turnId: 1,
        playerSlots: ["host", "a", null, null], playerCharacter: {0: ["1_4"], 1: [0], 2: [0]},
        characterInGame: ["1_4", "4_1"],
        player: {action: "puppeteer-action", hand: []}}, true);
    assert.equal(game.isPuppeteerTarget(2), true);
    assert.equal(game.isPuppeteerTarget(3), false);
    game.handlePuppeteerTarget(2);
    handlers.state({phase: 2, currentPlayer: 0, playerSlots: game.state.playerSlots, playerCharacter: {0: ["1_4"], 1: [0]}});
    assert.equal(game.state.puppeteerTarget, null);
    assert.equal(game.isPuppeteerTarget(1), false);
    handlers.state({phase: 2, currentPlayer: 0, playerSlots: game.state.playerSlots, playerCharacter: {0: ["1_4"], 1: [0], 2: [0]}});
    game.handlePuppeteerTarget(1);
    game.handlePuppeteerTarget(2);
    handlers.state({phase: 2, currentPlayer: 0, playerSlots: game.state.playerSlots, puppeteerMarks: [{slot: 1}, {slot: 2}]});
    handlers["player-state"]({action: "puppeteer-predict", hand: []});
    game.handlePuppeteerPrediction(2);
    game.handlePuppeteerGuess("4_1");
    assert.deepEqual(emitted, [["puppeteer-swap", 1, [1, 2]], ["puppeteer-guess", 1, 2, "4_1"]]);
});

test("Puppeteer swaps on the second seat click and predicts separately at either marked seat", () => {
    const {game, emitted, handlers} = gameClient({currentCharacter: "1_4", turnId: 1,
        playerSlots: ["host", "a", "b", null], characterInGame: ["1_4", "8_2"],
        playerCharacter: {0: ["1_4"], 1: [0], 2: [0]},
        player: {action: "puppeteer-action", hand: []}}, true);
    game.handlePuppeteerTarget(0);
    game.handlePuppeteerTarget(3);
    assert.equal(game.state.puppeteerTarget, null);
    game.handlePuppeteerTarget(1);
    game.handlePuppeteerGuess("8_2");
    assert.deepEqual(emitted, []);
    handlers.state({phase: 2, currentPlayer: 0, playerSlots: ["host", "c", "b", null]});
    assert.equal(game.state.puppeteerTarget, null);
    game.handlePuppeteerTarget(2);
    game.handlePuppeteerTarget(1);
    assert.deepEqual(emitted, [["puppeteer-swap", 1, [2, 1]]]);
    handlers.state({phase: 2, currentPlayer: 0, playerSlots: ["host", "c", "b", null], puppeteerMarks: [{slot: 2}, {slot: 1}]});
    handlers["player-state"]({action: "puppeteer-predict", hand: []});
    game.handlePuppeteerPrediction(1);
    game.handlePuppeteerGuess("1_4");
    assert.equal(emitted.length, 1);
    game.handlePuppeteerGuess("8_2");
    handlers.state({phase: 2, currentPlayer: 0, playerSlots: ["host", "c", "b", null], puppeteerMarks: [{slot: 2}, {slot: 1, predicted: true}]});
    game.handlePuppeteerPrediction(1);
    assert.equal(game.state.userAction, null);
    game.handlePuppeteerPrediction(2);
    game.handlePuppeteerGuess("8_2");
    assert.deepEqual(emitted, [["puppeteer-swap", 1, [2, 1]], ["puppeteer-guess", 1, 1, "8_2"], ["puppeteer-guess", 1, 2, "8_2"]]);
});

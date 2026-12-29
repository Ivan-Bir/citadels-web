"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const setup = require("../public/setup");
const source = fs.readFileSync(require.resolve("../public/app.jsx"), "utf8");

// These class sections contain no JSX: run their real handlers without Babel or a browser.
function loadClass(name, firstExcludedMethod, globals = {}) {
    const start = source.indexOf("class " + name + " extends React.Component");
    const end = source.indexOf("    " + firstExcludedMethod + "(", start);
    assert.ok(start >= 0 && end > start, "Unable to find the frontend class section");
    class Component {
        constructor(props) { this.props = props; }
        setState(change) {
            this.state = Object.assign({}, this.state, typeof change === "function" ? change(this.state, this.props) : change);
        }
    }
    const context = vm.createContext({React: {Component}, CitadelsSetup: setup, ...globals});
    vm.runInContext(source.slice(0, source.indexOf("class Player extends React.Component")) + source.slice(start, end) + "}\nglobalThis.TestClass = " + name, context);
    return context.TestClass;
}

function mountedGame() {
    const document = {body: {style: {}}};
    const handlers = {};
    const socket = {on(event, handler) {handlers[event] = handler;}, emit() {}};
    const Game = loadClass("Game", "getSound", {
        localStorage: {}, document, window: {socket}, setTimeout, clearTimeout,
        CommonRoom: {
            roomInit(game) {game.socket = socket; game.userId = "host"; game.roomId = "test"; return {roomId: "test"};},
            processCommonRoom() {}
        }
    });
    const game = new Game();
    game.state = {...game.state, phase: 0, userSlot: 0, currentPlayer: 0, hostId: "host",
        showCreateGamePanel: true, setupPending: false, setupError: "previous error", buildTarget: null};
    game.componentDidMount();
    return {game, handlers, document};
}

test("background choice persists independently of invalid setup input and survives JSON import", () => {
    const data = new Map();
    const storage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value)};
    const Panel = loadClass("CreateGamePanel", "renderStartingSettings", {
        window: {sessionStorage: storage}, FileReader: class {readAsText() {}}
    });
    const props = {
        data: {phase: 0, userId: "host", hostId: "host", playerSlots: ["host", "player"]},
        game: {roomId: "room", socket: {emit() {assert.fail("Background edits must stay local");}}}
    };
    const panel = new Panel(props);
    panel.state.starting.gold = "";
    panel.handleBackgroundChange("waterfront");
    const restored = new Panel(props);
    assert.equal(restored.state.backgroundId, "waterfront");
    restored.presets = {};
    const imported = setup.getDefaultSetup();
    imported.starting.gold = 7;
    restored.handleImportSetup({target: {files: [{size: 1}], value: "settings.json"}});
    restored.importReader.result = setup.serializeSetup(imported);
    restored.importReader.onload();
    assert.equal(restored.state.backgroundId, "waterfront");
    assert.equal(restored.state.starting.gold, 7);
    assert.equal(Object.hasOwn(restored.getSetup(), "backgroundId"), false);
    assert.equal(setup.serializeSetup(restored.getSetup()).includes('"waterfront"'), false);
    for (const change of [{phase: 1}, {hostId: "other"}, {setupPending: true}]) {
        const blocked = new Panel(props);
        Object.assign(props.data, change);
        blocked.handleBackgroundChange("royal");
        assert.equal(blocked.state.backgroundId, "waterfront");
        Object.assign(props.data, {phase: 0, hostId: "host", setupPending: false});
    }
});

test("public room state applies a common background, retains it in the lobby and resets for an old room", () => {
    const {handlers, document} = mountedGame();
    const state = {phase: 1, hostId: "host", currentPlayer: 0, playerSlots: ["host", "player"], backgroundId: "waterfront"};
    handlers.state(state);
    assert.equal(document.body.style.backgroundImage, 'url("/citadels/backgrounds/waterfront.webp")');
    handlers.state({...state, phase: 0});
    assert.equal(document.body.style.backgroundImage, 'url("/citadels/backgrounds/waterfront.webp")');
    handlers.state({...state, backgroundId: undefined});
    assert.equal(document.body.style.backgroundImage, 'url("/citadels/bg.jpg")');
});

test("an externally started game closes the editor independently of the local start request", () => {
    for (const phase of [1, 1.5, 2, 3]) {
        for (const setupPending of [false, true]) {
            const {game, handlers} = mountedGame();
            game.state.setupPending = setupPending;
            handlers.state({phase, hostId: "host", currentPlayer: 0, playerSlots: ["host", "player"]});
            assert.equal(game.state.showCreateGamePanel, false);
            assert.equal(game.state.setupPending, false);
            assert.equal(game.state.setupError, null);
        }
    }
});

test("losing ownership closes the editor while ordinary lobby updates preserve it", () => {
    const {game, handlers} = mountedGame();
    handlers.state({phase: 0, hostId: "host", currentPlayer: 0, playerSlots: ["host", "player"]});
    assert.equal(game.state.showCreateGamePanel, true);
    handlers.state({phase: 0, hostId: "player", currentPlayer: 0, playerSlots: ["host", "player"]});
    assert.equal(game.state.showCreateGamePanel, false);
});

test("import and export refuse an active game, another host and an unmounted panel", () => {
    let reads = 0, exports = 0;
    const Panel = loadClass("CreateGamePanel", "renderStartingSettings", {
        FileReader: class {readAsText() {reads++;}},
        URL: {createObjectURL() {exports++;}}, Blob: class {}
    });
    for (const change of [{phase: 1}, {phase: 2}, {hostId: "other"}, {unmounted: true}]) {
        const props = {data: {phase: 0, userId: "host", hostId: "host", playerSlots: ["host", "player"]}};
        Object.assign(props.data, change);
        const panel = new Panel(props);
        panel.unmounted = change.unmounted === true;
        const before = JSON.stringify(panel.state);
        panel.handleImportSetup({target: {files: [{size: 1}], value: "test.json"}});
        panel.handleExportSetup();
        assert.equal(JSON.stringify(panel.state), before);
    }
    assert.equal(reads, 0);
    assert.equal(exports, 0);
});

test("a pending file read cannot apply its setup after the game starts or ownership changes", () => {
    const Panel = loadClass("CreateGamePanel", "renderStartingSettings", {
        FileReader: class {readAsText() {}},
    });
    for (const change of [{phase: 1}, {hostId: "other"}]) {
        const props = {data: {phase: 0, userId: "host", hostId: "host", playerSlots: ["host", "player"]}};
        const panel = new Panel(props);
        panel.handleImportSetup({target: {files: [{size: 1}], value: "test.json"}});
        assert.equal(panel.state.importPending, true);
        const nextSetup = setup.getDefaultSetup(); nextSetup.starting.gold = 19;
        panel.importReader.result = setup.serializeSetup(nextSetup);
        Object.assign(props.data, change);
        panel.importReader.onload();
        assert.equal(panel.state.starting.gold, 2);
    }
});

test("reset restores all four settings blocks, recovers invalid input and preserves the pack and discard rule", () => {
    const Panel = loadClass("CreateGamePanel", "renderStartingSettings");
    for (const players of [2, 3, 4]) {
        const panel = new Panel({data: {
            phase: 0, userId: "host", hostId: "host",
            playerSlots: Array.from({length: players}, (_, i) => i ? "player" + i : "host")
        }});
        panel.state.basicCounts.manor = 9;
        panel.state.timerSettings.enabled = false;
        panel.state.starting = {handSize: 6, minUnique: 2, gold: 5, exactUnique: true, firstCrownReduction: {cards: 1, gold: 2}};
        panel.state.rules = {citySize: 10, bonuses: {firstCity: 6, otherCities: 1, allColors: 0}, preventRepeatedRandomDiscard: true, duplicateLimit: 3, diplomatCompleteCity: true, magistrateOverLimit: true, banditShareOnMagicianExchange: true};
        panel.handleSetupNumberChange("rules", "resourceGold", "5");
        panel.handleSetupNumberChange("rules", "resourceCards", "3");
        const before = panel.getSetup();
        assert.equal(before.rules.resourceGold, 5);
        assert.equal(before.rules.resourceCards, 3);
        panel.state.starting.handSize = "";
        panel.state.rules.bonuses.firstCity = -1;
        panel.handleResetStartingSettings();
        const after = panel.getSetup();
        assert.deepEqual(after, {...before, starting: setup.normalizeStarting(), rules: setup.normalizeRules({preventRepeatedRandomDiscard: true})});
        assert.equal(setup.getCitySize(players, after.rules), players === 3 ? 8 : 7);
    }
});

test("reset refuses an active game, another host and a pending import or start", () => {
    const Panel = loadClass("CreateGamePanel", "renderStartingSettings");
    for (const change of [{phase: 1}, {hostId: "other"}, {setupPending: true}, {importPending: true}]) {
        const props = {data: {phase: 0, userId: "host", hostId: "host", playerSlots: ["host", "player"]}};
        const panel = new Panel(props);
        panel.state.starting.gold = 7;
        Object.assign(props.data, change);
        panel.state.importPending = change.importPending;
        const before = JSON.stringify(panel.state);
        panel.handleResetStartingSettings();
        assert.equal(JSON.stringify(panel.state), before);
    }
});

test("separate setup events survive ordinary room updates and clear on entering an empty room", () => {
    const {game, handlers} = mountedGame();
    const value = setup.getDefaultSetup();
    value.rules.bonuses.allColors = 9;
    handlers["game-setup"](value);
    handlers.state({phase: 1, hostId: "host", currentPlayer: 0, playerSlots: ["host", "player"]});
    assert.deepEqual(game.state.gameSetup, value);
    handlers["game-setup"](null);
    assert.equal(game.state.gameSetup, null);
});

test("setup viewer counts vacant participants until their slots are removed", () => {
    const Viewer = loadClass("SetupViewer", "render");
    const data = {phase: 2, playerSlots: ["host", "one", null, "three", "four", null, null, null],
        playerCharacter: {0: [0], 1: [0], 2: [0], 3: [0], 4: [0]}};
    const viewer = new Viewer({data});
    assert.equal(viewer.getPlayerCount(), 5);
    delete data.playerCharacter[2];
    assert.equal(viewer.getPlayerCount(), 4);
});

test("setup viewer keeps the completed party count when the next lobby changes", () => {
    const Viewer = loadClass("SetupViewer", "render");
    const data = {phase: 0, playerSlots: ["host", "one", "two", "three", "four", null, null, null],
        playerCharacter: {0: [], 1: [], 2: [], 3: [], 4: []}};
    const viewer = new Viewer({data});
    data.playerSlots[5] = "newcomer";
    assert.equal(viewer.getPlayerCount(), 5);
    data.playerSlots.fill(null);
    assert.equal(viewer.getPlayerCount(), 5);
});

test("setup viewer falls back to occupied seats without a recorded party roster", () => {
    const Viewer = loadClass("SetupViewer", "render");
    for (const playerCharacter of [undefined, null, {}]) {
        const viewer = new Viewer({data: {phase: 0,
            playerSlots: ["host", null, "two", null, null, null, null, null], playerCharacter}});
        assert.equal(viewer.getPlayerCount(), 2);
    }
});

test("a fresh editor preselects the special districts without applying a preset or changing other defaults", () => {
    const Panel = loadClass("CreateGamePanel", "renderStartingSettings");
    const unique = {
        haunted_quarter: 1, keep: 1, framework: 1, arsenal: 1, observatory: 1, poor_house: 1,
        basilica: 1, museum: 1, well_of_wishes: 1, factory: 1, capitol: 1, necropolis: 1,
        forgery: 1, laboratory: 1, school_of_magic: 1, den_of_thieves: 1, dragon_gate: 1,
        great_wall: 1, library: 1, gold_mine: 1, catacombs: 1, architects_workshop: 1,
        winery: 1, mirror_hall: 1, divination_tower: 1, artisans_court: 1, judicial_chamber: 1,
        flea_market: 1, masons_guild: 1, philharmonic: 1
    };
    for (let players = 2; players <= 8; players++) {
        const playerSlots = Array.from({length: players}, (_, i) => i ? "player" + i : "host");
        const panel = new Panel({data: {phase: 0, userId: "host", hostId: "host", playerSlots}});
        const expected = setup.getDefaultSetup(players);
        expected.districts.unique = unique;
        expected.metadata.presetId = null;
        const initial = structuredClone(panel.getSetup());
        assert.deepEqual(initial, expected);
        assert.deepEqual(setup.getStartErrors(initial, players), []);
    }
});

test("host edits persist locally across remounts without sending any socket messages", () => {
    const data = new Map();
    let writes = 0;
    const storage = {
        getItem(key) {return data.get(key) ?? null;},
        setItem(key, value) {writes++; data.set(key, value);},
        removeItem(key) {data.delete(key);}
    };
    const Panel = loadClass("CreateGamePanel", "renderStartingSettings", {
        window: {sessionStorage: storage}, document: {body: {style: {overflow: ""}}}
    });
    const props = {
        data: {phase: 0, userId: "host", hostId: "host", playerSlots: ["host", "player"]},
        game: {roomId: "room", socket: {emit() {assert.fail("Local drafts must not send socket messages");}}}
    };
    const panel = new Panel(props);
    panel.componentDidMount();
    panel.handleClickDistrict("museum");
    panel.handleSetupNumberChange("starting", "gold", "7");
    panel.componentDidUpdate();
    assert.equal(writes, 2);
    panel.componentWillUnmount();
    const restored = new Panel(props);
    restored.componentDidMount();
    assert.equal(restored.isDistrictSelected("museum"), false);
    assert.equal(restored.state.starting.gold, 7);
    assert.equal(writes, 2, "Opening the editor should not rewrite an unchanged draft");
    restored.handleSetupNumberChange("starting", "gold", "");
    restored.componentDidUpdate();
    assert.equal(writes, 2);
    assert.equal(new Panel(props).state.starting.gold, 7);

    const otherRoom = new Panel({...props, game: {...props.game, roomId: "other"}});
    assert.equal(otherRoom.isDistrictSelected("museum"), true);
    assert.equal(otherRoom.state.starting.gold, 2);
    props.data.hostId = "other";
    restored.handleSetupNumberChange("starting", "gold", "19");
    restored.componentDidUpdate();
    restored.componentWillUnmount();
    assert.equal(writes, 2);
    const viewer = new Panel(props);
    assert.equal(viewer.state.starting.gold, 2);
});

test("structural import preserves restricted copies for a future four-player party without enabling UI additions", () => {
    const Panel = loadClass("CreateGamePanel", "renderStartingSettings", {FileReader: class {readAsText() {}}});
    const panel = new Panel({data: {phase: 0, userId: "host", hostId: "host", playerSlots: ["host", "player"]}});
    panel.presets = {};
    const pack = setup.getDefaultSetup(4);
    pack.districts.unique = {theater: 3, conspirators_house: 2};
    panel.handleImportSetup({target: {files: [{size: 1}], value: "pack.json"}});
    panel.importReader.result = setup.serializeSetup(pack);
    panel.importReader.onload();
    assert.equal(panel.state.importError, null);
    assert.deepEqual(panel.getSetup().districts.unique, {theater: 3, conspirators_house: 2});
    assert.ok(setup.getStartErrors(panel.getSetup(), 2).length);
    for (const creatorMode of [false, true]) {
        panel.handleCreatorModeChange(creatorMode);
        for (const district of ['theater', 'conspirators_house'])
            panel.handleAddDistrictCopy(district, {stopPropagation() {}});
        assert.deepEqual(panel.getSetup().districts.unique, {theater: 3, conspirators_house: 2});
    }
});

test("creator mode survives remount without entering the exported game setup", () => {
    const data = new Map();
    const storage = {getItem(k) {return data.get(k) ?? null;}, setItem(k,v) {data.set(k,v);}, removeItem(k) {data.delete(k);}};
    const Panel = loadClass("CreateGamePanel", "renderStartingSettings", {window: {sessionStorage: storage}, document: {body: {style: {overflow: ""}}}});
    const props = {data: {phase: 0, userId: "host", hostId: "host", playerSlots: ["host", "player"]}, game: {roomId: "creator"}};
    const panel = new Panel(props);
    panel.state.creatorMode = true;
    panel.state.preserveCharacters = true;
    panel.componentDidUpdate();
    const restored = new Panel(props);
    assert.equal(restored.state.creatorMode, true);
    assert.equal(Object.hasOwn(restored.getSetup(), "creatorMode"), false);
    assert.equal(Object.hasOwn(restored.getSetup().rules, "creatorMode"), false);
});

test("the Workshop stays with the five-gold districts in the editor and the setup viewer", () => {
    const Panel = loadClass("CreateGamePanel", "renderStartingSettings");
    const panel = new Panel({data: {phase: 0, userId: "host", hostId: "host", playerSlots: ["host", "guest"]}});
    const ids = Array.from(panel.getSelectableDistricts());
    const costs = ids.map(id => setup.districts[id].cost);
    assert.equal(costs[ids.indexOf("architects_workshop")], 5);
    assert.deepEqual(costs, [...costs].sort((a, b) => a - b));
    const list = vm.runInNewContext(source.slice(0, source.indexOf("class Player extends React.Component"))
        + "specialDistrictsByCost", {CitadelsSetup: setup});
    const districts = {unique: {laboratory: 1, architects_workshop: 1, observatory: 1}, basic: {stone_bridge: 1}};
    assert.deepEqual(Array.from(list(districts)), ["stone_bridge", "observatory", "architects_workshop", "laboratory"]);
});

test('Stone Bridge is selected alongside special cards without gaining a district type', () => {
    const Panel = loadClass('CreateGamePanel', 'renderStartingSettings');
    const panel = new Panel({data: {phase: 0, userId: 'host', hostId: 'host', playerSlots: ['host', 'player']}});
    assert.ok(panel.getSelectableDistricts().includes('stone_bridge'));
    assert.equal(panel.isDistrictSelected('stone_bridge'), false);
    const initial = panel.getSetup();
    panel.handleClickDistrict('stone_bridge');
    const selected = panel.getSetup();
    assert.equal(panel.isDistrictSelected('stone_bridge'), true);
    assert.equal(selected.districts.basic.stone_bridge, 1);
    assert.deepEqual(selected.districts.unique, initial.districts.unique);
    assert.equal(setup.districts.stone_bridge.type, 0);
    panel.handleAddDistrictCopy('stone_bridge', {stopPropagation() {}});
    const restored = setup.parseSetup(setup.serializeSetup(panel.getSetup()));
    assert.equal(restored.districts.basic.stone_bridge, 2);
    assert.deepEqual(restored.districts.unique, initial.districts.unique);
    panel.handleClickDistrict('stone_bridge');
    assert.equal(panel.getSetup().districts.basic.stone_bridge, 0);
});

test('special district copies activate an excluded card and survive closing advanced settings until the card resets them', () => {
    const Panel = loadClass('CreateGamePanel', 'renderStartingSettings');
    const panel = new Panel({data: {phase: 0, userId: 'host', hostId: 'host', playerSlots: ['host', 'player']}});
    panel.state.uniqueCounts = {};
    let stopped = 0;
    const event = {stopPropagation() {stopped++;}};
    panel.handleToggleAdvancedSettings();
    assert.equal(panel.state.advancedOpen, true);
    panel.handleAddDistrictCopy('museum', event);
    assert.equal(panel.isDistrictSelected('museum'), true);
    assert.equal(panel.getDistrictCopies('museum'), 1);
    panel.handleAddDistrictCopy('museum', event);
    assert.equal(panel.getDistrictCopies('museum'), 2);
    assert.equal(panel.state.presetSelected, null);
    assert.equal(stopped, 2, 'Copy controls must not bubble to a card click');
    panel.handleToggleAdvancedSettings();
    assert.equal(panel.state.advancedOpen, false);
    assert.equal(panel.getSetup().districts.unique.museum, 2);
    panel.handleToggleAdvancedSettings();
    assert.equal(panel.state.advancedOpen, true);
    assert.equal(panel.getDistrictCopies('museum'), 2);
    panel.handleClickDistrict('museum');
    assert.equal(panel.isDistrictSelected('museum'), false);
    assert.equal(panel.getDistrictCopies('museum'), 0);
    assert.equal(Object.hasOwn(panel.getSetup().districts.unique, 'museum'), false);
    panel.handleClickDistrict('museum');
    assert.equal(panel.getSetup().districts.unique.museum, 1);
    panel.handleToggleAdvancedSettings();
    panel.handleClickDistrict('museum');
    panel.handleClickDistrict('museum');
    assert.equal(panel.getDistrictCopies('museum'), 1, 'Ordinary card selection must still toggle one copy');
});

test('copy controls stop at the normalized maximum and refuse pending or unauthorized edits', () => {
    const Panel = loadClass('CreateGamePanel', 'renderStartingSettings');
    const props = {data: {phase: 0, userId: 'host', hostId: 'host', playerSlots: ['host', 'player']}};
    const panel = new Panel(props);
    panel.state.uniqueCounts.museum = 98;
    panel.state.basicCounts.stone_bridge = 98;
    for (const district of ['museum', 'stone_bridge']) {
        panel.handleAddDistrictCopy(district, {stopPropagation() {}});
        panel.handleAddDistrictCopy(district, {stopPropagation() {}});
        assert.equal(panel.getDistrictCopies(district), 99);
    }
    assert.doesNotThrow(() => panel.getSetup());
    for (const change of [{phase: 1}, {hostId: 'other'}, {setupPending: true}, {importPending: true}]) {
        const blockedProps = {data: {...props.data, ...change}};
        const blocked = new Panel(blockedProps);
        blocked.state.importPending = change.importPending;
        const before = JSON.stringify(blocked.state);
        blocked.handleAddDistrictCopy('museum', {stopPropagation() {}});
        assert.equal(JSON.stringify(blocked.state), before);
    }
});

test('restricted districts reject UI copy additions while ordinary selection retains compatibility rules', () => {
    const Panel = loadClass('CreateGamePanel', 'renderStartingSettings');
    for (const players of [2, 4]) {
        const panel = new Panel({data: {
            phase: 0, userId: 'host', hostId: 'host',
            playerSlots: Array.from({length: players}, (_, i) => i ? 'player' + i : 'host')
        }});
        for (const creatorMode of [false, true]) {
            panel.handleCreatorModeChange(creatorMode);
            panel.state.uniqueCounts = {};
            for (const district of ['theater', 'conspirators_house']) {
                panel.handleAddDistrictCopy(district, {stopPropagation() {}});
                assert.equal(panel.getDistrictCopies(district), 0);
                panel.handleClickDistrict(district);
                const expected = creatorMode || players >= 4 ? 1 : 0;
                assert.equal(panel.getDistrictCopies(district), expected);
                panel.handleAddDistrictCopy(district, {stopPropagation() {}});
                assert.equal(panel.getDistrictCopies(district), expected);
                if (expected) {
                    panel.handleClickDistrict(district);
                    assert.equal(panel.getDistrictCopies(district), 0);
                }
            }
        }
    }
});

test('JSON export and import preserve copy edits in the version-two district maps', async () => {
    let exportedBlob, downloads = 0;
    const link = {click() {downloads++;}, remove() {}};
    const Panel = loadClass('CreateGamePanel', 'renderStartingSettings', {
        Blob, URL: {createObjectURL(blob) {exportedBlob = blob; return 'blob:setup';}},
        document: {createElement() {return link;}, body: {appendChild() {}}},
        setTimeout() {}, FileReader: class {readAsText() {}}
    });
    const props = {data: {phase: 0, userId: 'host', hostId: 'host', playerSlots: ['host', 'player']}};
    const panel = new Panel(props);
    panel.state.uniqueCounts = {};
    panel.handleAddDistrictCopy('museum', {stopPropagation() {}});
    panel.handleAddDistrictCopy('museum', {stopPropagation() {}});
    panel.handleAddDistrictCopy('stone_bridge', {stopPropagation() {}});
    panel.handleExportSetup();
    assert.equal(downloads, 1);
    assert.equal(link.download, 'citadels-setup.json');
    const exportedText = await exportedBlob.text();
    const exported = JSON.parse(exportedText);
    assert.equal(exported.format, 'citadels-setup');
    assert.equal(exported.version, 2);
    assert.deepEqual(exported.districts.unique, {museum: 2});
    assert.equal(exported.districts.basic.stone_bridge, 1);
    const restored = new Panel(props);
    restored.presets = {};
    restored.handleImportSetup({target: {files: [{size: exportedText.length}], value: 'citadels-setup.json'}});
    restored.importReader.result = exportedText;
    restored.importReader.onload();
    assert.equal(restored.state.importError, null);
    assert.deepEqual(restored.getSetup(), panel.getSetup());
    restored.handleAddDistrictCopy('museum', {stopPropagation() {}});
    assert.equal(restored.getSetup().districts.unique.museum, 3);
});

test("the host control follows connectivity only during a game with bots", () => {
    const Player = loadClass("Player", "render");
    const data = {userId: "host", hostId: "host", phase: 2, botIds: ["bot"], onlinePlayers: ["host", "viewer"]};
    const available = id => new Player({id, data}).canGiveHost();
    assert.equal(available("host"), false);
    assert.equal(available("bot"), false);
    assert.equal(available("absent"), false);
    assert.equal(available("viewer"), true);
    data.userId = "absent";
    assert.equal(available("viewer"), false);
    data.userId = "host";
    data.phase = 0;
    assert.equal(available("absent"), true);
    data.phase = 1;
    data.botIds = [];
    assert.equal(available("absent"), true);
});

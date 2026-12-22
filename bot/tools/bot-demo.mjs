// Local demonstration only. Reuse the sandbox's real page and room protocol.
import {mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createRequire} from "node:module";
import init from "../../module.js";
import api from "../../public/setup.js";
import {botPreset} from "./bot-preset.mjs";
import {adaptive, adaptiveFactories} from "../strategies.mjs";
import {demoRoom} from "./bot-demo-room.mjs";

const require = createRequire(import.meta.url);
const WsServer = require("../../../meme-police-sandbox/engine");
const registerRoutes = require("../../../meme-police-sandbox/site/routes");
const port = !process.argv[2] || process.argv[2].startsWith("--") ? 8097 : Number(process.argv[2]);
const path = "/bg/citadels";
const delay = 1000;
const practice = process.argv.includes("--play");
const botCount = !practice && process.argv.includes("--eight-bots") ? 8 :
    practice && !process.argv.includes("--five-bots") ? 4 : 5;
const roomId = practice ? "bots-play" : "bots-v1";
const paused = process.argv.includes("--paused");
const preset = botPreset(process.argv);
const errors = api.getStartErrors(preset, botCount + Number(practice));
if (errors.length) throw new Error(errors.join(" "));
// Keep decisions off the spectator connection, but available locally on pause.
const traceFile = process.argv.includes("--trace") &&
    join(mkdtempSync(join(tmpdir(), "citadels-demo-")), "decisions.jsonl");
if (traceFile) console.log("Local decision trace:", traceFile);
const server = new WsServer({port, maxPayload: 10000, maxUsersPerRoom: 25,
    sessionTTL: 15000, pingInterval: 20000, pingTimeout: 5000, reconnect: true,
    updatesVersion: 0, datingEnabled: false, dumpFile: null});
registerRoutes(server.app, [{name: "citadels", path}]);
const lateTempo = process.argv.includes("--late-tempo");
const botFactory = lateTempo ? adaptiveFactories[2] : undefined;
const status = {phase: "waiting", delay, steps: 0, botCount, characters: preset.characters,
    strategy: lateTempo ? adaptive[2].id : "balanced"};
server.app.get("/demo-status", (req, res) => res.json(status));

const users = server.users;
init({...server, users: {
    RoomState: users.RoomState,
    handleAppPage: users.handleAppPage.bind(users),
    createRoomManager(route, GameState) {
        users.createRoomManager(route, demoRoom(GameState, {practice, botCount, botFactory, paused, roomId, preset, traceFile, status}));
    }
}}, path);
server.server.listen(port, "127.0.0.1", () =>
    console.log("http://127.0.0.1:" + port + path + "?name=" + (practice ? "Игрок" : "Viewer") + "#" + roomId));

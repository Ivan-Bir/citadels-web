import support from "./game.cjs";
import api from "../public/setup.js";
import rules from "../public/rules.js";
import {createPlanner} from "../bot/planner.mjs";
import "../bot/table.mjs";

export const wire = value => JSON.parse(JSON.stringify(value));

// Synchronous transport for virtual clocks, with the WebSocket JSON boundary
export function hostedRoom(count = 0) {
    let plan;
    const messages = [];
    const result = support.createRoom(count, (target, event, payload) => {
        const data = wire(payload);
        messages.push({target, event, data});
        if (event !== "bot-task" && event !== "bot-history") return;
        plan ??= createPlanner(api, rules);
        const task = event === "bot-task" ? data : messages.find(m => m.event === "bot-task" && m.data.id === data.id).data;
        const move = plan(structuredClone(task), data.frames);
        if (move.recover) result.game.userEvent(target, "bot-recover", [task.id]);
        else result.game.userEvent(target, "bot-answer", wire([move.id, move.event, move.args]));
    });
    return {...result, messages};
}

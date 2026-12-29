import "./setup.js";
import "./utils.js";
import "./rules.js";
import {createPlanner} from "./bot/planner.mjs";

const plan = createPlanner(self.CitadelsSetup, self.CitadelsRules);
self.onmessage = ({data: {task, frames}}) => {
    // Never include the input, rankings or a stack trace in a reply
    try {
        self.postMessage(plan(task, frames));
    } catch {
        self.postMessage({id: task.id, failed: true});
    }
};

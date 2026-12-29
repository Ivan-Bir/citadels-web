import {expertFactory, expertModels} from "./strategies.mjs";
import {initialCounts} from "./draw.mjs";

function restore(view) {
    return {...view, startingCounts: initialCounts(view.setup), mirrorCopies: new Set(view.mirrorCopies)};
}

// The server echoes the key of the last accepted draft step. A speculative
// choice cannot leak into the next decision if its job was cancelled
export function createPlanner(api, rules, models = expertModels(rules)) {
    const expert = expertFactory(api, models);
    const cache = new Map();
    return function plan({id, view, key, turn, previous}, frames) {
        const {slot, room} = view;
        const saved = cache.get(slot);
        const memory = {draft: previous};
        if (key) {
            if (saved?.key === key) memory.draft = saved.draft;
            else {
                if (!frames) return {id, recover: true};
                for (const step of frames) expert.decide(restore(step.view), memory, step.choice);
                cache.set(slot, {key, draft: memory.draft});
            }
        }
        Object.assign(memory, turn);
        const move = expert.decide(restore(view), memory);
        if (room.phase === 1 || room.phase === 1.5)
            cache.set(slot, {key: id + "/" + move.args[0], draft: memory.draft});
        return {id, event: move.event, args: move.args};
    };
}

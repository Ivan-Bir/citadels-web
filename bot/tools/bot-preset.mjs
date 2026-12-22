import {readFileSync} from "node:fs";
import api from "../../public/setup.js";

const base = new URL("../setup-v1.json", import.meta.url);
export const secondLine = Object.freeze(Array.from({length: 9}, (_, i) => (i + 1) + "_2"));

// Test fixtures only. The policy always receives the real setup through the client.
export function botPreset(args = []) {
    const index = args.indexOf("--setup");
    if (index !== -1) {
        const path = args[index + 1];
        if (!path || path.startsWith("--")) throw new Error("Укажи путь к JSON после --setup");
        // A complete exported setup takes precedence over preset modifiers.
        return api.parseSetup(readFileSync(path, "utf8"));
    }
    const config = api.parseSetup(readFileSync(base, "utf8"));
    if (args.includes("--second-line")) config.characters = [...secondLine];
    if (args.includes("--no-repeat-discard")) config.rules.preventRepeatedRandomDiscard = true;
    if (args.includes("--triple-arsenal-chest"))
        Object.assign(config.districts.unique, {arsenal: 3, old_chest: 3});
    return config;
}

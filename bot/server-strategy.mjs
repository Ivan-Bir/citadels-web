// Node adapter for offline matches and parity tests only
import rules from "../public/rules.js";
import {expertFactory, expertModels} from "./strategies.mjs";

export const serverFactory = api => expertFactory(api, expertModels(rules));

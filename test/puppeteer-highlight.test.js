"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../public/role-animations.js"), "utf8");

for (const reduced of [false, true]) {
    test("both Puppeteer targets remain visible without portraits, reduced motion: " + reduced, () => {
        const targets = [{slot: 1}, {slot: 2}], calls = [];
        const selectors = {".player-slot-1": targets[0], ".player-slot-2": targets[1]};
        const context = {window: {matchMedia: () => ({matches: reduced})},
            document: {querySelector: selector => selectors[selector] || null}};
        vm.runInNewContext(source, context);
        context.window.prepareCitadelsRoleEffects({animate: (...args) => calls.push(args)},
            [{type: "puppeteer-swap", slot: 0, firstSlot: 1, secondSlot: 2}], -1)();
        assert.deepEqual(calls.map(call => call[0]), targets);
        for (const [, frames, options] of calls) {
            assert.ok(options.duration > 0);
            assert.ok(frames.every(frame => frame.outlineColor));
            if (reduced) {
                assert.ok(options.duration <= 200);
                assert.ok(frames.every(frame => !frame.transform && !frame.boxShadow));
            } else {
                assert.ok(frames.some(frame => frame.boxShadow !== frames[0].boxShadow));
            }
        }
    });
}

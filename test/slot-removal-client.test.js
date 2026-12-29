"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const source = fs.readFileSync(require.resolve("../public/slot-removal.js"), "utf8");

// Feed the real animation the two sets of flex bounds either side of a React commit
function table(columns, {reduced = false} = {}) {
    const frames = new Map(), overlays = new Set(), listeners = new Map();
    let id = 0;
    function element() {
        return {
            style: {setProperty() {}}, children: [], classList: {remove() {}, replace() {}},
            append(child) { this.children.push(child); }, remove() { overlays.delete(this); },
            querySelectorAll() { return []; }, querySelector() { return element(); },
            cloneNode: element, setAttribute() {}, toDataURL() { return "data:image/png;base64,"; },
            getContext() {
                const pixels = (width, height) => ({width, height, data: new Uint8ClampedArray(width * height * 4)});
                return {canvas: this, createImageData: pixels, putImageData() {}, fillRect() {},
                    getImageData(x, y, width, height) { return pixels(width, height); }};
            }
        };
    }
    const events = {
        addEventListener(name, callback) { listeners.set(name, callback); },
        removeEventListener(name) { listeners.delete(name); }
    };
    const window = {...events, scrollX: 0, scrollY: 0, CSS: {supports: () => true}, matchMedia: () => ({matches: reduced})};
    const document = {
        ...events, documentElement: {scrollWidth: 2000, scrollHeight: 1200}, body: {append: node => overlays.add(node)},
        createElement: element, querySelector: () => section
    };
    vm.runInNewContext(source, {
        window, document, console, getComputedStyle: () => ({getPropertyValue() {}, marginTop: "5px", marginBottom: "5px"}),
        requestAnimationFrame(callback) { frames.set(++id, callback); return id; },
        cancelAnimationFrame(key) { frames.delete(key); }
    });
    const motion = new window.CitadelsSlotRemoval();
    const section = {
        children: [], style: {}, isConnected: true,
        get lastElementChild() { return this.children.at(-1); },
        getBoundingClientRect() { return {height: 292 * Math.ceil(this.children.length / columns)}; },
        querySelector(selector) { return this.children.find(node => selector === ".player-slot-" + node.slot); }
    };
    const nodes = [0, 1, 2, 3, 5, 6, 7].map(slot => ({
        ...element(), slot, isConnected: true, offsetWidth: 438, offsetHeight: 282,
        getBoundingClientRect() {
            const i = section.children.indexOf(this), row = Math.floor(i / columns);
            const count = Math.min(columns, section.children.length - row * columns);
            const top = row * 292 + 5;
            return {left: 448 * (i % columns + (columns - count) / 2), top, bottom: top + 282, width: 438, height: 282};
        }
    }));
    section.children = nodes.slice();
    const roles = Object.fromEntries(nodes.map(node => [node.slot, [0]]));
    const previous = {phase: 2, inited: true, playerSlots: ["a", null, "b", "c", null, "d", "e", "f"], playerCharacter: roles};
    const next = {...previous, playerCharacter: {...roles}};
    delete next.playerCharacter[1];
    function commit() {
        const play = motion.prepare(previous, next);
        nodes[1].isConnected = false;
        section.children.splice(1, 1);
        play?.();
    }
    function tick(ms) {
        const callbacks = [...frames.values()];
        frames.clear();
        callbacks.forEach(callback => callback(ms));
    }
    function clean() {
        assert.equal(overlays.size + frames.size + listeners.size, 0);
        assert.ok(!section.style.minHeight);
        assert.ok(nodes.every(n => !n.style.transform && !n.style.filter && !n.style.zIndex));
    }
    return {previous, next, motion, commit, nodes, tick, clean, overlays, section, listeners};
}

test("only retiring an already vacant game seat starts a removal", () => {
    const {motion, previous, next, clean} = table(3);
    const occupied = {...previous, playerSlots: previous.playerSlots.map((p, i) => i === 1 ? "old" : p)};
    for (const [before, after] of [[occupied, previous], [occupied, next], [previous, previous], [next, next],
        [{...previous, inited: false}, next], [previous, {...next, phase: 0}]]) {
        assert.equal(motion.prepare(before, after), undefined);
        clean();
    }
    const reduced = table(3, {reduced: true});
    reduced.commit();
    reduced.clean();
});

for (const columns of [3, 4]) {
    test(`seven seats in ${columns} columns stay put until the last grains disappear`, () => {
        const {motion, next, nodes, commit, overlays, tick, clean, section} = table(columns);
        next.phase = 1;
        commit();
        const moving = nodes[columns];
        const initial = moving.style.transform;
        assert.match(initial, columns === 3 ? /-896px, 292px/ : /-1120px, 292px/);
        assert.equal(nodes[0].style.transform, undefined);
        assert.equal([...overlays][0].inert, true);
        tick(0);
        motion.prepare(next, next);
        tick(1739);
        assert.equal(overlays.size, 1);
        assert.equal(moving.style.transform, initial);
        tick(1740);
        assert.equal(overlays.size, 0);
        assert.equal(moving.style.transform, initial);
        tick(2170);
        assert.match(moving.style.transform, /scale\(0\.5\)/);
        if (columns === 3) assert.equal(section.style.minHeight, "876px");
        tick(2600);
        clean();
    });
}

test("resizing, hiding the tab and ending the game release the overlay and pending animation frame", () => {
    for (const event of ["resize", "visibilitychange", "end"]) {
        const {motion, commit, next, clean, listeners} = table(3);
        commit();
        if (event === "end") motion.prepare(next, {phase: 0});
        else listeners.get(event)();
        clean();
    }
});

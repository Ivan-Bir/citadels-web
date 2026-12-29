// A seat can remain vacant for many turns. Only the loss of its public role
// entry retires it, including when the removal also starts a new round
(() => {
    "use strict";

    const erosion = 980, lifetime = 760, dissolve = erosion + lifetime;
    // Leave room for the slot's shadow inside the mask and for the wind outside it
    const border = 10;
    const padding = {left: 115, top: 102, right: 183, bottom: 64};
    const clamp = x => Math.max(0, Math.min(1, x));
    const smooth = t => t * t * (3 - 2 * t);
    const mix = (a, b, t) => a + (b - a) * t;
    function ease(value) {
        const t = clamp(value);
        return t * t * t * (10 + t * (6 * t - 15));
    }

    function makeCanvas(width, height) {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        return canvas.getContext("2d");
    }

    // The DOM copy keeps the real typography, badges and card fan. Sample only
    // the visible local artwork for the colours of the detached grains
    function palette(node, rect) {
        const layers = [];
        for (const part of node.querySelectorAll(".citadels-profile-name, .cit-seat-bot, .card-item")) {
            const bounds = part.getBoundingClientRect();
            const box = [bounds.left - rect.left, bounds.top - rect.top, bounds.width, bounds.height];
            const src = part.style.backgroundImage.match(/^url\(["']?([^"')]+)/)?.[1];
            let image;
            if (src && new URL(src, document.baseURI).origin === location.origin) {
                image = new Image();
                image.src = src;
            }
            layers.push({box, image, color: getComputedStyle(part).backgroundColor});
        }
        return (width, height) => {
            const ctx = makeCanvas(width, height);
            ctx.fillStyle = "#efece4";
            ctx.fillRect(0, 0, width, height);
            for (const {box, image, color} of layers) {
                if (image?.naturalWidth) ctx.drawImage(image, ...box);
                else {
                    ctx.fillStyle = color;
                    ctx.fillRect(...box);
                }
            }
            return ctx.getImageData(0, 0, width, height).data;
        };
    }

    // A single time map drives both the ragged edge and the release of particles
    function erosionMap(width, height) {
        const field = Float32Array.from({length: 65536}, () => Math.random() * 2 - 1);
        function noise(x, y) {
            const ix = Math.floor(x), iy = Math.floor(y);
            const a = smooth(x - ix), b = smooth(y - iy);
            const p = ix & 255, q = (ix + 1) & 255, u = (iy & 255) << 8, v = ((iy + 1) & 255) << 8;
            return mix(mix(field[u + p], field[u + q], a), mix(field[v + p], field[v + q], a), b);
        }
        const times = new Uint16Array(width * height);
        for (let j = 0, i = 0; j < height; j++) {
            for (let k = 0; k < width; k++, i++) {
                const x = k - border, y = height - border - j;
                const t = clamp((x + .92 * y) / (width - 2 * border + .92 * (height - 2 * border)));
                const f = noise(x * .016 + 5, y * .016 + 12), g = noise(x * .027 + 41, y * .027 + 5);
                const u = x + 13 * g, v = y + 13 * f;
                const torn = f * .061 + g * .043 + noise(u * .061, v * .061) * .042 +
                    noise(u * .143 + 87, v * .143) * .022 + noise(x * .34, y * .34) * .013 + (Math.random() - .5) * .021;
                const taper = Math.min(1, .16 + Math.min(t, 1 - t) * 8);
                times[i] = 1 + (erosion - 1) * clamp(t + torn * taper);
            }
        }
        return {times, noise};
    }

    function scatter(width, height, colors, times, noise) {
        const grains = [], random = Math.random;
        for (let j = 0; j < height; j += 1.775) {
            for (let k = 0; k < width; k += 1.775) {
                const x = k + random() * 1.775, y = j + random() * 1.775;
                if (x >= width || y >= height) continue;
                const i = Math.floor(y) * width + Math.floor(x), p = 4 * i;
                const start = times[(Math.floor(y) + border) * (width + 2 * border) + Math.floor(x) + border];
                const z = random(), heavy = z > .925, strand = z < .54, fine = random() < .3;
                const size = fine ? .45 + random() * .52 : heavy ? 2.18 + random() * 1.94 : .83 + random() * 1.18;
                const n1 = noise(x * .0124, y * .0124), n2 = noise(x * .024 + 30, y * .024 + 80);
                const n3 = noise(x * .046 + 6, y * .046 + 53), loft = random();
                const length = (strand ? 175 + (loft - .5) * 27 + 63 * n1 + 65 * n2 :
                    45 + loft * 196 + 47 * n1 + 27 * n2) * (heavy ? .78 : 1);
                const angle = .69 + .53 * n1 + .31 * n2 + .23 * n3 + (random() - .5) * (strand ? .14 : .63);
                const shade = random(), ash = shade < .29 ? 17 + random() * 31 : shade < .44 ? 204 + random() * 45 : 0;
                const tint = ash ? .75 : .1, lum = ash || (.32 * colors[p] + .5 * colors[p + 1] + .18 * colors[p + 2]);
                grains.push({
                    x: x + padding.left, y: y + padding.top, start, size, life: lifetime * (.54 + random() * .36 + loft * .1),
                    r: mix(colors[p], lum * 1.02, tint), g: mix(colors[p + 1], lum, tint), b: mix(colors[p + 2], lum * .94, tint),
                    dx: length * Math.cos(angle), dy: length * Math.sin(angle),
                    drift: n2 * 36 + n1 * 32 + 14 * n3 + (random() - .5) * 9,
                    twist: 15 + random() * 13 + 13 * n3, band: .028 * (x + y) + n1 * 2 + n2 * .51 + random() * .28,
                    opacity: (fine ? .9 : 1) * (.85 + random() * .15), fade: .36 + .27 * random(),
                    spin: random() * 16, roll: (random() - .5) * 25, family: Math.floor(random() * 4),
                    drag: strand ? .65 + random() * .1 : .33 + random() * .6
                });
            }
        }
        return grains.sort((a, b) => a.start - b.start);
    }

    // Precompute small rotating silhouettes instead of issuing a canvas draw per grain
    function silhouettes(stride) {
        const shapes = [];
        for (let family = 0; family < 4; family++) {
            for (let n = 0; n < 12; n++) {
                const radius = .42 + n * .365, limit = Math.ceil(radius * 1.38);
                for (let i = 0; i < 16; i++) {
                    const angle = i * Math.PI / 16, c = Math.cos(angle), s = Math.sin(angle), mask = [];
                    for (let y = -limit; y <= limit; y++) {
                        for (let x = -limit; x <= limit; x++) {
                            const u = x * c + y * s, v = (y * c - x * s) * (1.08 + family * .25);
                            const d = family === 0 ? Math.hypot(u, v) : family === 1 ?
                                Math.max(Math.abs(u) * .89, Math.abs(v), Math.abs(v + u) * .67) :
                                family === 2 ? Math.abs(u) * .75 + Math.abs(v) * .89 : Math.max(Math.abs(u) * .8, Math.abs(v) + u * .37);
                            if (d < radius + .46) mask.push((y * stride + x) * 4, clamp(radius + .46 - d));
                        }
                    }
                    shapes.push(new Float32Array(mask));
                }
            }
        }
        return shapes;
    }

    function particleLayer(root, width, height, grains) {
        const w = width * 2, h = height * 2, stride = Math.ceil(w / 8);
        const ctx = makeCanvas(w, h), mist = makeCanvas(stride, Math.ceil(h / 8));
        const frame = ctx.createImageData(w, h), rgba = frame.data;
        const fog = mist.createImageData(stride, mist.canvas.height), density = new Float32Array(fog.data.length / 4);
        const shapes = silhouettes(w);
        mist.canvas.style.filter = "blur(3.5px)";
        for (const canvas of [mist.canvas, ctx.canvas]) {
            canvas.style.width = width + "px";
            canvas.style.height = height + "px";
            root.append(canvas);
        }
        return elapsed => {
            rgba.fill(0);
            density.fill(0);
            for (const p of grains) {
                const u = (elapsed - p.start) / p.life;
                if (u < 0) break;
                if (u >= 1) continue;
                const spread = u * (2 - u), wind = 2.18 * mix(u * u, u, p.drag);
                const cross = (p.drift + Math.sin(p.band + u * 4.5) * p.twist * 1.6) * spread * 1.12;
                const curl = p.twist * spread * 1.23, angle = p.band * 1.67 + u * 7;
                const x = Math.floor(2 * p.x + p.dx * wind + cross + curl * Math.cos(angle));
                const y = Math.floor(2 * p.y - p.dy * wind + cross + curl * Math.sin(angle) + u * u * 24);
                if (x < 8 || x >= w - 8 || y < 8 || y >= h - 8) continue;
                const fade = smooth(clamp((u - p.fade) / (1 - p.fade)));
                const spin = p.spin + u * p.roll, flicker = Math.sin(spin);
                const alpha = p.opacity * (1 - fade) * (.91 + .09 * flicker) * clamp(Math.min(y - 8, w - x - 8) * .012);
                if (alpha < .015) continue;
                const size = Math.min(11, Math.floor(p.size * (1 - .44 * u) * (.96 + .14 * flicker) * 2.96));
                const shape = shapes[(p.family * 12 + size) * 16 + (spin & 15)];
                const grey = (p.r * .32 + p.g * .5 + p.b * .18) * .65, ash = .08 + .85 * spread;
                const r = mix(p.r, grey + 6, ash), g = mix(p.g, grey + 2, ash), b = mix(p.b, grey, ash);
                density[(y >> 3) * stride + (x >> 3)] += alpha * spread;
                const offset = 4 * (y * w + x);
                for (let k = 0; k < shape.length; k += 2) {
                    const j = offset + shape[k], a = shape[k + 1] * alpha;
                    const total = a + rgba[j + 3] * (1 - a) / 255, amount = a / total;
                    rgba[j] = mix(rgba[j], r, amount);
                    rgba[j + 1] = mix(rgba[j + 1], g, amount);
                    rgba[j + 2] = mix(rgba[j + 2], b, amount);
                    rgba[j + 3] = 255 * total;
                }
            }
            for (let i = 0; i < density.length; i++) {
                const j = 4 * i;
                fog.data[j] = 53;
                fog.data[j + 1] = 45;
                fog.data[j + 2] = 38;
                fog.data[j + 3] = 118 * (1 - 1 / (1 + density[i] * .25));
            }
            mist.putImageData(fog, 0, 0);
            ctx.putImageData(frame, 0, 0);
        };
    }

    function capture(node, rect) {
        const copy = node.cloneNode(true);
        copy.classList.remove(...Array.from(copy.classList).filter(name => name.startsWith("player-slot-")));
        copy.classList.replace("player-slot", "cit-slot-remnant");
        copy.style.margin = border + "px";
        for (const child of copy.querySelectorAll("[id]")) child.removeAttribute("id");
        for (const child of copy.querySelectorAll("[data-city-card]")) child.removeAttribute("data-city-card");
        const portrait = node.querySelector(".profile-bg");
        copy.querySelector(".profile-bg").style.setProperty("--var-image", getComputedStyle(portrait).getPropertyValue("--var-image"));
        const sample = palette(node, rect);
        const width = node.offsetWidth, height = node.offsetHeight;
        const root = document.createElement("div"), surface = document.createElement("div");
        root.className = "cit-slot-dust";
        root.setAttribute("aria-hidden", "true");
        root.inert = true;
        const left = rect.left + window.scrollX - padding.left, top = rect.top + window.scrollY - padding.top;
        const layerWidth = width + padding.left + padding.right, layerHeight = height + padding.top + padding.bottom;
        Object.assign(root.style, {
            left: left + "px", top: top + "px",
            width: Math.min(layerWidth, document.documentElement.scrollWidth - left) + "px",
            height: Math.min(layerHeight, document.documentElement.scrollHeight - top) + "px"
        });
        Object.assign(surface.style, {
            left: padding.left - border + "px", top: padding.top - border + "px",
            width: width + 2 * border + "px", height: height + 2 * border + "px"
        });
        surface.append(copy);
        root.append(surface);
        return {
            root,
            start() {
                const mask = makeCanvas(width + 2 * border, height + 2 * border);
                const image = mask.createImageData(mask.canvas.width, mask.canvas.height);
                const {times, noise} = erosionMap(image.width, image.height);
                const particles = particleLayer(root, layerWidth, layerHeight,
                    scatter(width, height, sample(width, height), times, noise));
                return elapsed => {
                    if (elapsed < erosion) {
                        for (let i = 0; i < times.length; i++) image.data[i * 4 + 3] = times[i] > elapsed ? 255 : 0;
                        mask.putImageData(image, 0, 0);
                        surface.style.maskImage = 'url("' + mask.canvas.toDataURL() + '")';
                    } else surface.remove();
                    particles(elapsed);
                };
            }
        };
    }

    // Measure real flex positions, including centred partial rows and sparse slot IDs
    function movement(node, from, to, alone, vacancy) {
        const dx = from.left - to.left, dy = from.top - to.top;
        if (!dx && !dy) return null;
        const wrap = dy > 0 && dx < 0 && !alone;
        const rise = dy > 0 && dx < 0 && alone;
        const duration = wrap ? 860 : rise ? 740 : 560;
        const delay = rise && (vacancy.left !== to.left || vacancy.top !== to.top) ? 120 : 0;
        return {
            node, end: duration + delay,
            draw(time) {
                const u = clamp((time - delay) / duration);
                let tx = ease(u), ty = tx, lift = 0;
                if (wrap) {
                    // Carry the first city of a full row over the seam to the previous row
                    tx = smooth(clamp((u - .09) / .82));
                    ty = smooth(u) + .17 * Math.sin(2 * Math.PI * u) * Math.sin(Math.PI * u);
                    lift = Math.pow(Math.sin(Math.PI * u), 1.45);
                } else if (rise) {
                    tx = ease(u / .545);
                    ty = ease((u - .445) / .555);
                }
                node.style.transform = `translate3d(${dx * (1 - tx)}px, ${dy * (1 - ty)}px, 0) scale(${1 - .5 * lift})`;
                if (wrap) {
                    node.style.zIndex = "1";
                    node.style.filter = lift ? `drop-shadow(0 ${12 * lift}px ${18 * lift}px rgba(31,22,11,${.5 * lift}))` : "";
                }
                return ty;
            }
        };
    }

    window.CitadelsSlotRemoval = class {
        prepare(previous, next) {
            if (!next.phase) this.clear();
            if (!previous.inited || !previous.phase || !next.phase || !previous.playerCharacter || !next.playerCharacter) return;
            const removed = Object.keys(previous.playerCharacter).find(slot =>
                previous.playerSlots[slot] === null && Array.isArray(previous.playerCharacter[slot]) &&
                !Object.hasOwn(next.playerCharacter, slot));
            if (removed === undefined) return;
            const table = document.querySelector(".players-section");
            const source = table?.querySelector(".player-slot-" + removed);
            if (!source || document.hidden || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
                !window.CSS?.supports("mask-image", "linear-gradient(black, transparent)") || table.querySelector(".zoomed")) return this.clear();
            const before = new Map(Array.from(table.children, node => [node, node.getBoundingClientRect()]));
            const last = table.lastElementChild;
            const rect = before.get(source);
            const height = table.getBoundingClientRect().height;
            this.clear();
            if (!rect?.width || !rect.height) return;
            const dust = capture(source, rect);
            const margins = getComputedStyle(source);
            const gap = parseFloat(margins.marginTop) + parseFloat(margins.marginBottom);
            // Keep the scroll extent intact until the last row has actually moved
            table.style.minHeight = height + "px";
            const moves = [];
            const cancel = () => this.clear();
            this.cleanup = () => {
                cancelAnimationFrame(this.frame);
                window.removeEventListener("resize", cancel);
                document.removeEventListener("visibilitychange", cancel);
                dust.root.remove();
                table.style.minHeight = "";
                for (const {node} of moves) {
                    node.style.transform = "";
                    node.style.zIndex = "";
                    node.style.filter = "";
                }
            };
            const cleanup = this.cleanup;
            return () => {
                if (this.cleanup !== cleanup) return;
                if (!table.isConnected || source.isConnected || !table.children.length) return this.clear();
                const after = Array.from(table.children, node => [node, node.getBoundingClientRect()]);
                for (const [node, to] of after) {
                    const from = before.get(node);
                    if (!from) continue;
                    const alone = !Array.from(before).some(([other, box]) => other !== node && box.top === from.top);
                    const move = movement(node, from, to, alone, rect);
                    if (move) moves.push(move);
                }
                const target = after.at(-1)[1].bottom - after[0][1].top + gap;
                const duration = Math.max(400, ...moves.map(move => move.end));
                for (const move of moves) move.draw(0);
                document.body.append(dust.root);
                window.addEventListener("resize", cancel);
                document.addEventListener("visibilitychange", cancel);
                let start, draw;
                const tick = now => {
                    if (start === undefined) start = now;
                    const elapsed = now - start;
                    if (elapsed < dissolve) {
                        try {
                            draw ??= dust.start();
                            draw(elapsed);
                        } catch (error) {
                            this.clear();
                            console.warn("Cannot render slot removal", error);
                            return;
                        }
                    } else {
                        dust.root.remove();
                        const t = elapsed - dissolve;
                        if (t >= duration) return this.clear();
                        // Keep the bottom of the board under the last city as it rounds the corner
                        let shrink = ease(t / duration);
                        for (const move of moves) {
                            const vertical = move.draw(t);
                            if (move.node === last) shrink = vertical;
                        }
                        table.style.minHeight = mix(height, target, shrink) + "px";
                    }
                    this.frame = requestAnimationFrame(tick);
                };
                this.frame = requestAnimationFrame(tick);
            };
        }

        clear() {
            this.cleanup?.();
            this.cleanup = null;
        }
    };
})();

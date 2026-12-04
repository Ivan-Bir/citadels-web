// The game commits a city action immediately. Capture the departing face before
// React moves the cards, then animate from that position over the updated table.
(() => {
    // Playable length of all8.mp3 after MP3 encoder delay and padding.
    const fallbackHitMs = 40.4;
    const warlordImpact = {windup: 240, duration: 500, travel: .8};
    const arsenalImpact = {windup: 320, duration: 440, travel: 1};
    const rim = [[0, 0], [57, 0], [100, 0], [100, 39], [100, 100], [43, 100], [0, 100], [0, 54]];

    function cityCard(position, instanceId) {
        if (!position || !Number.isInteger(position.slot) || !Number.isInteger(position.index)) return null;
        const row = document.querySelector(`.player-slot-${position.slot} .districts .cards-list`);
        const node = row?.children[position.index];
        // Old snapshots can give a building its first ID during this action.
        return node && (!node.dataset.cityCard || node.dataset.cityCard === instanceId) ? node : null;
    }

    function captureFace(card) {
        if (!card) return null;
        const surface = card.classList.contains("zoomed") ? card.querySelector(".card-item-zoomed") : card;
        if (!surface) return null;
        const rect = surface.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const face = document.createElement("div");
        face.className = "city-motion-face";
        face.style.backgroundImage = surface.style.backgroundImage;
        const custom = surface.querySelector(":scope > .district-face");
        if (custom) face.append(custom.cloneNode(true));
        return {face, rect};
    }

    function mountGhost(source, chest) {
        if (!source) return null;
        const {rect, face} = source;
        const ghost = document.createElement("div");
        ghost.className = "city-motion-ghost";
        ghost.setAttribute("aria-hidden", "true");
        Object.assign(ghost.style, {left: rect.left + window.scrollX + "px", top: rect.top + window.scrollY + "px",
            width: rect.width + "px", height: rect.height + "px"});
        if (chest) {
            const gold = document.createElement("span");
            gold.className = "income-source-glow resource-gold";
            face.append(gold);
        }
        ghost.append(face);
        document.body.append(ghost);
        return ghost;
    }

    function handTarget(owner, viewer) {
        if (owner === viewer) {
            const hand = document.querySelector(".hand-section");
            const bounds = hand?.getBoundingClientRect();
            if (bounds?.height && bounds.width) {
                const cards = hand.querySelectorAll(".hand-card");
                const visible = [...cards].map(card => card.getBoundingClientRect())
                    .filter(card => {
                        const x = card.left + card.width / 2, y = card.top + card.height / 2;
                        return card.width && card.height && x >= Math.max(bounds.left, 0) && x <= Math.min(bounds.right, innerWidth)
                            && y >= Math.max(bounds.top, 0) && y <= Math.min(bounds.bottom, innerHeight);
                    });
                if (visible.length) return visible.at(-1);
                const x = bounds.left + bounds.width / 2, y = bounds.top + bounds.height / 2;
                if (!cards.length && x >= 0 && x <= innerWidth && y >= 0 && y <= innerHeight) return bounds;
            }
        }
        return document.querySelector(`.player-slot-${owner} .rs-block.hand`)?.getBoundingClientRect();
    }

    window.CitadelsCityAnimations = class {
        constructor(onIdle) {
            this.active = new Map();
            this.onIdle = onIdle;
        }

        clear() {
            for (const [animation, overlay] of this.active) {
                animation.cancel();
                overlay?.remove();
            }
            this.active.clear();
        }

        animate(node, frames, options, overlay, onFinish) {
            const animation = node.animate(frames, options);
            this.active.set(animation, overlay);
            animation.oncancel = () => {
                overlay?.remove();
                if (this.active.delete(animation) && !this.active.size) this.onIdle?.();
            };
            animation.onfinish = () => {
                if (!this.active.delete(animation)) return;
                if (onFinish) onFinish();
                else overlay?.remove();
                if (!this.active.size) this.onIdle?.();
            };
            return animation;
        }

        handBounds(slot, viewer) {
            return handTarget(slot, viewer);
        }

        prepare(action, viewer, soundDuration, onImpact, removedChests = []) {
            const hitMs = Number.isFinite(soundDuration) && soundDuration > 0 ? soundDuration * 1000 : fallbackHitMs;
            // The Marshal's strike is at the onset; the red arrival fades through the 655 ms tail.
            const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            const seizeExit = reduced ? 115 : 210;
            if (action?.type === "bishop") return () => this.protectCity(action.slot, reduced);
            const moves = (action?.moves || []).map(move => ({...move, type: move.effect || action.type}));
            for (const chest of removedChests) {
                const move = moves.find(move => move.instanceId === chest.sourceId);
                if (move) move.chest = true;
                else moves.push({type: "chest", chest: true, instanceId: chest.sourceId, from: {slot: chest.slot, index: chest.removedIndex}});
            }
            const sources = moves.map(move => move.type === "exchange" ? null : captureFace(cityCard(move.from, move.instanceId)));
            const burial = action?.type === "construction" ? moves.findIndex(move => move.from && move.type === "necropolis") : -1;
            if (action?.type === "confiscate" || action?.type === "restore") {
                const arrival = action.type === "restore" ? moves[1] : moves[0];
                return () => this.replaceBuilding(action.type, sources[0], cityCard(arrival.to, arrival.instanceId), moves[0].to.slot, viewer, reduced);
            }
            if (action?.type === "arsenal") return () => this.ignite(
                mountGhost(sources[0], moves[0].chest), mountGhost(sources[1]), arsenalImpact, reduced, onImpact);
            return () => moves.forEach((move, index) => {
                if (index === burial) return; // The sacrificed face and its replacement share one scene.
                const arrival = cityCard(move.to, move.instanceId);
                if (action?.type === "construction" && move.to) {
                    if (burial >= 0 && move.type === "necropolis")
                        this.raiseNecropolis(sources[burial], moves[burial], arrival, reduced);
                    else if (arrival) this.revealBuilding(arrival, move.type, reduced);
                    return;
                }
                if (arrival) {
                    const delay = move.type === "seize" && sources[index] ? seizeExit : 0;
                    if (delay) this.animate(arrival, [{opacity: 0}, {opacity: 0}], {duration: delay});
                    this.cool(arrival, delay, reduced, move.type === "seize" ? 655 - delay : move.type === "exchange" ? 400 : 1100);
                }
                const source = sources[index];
                const ghost = mountGhost(source, move.chest);
                if (move.type === "destroy") {
                    this.ignite(ghost, null, warlordImpact, reduced, onImpact);
                    return;
                }
                if (!source) return;
                const {rect, face} = source;
                if (move.type === "chest") {
                    this.animate(ghost, [{opacity: 1}, {offset: .68, opacity: 1}, {opacity: 0}], {duration: 760}, ghost);
                    return;
                }
                if (move.type === "framework") {
                    this.foldFramework(ghost, face, reduced);
                    return;
                }
                if (move.type === "return" && !reduced) {
                    const target = handTarget(move.to.slot, viewer);
                    if (target?.width) {
                        this.flyToHand(ghost, rect, target);
                        return;
                    }
                }
                const exit = reduced ? {opacity: 0} : {opacity: 0, transform: "translateY(-9%) rotate(-4deg) scale(.83)"};
                this.animate(ghost, [{opacity: 1, transform: "none"}, exit],
                    {duration: move.type === "seize" ? seizeExit : hitMs, easing: move.type === "seize" ? "ease-out" : "ease-in"}, ghost);
            });
        }

        protectCity(slot, reduced, kind = "bishop") {
            const city = document.querySelector(`.player-slot-${slot} .districts`);
            if (!city) return;
            // Both protections can start in the same city when the second Bandit token marks the Bishop.
            const wards = city.querySelectorAll(".city-protection");
            const current = wards[wards.length - 1]?.getAnimations()[0];
            const delay = current ? Math.max(0, current.effect.getComputedTiming().endTime - (current.currentTime || 0)) : 0;
            const ward = document.createElement("span"), shield = document.createElement("span");
            ward.className = "city-protection " + kind + "-protection";
            shield.className = "city-escutcheon " + kind + "-escutcheon";
            ward.setAttribute("aria-hidden", "true");
            ward.append(shield);
            city.append(ward);
            if (!reduced) this.animate(shield, [
                {transform: "translateY(5%) scale(.94)", filter: "blur(5px)"},
                {offset: .55, transform: "translateY(0) scale(1.015)", filter: "blur(1px)"},
                {transform: "none", filter: "blur(0)"}
            ], {duration: 720, delay, easing: "ease-out"});
            this.animate(ward, [{opacity: 0}, {offset: .19, opacity: 1}, {offset: .64, opacity: 1}, {opacity: 0}],
                {duration: reduced ? 850 : 1560, delay, fill: "backwards", easing: "ease-in-out"}, ward);
        }

        transfer(receipt) {
            const coin = receipt.role === "5_2", resource = coin ? "gold" : "cards";
            const sender = document.querySelector(`.player-slot-${receipt.fromSlot} .rs-block.${coin ? "gold" : "hand"}`);
            const recipient = document.querySelector(`.player-slot-${receipt.slot}`);
            const portrait = coin && recipient?.querySelector(`.character-container[data-character="${receipt.character}"]`);
            const destination = portrait || recipient?.querySelector(coin ? ".rs-block.gold" : ".rs-block.hand");
            if (!sender || !destination) return;
            const from = sender.getBoundingClientRect(), to = destination.getBoundingClientRect();
            if (!from.width || !to.width) return;
            const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            const count = coin || reduced ? 1 : -receipt.gold;
            const x = from.left + from.width * .32, y = from.top + from.height / 2;
            // The Abbot's open palm is on the left, just below the middle of the portrait.
            const dx = to.left + to.width * (portrait ? .19 : .38) - x, dy = to.top + to.height * (portrait ? .54 : .5) - y;
            const distance = Math.hypot(dx, dy), lift = Math.min(96, 16 + distance * .19);
            for (let index = 0; index < count; index++) {
                const piece = document.createElement("span");
                piece.className = "clergy-flight " + resource;
                piece.setAttribute("aria-hidden", "true");
                const offset = (index - (count - 1) / 2) * 4, tilt = coin ? 0 : offset * 2;
                piece.style.left = x + window.scrollX + (reduced ? dx : 0) + "px";
                piece.style.top = y + window.scrollY + (reduced ? dy : 0) + "px";
                document.body.append(piece);
                const frames = reduced ? [{opacity: .85}, {opacity: 0}] : [
                    {transform: `translate(0,0) rotate(${tilt - 8}deg) scale(.85)`, opacity: 0},
                    {offset: .12, opacity: 1},
                    {offset: .5, transform: `translate(${dx * .5 + offset}px,${dy * .5 - lift}px) rotate(${tilt + (coin ? 90 : 6)}deg) scale(1.1)`},
                    {offset: .86, opacity: 1},
                    {transform: `translate(${dx}px,${dy}px) rotate(${coin ? 175 : 0}deg) scale(.65)`, opacity: 0}
                ];
                this.animate(piece, frames, {duration: reduced ? 200 : Math.min(870, 430 + distance * .3),
                    delay: index * Math.min(65, 240 / Math.max(1, count - 1)), easing: "ease-in-out", fill: "backwards"}, piece);
            }
        }

        revealBuilding(card, effect, reduced) {
            if (effect === "necropolis") {
                this.drawBurialSmoke(card, reduced);
                return;
            }
            const veil = document.createElement("span");
            veil.className = "construction-reveal";
            veil.dataset.effect = effect;
            veil.setAttribute("aria-hidden", "true");
            card.append(veil);
            this.animate(veil, [{opacity: 1}, {offset: .48, opacity: .95}, {opacity: 0}],
                {duration: reduced ? 220 : 1000, easing: "ease-out"}, veil);
        }

        raiseNecropolis(source, offering, arrival, reduced) {
            if (!source) {
                if (arrival) this.revealBuilding(arrival, "necropolis", reduced);
                return;
            }
            const built = captureFace(arrival);
            // A spectator may be inspecting the old card at full size. Stage the smoke in its city slot.
            const position = arrival?.parentElement.children[offering.from.index];
            const origin = position && !position.classList.contains("zoomed") ? position.getBoundingClientRect() : source.rect;
            const ghost = mountGhost({face: source.face, rect: origin}, offering.chest);
            ghost.classList.add("necropolis-rite");
            if (built) {
                ghost.prepend(built.face);
                ghost.style.backgroundColor = "#000";
                this.animate(built.face, [{opacity: .18}, {offset: .43, opacity: .24, easing: "ease-in-out"}, {opacity: 1}],
                    {duration: reduced ? 410 : 980});
            }
            const duration = reduced ? 640 : 1680;
            this.animate(source.face, [{opacity: 1}, {offset: .21, opacity: .94, easing: "ease-in-out"}, {opacity: 0}],
                {duration: reduced ? 360 : 900, fill: "both"}, source.face);
            this.drawBurialSmoke(ghost, reduced);

            let destination = "none";
            if (built) {
                this.animate(arrival, [{opacity: 0}, {offset: reduced ? .72 : .89, opacity: 0}, {opacity: 1}],
                    {duration, fill: "backwards"});
                if (!reduced) {
                    destination = `translate(${built.rect.left - origin.left}px, ${built.rect.top - origin.top}px)`;
                    // The rules append the new district. Keep its neighbours in their former places until it emerges.
                    const row = Array.from(arrival.parentElement.children);
                    const shifted = row.slice(offering.from.index, row.indexOf(arrival));
                    const rects = shifted.map(card => card.getBoundingClientRect()).concat(built.rect);
                    shifted.forEach((card, i) => {
                        const from = `translate(${rects[i + 1].left - rects[i].left}px, ${rects[i + 1].top - rects[i].top}px)`;
                        this.animate(card, [{transform: from}, {offset: .78, transform: from, easing: "ease-in-out"}, {transform: "none"}],
                            {duration});
                    });
                }
            }
            const settle = reduced ? [{opacity: 1}, {offset: .78, opacity: 1}, {opacity: 0}] : [
                {transform: "none", opacity: 1}, {offset: .78, transform: "none", opacity: 1, easing: "ease-in-out"},
                {offset: .96, transform: destination, opacity: 1}, {transform: destination, opacity: 0}
            ];
            this.animate(ghost, settle, {duration}, ghost);
        }

        drawBurialSmoke(card, reduced) {
            const veil = document.createElement("span");
            veil.className = "necropolis-smoke";
            veil.setAttribute("aria-hidden", "true");
            card.append(veil);
            const duration = reduced ? 500 : 1320;
            for (const side of [-1, 1]) {
                const wisp = document.createElement("i");
                veil.append(wisp);
                if (reduced) continue;
                this.animate(wisp, [
                    {transform: `translate(${side * 16}%, ${side * 5}%) rotate(${side * 10}deg)`},
                    {offset: .55, transform: "none"},
                    {transform: `translate(${-side * 9}%, ${-side * 7}%) rotate(${-side * 8}deg) scale(.94, 1.06)`}
                ], {duration, easing: "ease-in-out", fill: "both"}, wisp);
            }
            this.animate(veil, [{opacity: 0, easing: "ease-out"}, {offset: .30, opacity: .96},
                {offset: .62, opacity: .96, easing: "ease-in-out"}, {opacity: 0}], {duration, fill: "both"}, veil);
        }

        foldFramework(ghost, face, reduced) {
            if (reduced) {
                this.animate(ghost, [{opacity: 1}, {opacity: 0}], {duration: 180}, ghost);
                return;
            }
            // Let the three sections of the scaffolding peel away on alternating hinges.
            face.remove();
            for (let i = 0; i < 3; i++) {
                const board = face.cloneNode(true), direction = i % 2 ? -1 : 1;
                board.style.clipPath = `inset(${i * 100 / 3}% 0 ${(2 - i) * 100 / 3}% 0)`;
                board.style.transformOrigin = `${direction > 0 ? 12 : 88}% ${(i + .5) * 100 / 3}%`;
                ghost.append(board);
                this.animate(board, [{transform: "none", opacity: 1}, {offset: .35, opacity: 1},
                    {transform: `translate(${direction * 19}%, 21%) rotate(${direction * 21}deg)`, opacity: 0}],
                    {duration: 460, delay: i * 55, fill: "backwards", easing: "ease-in-out"}, i === 2 ? ghost : board);
            }
        }

        ignite(target, arsenal, impact, reduced, onImpact) {
            const warnings = [];
            for (const card of [target, arsenal]) {
                if (!card) continue;
                const light = document.createElement("span");
                const chest = card.querySelector(".resource-gold");
                light.className = card === arsenal ? "arsenal-fuse" : "city-motion-warning" + (chest ? " chest-impact" : "");
                card.firstElementChild.append(light);
                warnings.push({card, light});
            }
            if (!warnings.length) {
                onImpact?.();
                return;
            }
            // One wind-up clocks the sound and both departures, even if only one card was on screen.
            warnings.forEach(({card, light}, index) => {
                this.animate(light, [{opacity: 0}, {opacity: 1}], {duration: reduced ? 140 : impact.windup, easing: "ease-out"}, card, () => {
                    if (index !== 0) return;
                    onImpact?.();
                    for (const {card, light} of warnings) {
                        light.remove();
                        if (card === arsenal) card.classList.add("arsenal-blast");
                        if (reduced) this.animate(card, [{opacity: 1}, {opacity: 0}], {duration: 180}, card);
                        else if (card === arsenal) this.shatter(card, 50, 50, impact);
                        else this.shatter(card, 46, 43, impact);
                    }
                });
            });
        }

        shatter(ghost, impactX, impactY, impact) {
            const face = ghost.firstElementChild;
            face.remove();
            // Each wedge starts with its original piece of the card and travels away from the hit.
            rim.forEach(([x, y], i) => {
                const [nextX, nextY] = rim[(i + 1) % rim.length];
                const shard = face.cloneNode(true);
                shard.classList.add("city-motion-shard");
                shard.style.clipPath = `polygon(${impactX}% ${impactY}%, ${x}% ${y}%, ${nextX}% ${nextY}%)`;
                ghost.append(shard);
                const dx = ((x + nextX) / 2 - impactX) * .65 * impact.travel;
                const dy = ((y + nextY) / 2 - impactY) * .5 * impact.travel;
                this.animate(shard, [
                    {transform: "none", opacity: 1},
                    {offset: .45, opacity: 1},
                    {transform: `translate(${dx}%, ${dy}%) rotate(${i % 2 ? 15 : -12}deg)`, opacity: 0}
                ], {duration: impact.duration, easing: "ease-out"}, i === rim.length - 1 ? ghost : shard);
            });
        }

        replaceBuilding(type, source, arrival, owner, viewer, reduced) {
            const restore = type === "restore";
            // Restoration strikes at 155 ms. The Magistrate's two accents latch the chains at 380 ms and reveal the new owner at 950 ms.
            const windup = restore ? 155 : 380;
            const departure = restore ? 445 : 310;
            if (arrival) {
                const revealAt = !source ? 0 : windup + (restore ? 30 : departure);
                this.animate(arrival, [{opacity: 0}, {opacity: 1}], {duration: restore ? 220 : 260, delay: revealAt, fill: "backwards", easing: "ease-out"});
            }
            if (!source) return;
            const ghost = mountGhost(source);
            const surface = document.createElement("span");
            surface.className = restore ? "restoration-light" : "decree-chains";
            source.face.append(surface);
            if (!restore) {
                surface.append(document.createElement("i"), document.createElement("i"));
            }
            this.animate(surface, [{opacity: 0}, {opacity: 1}], {duration: windup, easing: "ease-out", fill: "both"});
            const to = restore ? handTarget(owner, viewer) : null;
            if (!restore || reduced || !to?.width) {
                this.animate(ghost, [{opacity: 1}, {opacity: 0}], {duration: departure, delay: windup, fill: "both", easing: "ease-out"}, ghost);
                if (restore && to?.width) {
                    const back = document.createElement("span");
                    back.className = "role-flight";
                    back.setAttribute("aria-hidden", "true");
                    back.style.left = window.scrollX + to.left + to.width / 2 + "px";
                    back.style.top = window.scrollY + to.top + to.height / 2 + "px";
                    document.body.append(back);
                    this.animate(back, [{opacity: 0}, {offset: .35, opacity: .9}, {opacity: 0}],
                        {duration: 340, delay: windup, fill: "backwards"}, back);
                }
            } else {
                this.flyToHand(ghost, source.rect, to, windup, departure);
            }
        }

        flyToHand(ghost, from, to, delay = 0, duration = 540) {
            const dx = to.left + to.width / 2 - from.left - from.width / 2;
            const dy = to.top + to.height / 2 - from.top - from.height / 2;
            const lift = Math.min(75, Math.hypot(dx, dy) * .2);
            const angle = dx < 0 ? -9 : 9;
            const back = document.createElement("div");
            back.className = "city-motion-back";
            ghost.append(back);
            this.animate(back, [{opacity: 0}, {opacity: 1}], {duration: 130, delay: delay + 200, fill: "both"});
            this.animate(ghost, [
                {transform: "none", opacity: 1},
                {offset: .45, transform: `translate(${dx * .4}px, ${dy * .4 - lift}px) rotate(${angle}deg) scale(.72)`, opacity: 1},
                {transform: `translate(${dx}px, ${dy}px) rotate(${-angle}deg) scale(.14)`, opacity: 0}
            ], {duration, delay, easing: "ease-in-out"}, ghost);
        }

        cool(card, delay, reduced, duration) {
            const light = document.createElement("span");
            light.className = "city-motion-cooling";
            light.setAttribute("aria-hidden", "true");
            card.append(light);
            this.animate(light, [
                {color: "#ff656a", opacity: 1},
                {offset: .28, color: "#e5424e", opacity: .7},
                {color: "#91434c", opacity: 0}
            ], {duration: reduced ? 220 : duration, delay, easing: "ease-out", fill: "backwards"}, light);
        }
    };
})();

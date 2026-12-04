// A role effect describes a public action. Hand transfers always travel face down.
(() => {
    function portrait(slot, character) {
        const card = document.querySelector(`.player-slot-${slot} .character-container[data-character="${character}"] > .character`);
        return card?.classList.contains("zoomed") ? card.querySelector(".card-item-zoomed") : card;
    }

    function ornament(parent, className) {
        const node = document.createElement("span");
        node.className = className;
        node.setAttribute("aria-hidden", "true");
        parent.append(node);
        return node;
    }

    function showRoses(motion, layer, playback) {
        const fade = motion.animate(layer, [
            {opacity: 0, easing: "ease-out"}, {offset: .14, opacity: 1},
            {offset: .91, opacity: 1, easing: "ease-in-out"}, {opacity: 0}
        ], {duration: 1758, fill: "both"}, layer);
        if (!playback) return;
        const blooms = layer.getAnimations({subtree: true});
        blooms.forEach(animation => animation.pause());
        const resume = () => blooms.forEach(animation => {
            if (animation.playState === "paused") animation.play();
        });
        // A blocked or stalled audio device must not hold the end of a round.
        const fallback = setTimeout(resume, 600);
        playback.then(audio => {
            clearTimeout(fallback);
            if (fade.playState === "idle" || fade.playState === "finished") return;
            if (audio && Number.isFinite(audio.duration)) {
                const remaining = Math.max(0, audio.duration - audio.currentTime) * 1000;
                fade.effect.updateTiming({duration: (fade.currentTime || 0) + remaining});
            }
            resume();
        });
    }

    function adorn(motion, card, effect, reduced, playback) {
        if (!card) return;
        const layer = ornament(card, "role-portrait-fx");
        layer.dataset.effect = effect;
        if (effect === "roses" || effect === "spy-look") {
            const roses = effect === "roses";
            const positions = roses ? [9, 91, 20, 79, 31, 66] : [8, 88, 24, 73, 38, 57, 16, 81, 46];
            positions.forEach((x, i) => {
                const piece = ornament(layer, roses ? "blackmailer-rose" : "spy-mask");
                piece.style.left = x + "%";
                piece.style.bottom = (roses ? [16, 12, 5, 1, -5, -6][i] : [5, 8, 14, 18, 4, 12, 23, 1, 25][i]) + "%";
                piece.style.setProperty("--tilt", ((i % 2 ? 1 : -1) * (8 + i * 2)) + "deg");
                piece.style.setProperty("--stagger", (roses ? [0, 45, 370, 445, 590, 675][i] : i * 42) + "ms");
            });
        }
        if (effect === "roses") {
            showRoses(motion, layer, playback);
        } else if (effect === "spy-look") {
            // Match the per-segment easing of the payout-light keyframes, including its final transparent frame.
            const duration = parseFloat(getComputedStyle(layer).getPropertyValue("--payout-duration"));
            motion.animate(layer, [{opacity: 0, easing: "ease-out"}, {offset: .17, opacity: 1},
                {offset: .74, opacity: 1, easing: "ease-out"}, {opacity: 0}], {duration, fill: "both"}, layer);
        } else {
            const duration = effect === "witch-awakens" ? parseFloat(getComputedStyle(layer).getPropertyValue("--witch-veil-duration"))
                : reduced ? 850 : effect === "shaman-look" ? 2840 : 1150;
            motion.animate(layer, [{opacity: 0}, {offset: .2, opacity: 1}, {offset: .66, opacity: 1}, {opacity: 0}],
                {duration, easing: "ease-in-out", fill: "both"}, layer);
        }
        return layer;
    }

    function travel(motion, effect, from, to, {reduced, delay = 0, lane = 1, onArrival} = {}) {
        if (!from?.width || !to?.width) { onArrival?.(); return; }
        const piece = ornament(document.body, "role-flight");
        piece.dataset.effect = effect;
        const finish = onArrival && (() => { piece.remove(); onArrival(); });
        const x = from.left + from.width / 2, y = from.top + from.height / 2;
        const dx = to.left + to.width / 2 - x, dy = to.top + to.height / 2 - y;
        piece.style.left = window.scrollX + x + (reduced ? dx : 0) + "px";
        piece.style.top = window.scrollY + y + (reduced ? dy : 0) + "px";
        if (reduced) {
            motion.animate(piece, [{opacity: 0}, {offset: .35, opacity: .9}, {opacity: 0}],
                {duration: 260, delay, fill: "both"}, piece, finish);
            return delay + 260;
        }
        const distance = Math.hypot(dx, dy), lift = lane * Math.min(85, 15 + distance * .15);
        const direction = dx < 0 ? -1 : 1;
        const frames = Array.from({length: 13}, (_, index) => {
            const t = index / 12, arc = 4 * t * (1 - t);
            return {transform: `translate(${dx * t}px, ${dy * t - lift * arc}px) rotate(${direction * (13 * arc - 5 * (1-t))}deg) scale(${.8 + .27 * arc})`,
                opacity: Math.min(1, t * 10, (1 - t) * 8)};
        });
        const duration = effect === "puppeteer-swap" ? 525 : effect === "shaman-look" ? 670 : Math.min(780, 460 + distance * .25);
        motion.animate(piece, frames, {duration, delay, fill: "both",
            easing: "cubic-bezier(.37,0,.24,1)"}, piece, finish);
        return delay + duration;
    }

    function possess(motion, witch, reduced) {
        if (!witch) return;
        // The board already shows the stolen role underneath the fading Witch portrait.
        const oldFace = ornament(witch, "witch-form");
        motion.animate(oldFace, [{opacity: 1}, {offset: .48, opacity: 1}, {opacity: 0}],
            {duration: reduced ? 380 : 960, easing: "ease-in-out"}, oldFace);
        if (!witch.querySelector('.role-portrait-fx[data-effect="witch-awakens"]')) adorn(motion, witch, "possession", reduced);
    }

    function exchangeHands(motion, event, viewer, reduced) {
        const own = motion.handBounds(event.slot, viewer), other = motion.handBounds(event.targetSlot, viewer);
        function fan(from, to, count, lane) {
            // A fan represents the whole hand even in games with unusually large hands.
            const size = Math.min(count, reduced ? 1 : 5);
            for (let i = 0; i < size; i++)
                travel(motion, event.type, from, to, {reduced, lane, delay: i * 55});
        }
        fan(own, other, event.sent, 1);
        fan(other, own, event.received, -1);
    }

    function exchangeRoles(motion, event, reduced) {
        for (const slot of [event.firstSlot, event.secondSlot]) {
            const player = document.querySelector(`.player-slot-${slot}`);
            if (!player) continue;
            motion.animate(player, reduced
                ? [{outlineColor: "#e0baff"}, {outlineColor: "#8547bd"}]
                : [{outlineColor: "#8547bd", boxShadow: "0 0 12px 3px #a16ad4b3"},
                    {offset: .35, outlineColor: "#f4ddff", boxShadow: "0 0 24px 7px #c58af5"},
                    {offset: .7, outlineColor: "#8547bd", boxShadow: "0 0 12px 3px #a16ad4b3"},
                    {outlineColor: "#e0baff", boxShadow: "0 0 20px 5px #b179e8"}],
                {duration: reduced ? 180 : 1000, easing: "ease-in-out"});
        }
        const seats = [event.firstSlot, event.secondSlot].map(slot => document.querySelector(`.player-slot-${slot} .characters-list`));
        const bounds = seats.map(seat => seat?.querySelector(".character-container > .character")?.getBoundingClientRect());
        if (!bounds.every(rect => rect?.width)) return;
        seats.forEach((seat, i) => {
            const duration = travel(motion, event.type, bounds[i], bounds[1-i], {reduced, lane: i === 0 ? 1 : -1});
            motion.animate(seat, [{opacity: 1}, {offset: .18, opacity: .08}, {offset: .77, opacity: .08}, {opacity: 1}],
                {duration, easing: "ease-in-out"});
        });
    }

    function crownIsVisible(rect) {
        return rect?.width > 0 && rect.right > 0 && rect.left < window.innerWidth
            && rect.bottom > 0 && rect.top < window.innerHeight;
    }

    function moveCrown(motion, from, crown, reduced, onArrival) {
        const to = crown?.getBoundingClientRect();
        if (!crownIsVisible(to)) { onArrival(); return; }
        if (reduced || !crownIsVisible(from)) {
            motion.animate(crown, [{opacity: 0}, {opacity: 1}], {duration: 200}, undefined, onArrival);
            return;
        }
        // Leave from the Emperor's portrait at the same size as the recipient's crown.
        const piece = ornament(document.body, "role-flight");
        piece.dataset.effect = "emperor-crown";
        const x = from.left + (from.width - to.width) / 2, y = from.top + (from.height - to.height) / 2;
        Object.assign(piece.style, {left: (x + window.scrollX) + "px", top: (y + window.scrollY) + "px",
            width: to.width + "px", height: to.height + "px"});
        const dx = to.left - x, dy = to.top - y;
        const duration = Math.min(950, 640 + Math.hypot(dx, dy) * .3) / 1.56;
        const frames = [
            {transform: "none"},
            {transform: `translate(${dx * .5}px, ${dy * .5 - 18}px) scale(1.25)`},
            {transform: `translate(${dx}px, ${dy}px)`}
        ];
        motion.animate(crown, [{opacity: 0}, {opacity: 0}], {duration});
        motion.animate(piece, frames, {duration, easing: "ease-in-out", fill: "both"}, piece, () => {
            piece.remove();
            onArrival();
        });
    }

    function transferCrown(motion, event, origin, actor, viewer, reduced, onPaymentStart, onPaymentEnd) {
        const recipient = document.querySelector(`.player-slot-${event.targetSlot}`);
        moveCrown(motion, origin || actor?.getBoundingClientRect(), recipient?.querySelector(".profile-crown img"), reduced, () => {
            if (!event.payment) return;
            onPaymentStart?.();
            const paymentFrom = event.payment === "coin" ? recipient?.querySelector(".rs-block.gold")?.getBoundingClientRect()
                : motion.handBounds(event.targetSlot, viewer);
            const paymentTo = portrait(event.slot, event.character)?.getBoundingClientRect() || origin;
            travel(motion, "emperor-" + event.payment, paymentFrom, paymentTo, {reduced, lane: -1, onArrival: onPaymentEnd});
        });
    }

    function play(motion, events, viewer, crownOrigin, onPaymentStart, onPaymentEnd, revealPlayback) {
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        let dealIndex = 0;
        for (const event of events) {
            const {type, slot, character, targetSlot} = event;
            const actor = portrait(slot, character);
            switch (type) {
                case "puppeteer-swap":
                    exchangeRoles(motion, event, reduced);
                    break;
                case "bandit-protection":
                    motion.protectCity(slot, reduced, "bandit");
                    break;
                case "bandit-place":
                    for (const mark of document.querySelectorAll(".token-slot .citadels-bandit-mark")) {
                        const frames = reduced ? [{opacity: 0}, {opacity: 1}] : [
                            {opacity: 0, scale: "1.24"}, {offset: .2, opacity: .15, scale: "1.2"},
                            {offset: .63, opacity: 1, scale: ".93"}, {opacity: 1, scale: "1"}
                        ];
                        motion.animate(mark, frames, {duration: reduced ? 235 : 375});
                    }
                    break;
                case "puppeteer-hit":
                    adorn(motion, portrait(targetSlot, event.role), type, reduced);
                    break;
                case "magician-swap":
                    exchangeHands(motion, event, viewer, reduced);
                    break;
                case "emperor-crown":
                    transferCrown(motion, event, crownOrigin, actor, viewer, reduced, onPaymentStart, onPaymentEnd);
                    break;
                case "queen-neighbor":
                    adorn(motion, (targetSlot != null && portrait(targetSlot, event.role))
                        || document.querySelector(`.token-slot[data-role-token="${event.role}"]`), type, reduced);
                    break;
                case "roses":
                    adorn(motion, actor, type, reduced, revealPlayback);
                    break;
                case "spy-look":
                case "witch-awakens":
                    adorn(motion, actor, type, reduced);
                    break;
                case "possession":
                    possess(motion, actor, reduced);
                    break;
                case "wizard-look":
                case "shaman-look":
                    adorn(motion, actor, type, reduced);
                    travel(motion, type, actor?.getBoundingClientRect(), motion.handBounds(targetSlot, viewer),
                        {reduced, delay: type === "shaman-look" && !reduced ? 650 : 0});
                    break;
                case "seer-draw":
                case "seer-return":
                case "wizard-take":
                case "shaman-take":
                case "shaman-return": {
                    const returning = type === "seer-return" || type === "shaman-return";
                    const from = motion.handBounds(returning ? slot : targetSlot, viewer);
                    const to = motion.handBounds(returning ? targetSlot : slot, viewer);
                    const delay = !reduced && type.startsWith("seer-") ? dealIndex++ * 65 : 0;
                    travel(motion, type, from, to, {reduced, delay});
                    break;
                }
            }
        }
    }

    window.prepareCitadelsRoleEffects = (motion, events, viewer, onPaymentStart, onPaymentEnd) => {
        const transfer = events.find(event => event.type === "emperor-crown");
        const crownOrigin = transfer && portrait(transfer.slot, transfer.character)?.getBoundingClientRect();
        return revealPlayback => play(motion, events, viewer, crownOrigin, onPaymentStart, onPaymentEnd, revealPlayback);
    };
})();

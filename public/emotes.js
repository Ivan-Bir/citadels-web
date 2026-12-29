(function (root, factory) {
    if (typeof module === "object" && module.exports) module.exports = factory();
    else root.CitadelsEmotes = factory();
})(typeof window !== "undefined" ? window : this, function () {
    "use strict";

    const ids = [1, 2, 3].flatMap(variant =>
        Array.from({length: 9}, (_, index) => (index + 1) + "_" + variant)).concat("question");
    const defaults = ["2_1", "3_1", "4_1", "7_1", "2_2", "7_3", "4_3", "question"];
    const maxQuick = 8, interval = 1000, windowMs = 30000, maxSends = 5;
    const isEmote = id => typeof id === "string" && ids.includes(id);

    function readPreference(storage, key, selection) {
        try {
            const saved = JSON.parse(storage().getItem(key));
            if (Array.isArray(saved)) {
                const values = [...new Set(saved.filter(selection ? isEmote : id => typeof id === "string" && id.length > 0))];
                return selection ? values.slice(0, maxQuick) : values;
            }
        } catch (_) { /* Storage can be unavailable or contain an older preference. */ }
        return selection ? defaults.slice() : [];
    }

    // Keep the last five sends in this browser, including across a room reload.
    function createCooldown(storage, key) {
        let recent = [], persistent = true;
        function remaining(now) {
            if (persistent) {
                try {
                    const value = JSON.parse(storage().getItem(key));
                    recent = Array.isArray(value) ? value.slice(-maxSends) : [];
                } catch (_) { persistent = false; }
            }
            recent = recent.filter(time => Number.isFinite(time) && time <= now && now - time < windowMs);
            if (!recent.length) return 0;
            return Math.max(0, recent[recent.length - 1] + interval - now,
                recent.length === maxSends ? recent[0] + windowMs - now : 0);
        }
        function take(now) {
            if (remaining(now)) return false;
            recent.push(now);
            if (persistent) {
                try { storage().setItem(key, JSON.stringify(recent)); }
                catch (_) { persistent = false; }
            }
            return true;
        }
        return {remaining, take};
    }

    return {ids, defaults, maxQuick, isEmote, readPreference, createCooldown};
});

(function (root, factory) {
    if (typeof module === "object" && module.exports) module.exports = factory();
    else root.CitadelsEmotes = factory();
})(typeof window !== "undefined" ? window : this, function () {
    "use strict";

    const labels = {
        "1_1": "Угроза", "2_1": "Предвкушение", "3_1": "Смех", "4_1": "Гнев", "5_1": "Благодарность",
        "6_1": "Предвкушение", "7_1": "Похвала", "8_1": "Гнев", "9_1": "Сокрушение / тильт",
        "1_2": "Ехидство", "2_2": "Злорадство", "3_2": "Презрение", "4_2": "Скука", "5_2": "Благодарность",
        "6_2": "Удивление", "7_2": "Страх", "8_2": "Злорадство", "9_2": "Печаль",
        "1_3": "Одобрение", "2_3": "Подозрение", "3_3": "Самодовольство", "4_3": "Фейспалм", "5_3": "Смех",
        "6_3": "Слёзы", "7_3": "Скука", "8_3": "Гнев", "9_3": "Предвкушение", question: "Вопрос"
    };
    const defaults = ["2_1", "3_1", "4_1", "7_1", "2_2", "7_3", "4_3", "question"];
    const maxQuick = 8, interval = 1000, windowMs = 30000, maxSends = 5;
    const isEmote = id => typeof id === "string" && Object.hasOwn(labels, id);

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

    return {labels, defaults, maxQuick, isEmote, readPreference, createCooldown};
});

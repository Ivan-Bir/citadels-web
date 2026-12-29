"use strict";
const fs = require("node:fs");
const {districts, characterNames} = require("../../public/setup");
const role = id => characterNames[id] || id;
const card = item => {
    const id = item.type || item;
    const discount = item.buildDiscount ? " (скидка " + item.buildDiscount + ")" : "";
    return (districts[id]?.name || role(id)) + discount;
};
const list = entries => entries?.map(card).join(", ") || "—";
const actionNames = {
    resource: "Ресурс", income: "Доход", crown: "Корона", warrants: "Ордера",
    confiscate: "Конфискация", spy: "Проверка руки", threat: "Шантаж", blackmail: "Вскрытие",
    bewitch: "Зачарование", kill: "Убийство", rob: "Кража", refund: "Возврат",
    "wizard-look": "Просмотр руки", "wizard-take": "Кража карты", "extra-build": "Дополнительная стройка",
    gain: "Способность", swap: "Обмен руками", restore: "Реставрация",
    "take-character": "Выбор роли", "discard-character": "Сброс роли", "take-card": "Выбор карты",
    "wizard-choose-card": "Выбор карты Волшебника", "scholar-response": "Выбор Учёного"
};

function describe(action) {
    const parts = action.type ? [actionNames[action.type] || action.type] : [];
    if (action.roles) parts.push(action.roles.map(role).join(", "));
    if (action.target?.slot != null) parts.push("→ №" + action.target.slot);
    if (action.sent) parts.push("−" + action.sent + " карт");
    if (action.district) parts.push(card(action.district));
    if (action.result && districts[action.result]) parts.push("→ " + card(action.result));
    for (const [key, label] of [["gold", "зол."], ["cards", "карт"], ["points", "очк."]]) {
        if (action[key]) parts.push((action[key] > 0 ? "+" : "") + action[key] + " " + label);
    }
    return parts.join(" ");
}

function report(rows) {
    const first = rows.find(row => row.room);
    const {room, humanSlots} = rows.at(-1);
    const seat = slot => "№" + slot + (humanSlots.includes(Number(slot)) ? " (игрок)" : "");
    const winners = room.winnerPlayers || [];
    const out = ["# Цитадели · " + (winners.length ? "Победа " + winners.map(seat).join(", ") :
        room.phase ? "Игра продолжается" : "Игра прервана"), ""];
    if (first.partial || first.type === "resume") {
        out.push("Запись неполная. Первое сохранённое состояние — раунд " + first.room.roundNumber +
            ", ревизия " + first.room.stateRevision + ". Более ранние записи ролей сохранились лишь частично" +
            (first.partial ? ". Видны только публичные действия" : ""), "");
    } else if (first.player) out.push("Стартовая рука — " + list(first.player.hand), "");
    out.push("Места пронумерованы с нуля. Время начала записи " + first.at, "",
        "Состав — " + room.characterInGame.map(role).join(", "), "",
        "| Место | Очки | Номинал | Золото | Размер | Город |",
        "|---|---:|---:|---:|---:|---|");
    for (const [slot, points] of Object.entries(room.playerScore)) {
        const score = room.playerScoreDetails[slot];
        out.push("| " + [seat(slot), points, score.nominal, room.playerGold[slot], score.citySize,
            list(room.playerDistricts[slot])].join(" | ") + " |");
    }
    const rounds = new Map();
    function round(n) {
        if (!rounds.has(n)) rounds.set(n, {moves: [], history: new Map()});
        return rounds.get(n);
    }
    const disclosed = new Map((rows.at(-1).botCommands || []).map(c => [c.step, c]));
    for (const row of rows) {
        if (!row.room) continue;
        for (const [id, entry] of Object.entries(row.room.roleHistory)) {
            round(entry.round).history.set(id, entry);
        }
        if (row.type !== "decision") continue;
        const detail = disclosed.get(row.step) || row;
        const moves = round(row.round).moves;
        if (row.automatic) moves.push(seat(row.slot) + " · " +
            (row.event === "timeout" ? "тайм-аут" : "пропуск хода") + " · " + row.automatic);
        if (row.before?.choose?.length && detail.selected)
            moves.push(seat(row.slot) + " · " + (actionNames[row.event] || row.event) + " · " +
                list(row.before.choose) + " → **" + card(detail.selected) + "**");
        if (detail.args?.length && ["magistrate-character", "threat-character"].includes(row.event)) {
            const kind = row.event === "magistrate-character" ? "настоящий ордер" : "настоящая угроза";
            moves.push(seat(row.slot) + " · " + kind + " → **" + role(detail.args[0]) + "**");
        }
        if (row.event === "end-turn" && row.before)
            moves.push(seat(row.slot) + " · завершение хода · в руке " + list(row.before.hand));
    }
    for (const [n, {history, moves}] of [...rounds].sort(([a], [b]) => a - b)) {
        out.push("", "## Раунд " + n, "");
        if (moves.length) out.push(...moves.map(move => "- " + move), "");
        for (const [id, entry] of [...history].sort(([a], [b]) => a.localeCompare(b))) {
            const effects = entry.actions.map(describe);
            for (const b of entry.builds) effects.push("Постройка " + card(b.district) + " за " + b.paid +
                (b.refund != null ? " (возвращено " + b.refund + ")" : ""));
            for (const d of entry.districts) effects.push(describe(d));
            const attack = entry.rankEight;
            if (attack) effects.push(card(attack.district) + " у №" + attack.targetSlot +
                (attack.paid != null ? " за " + attack.paid : ""));
            out.push("- **" + role(id) + "** · " + seat(entry.actorSlot) + " · " + (effects.join(" · ") || "—"));
        }
    }
    return out.join("\n") + "\n";
}

function writeReport(file) {
    const rows = fs.readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
    const output = file.replace(/\.jsonl$/, "") + ".md";
    fs.writeFileSync(output, report(rows), {mode: 0o600, flag: "wx"});
    return output;
}

if (require.main === module) for (const file of process.argv.slice(2)) console.log(writeReport(file));
module.exports = {writeReport, report};

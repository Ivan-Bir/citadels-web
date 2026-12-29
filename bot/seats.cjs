"use strict";

const nameGroups = [
    ["Wine", "Beer", "Vodka", "Whisky", "Gin", "Rum", "Tequila", "Brandy", "Vermouth", "Absinthe"],
    ["Kent", "Sobranie", "Parliament", "Camel", "Marlboro", "Winston", "Chesterfield", "Lucky Strike", "Davidoff", "Dunhill"],
    ["Moscow", "Lisbon", "Vatican City", "Thimphu", "Reykjavik", "Suva", "Tallinn", "Yerevan", "Muscat", "Quito"],
    null, // Индексы групп хранятся в снимках партий
    ["Adolf Hitler", "Stalin", "Trump", "Elon Musk", "Mozart", "Newton", "Durov", "Einstein", "Cleopatra", "Caesar",
        "Napoleon", "Leonardo da Vinci", "Marie Curie", "Nikola Tesla", "Galileo", "Darwin", "Frida Kahlo", "Picasso",
        "Shakespeare", "Dostoevsky", "Charlie Chaplin", "Marilyn Monroe", "Bruce Lee", "Freddie Mercury", "David Bowie",
        "Michael Jackson", "Muhammad Ali", "Pelé", "Yuri Gagarin", "Steve Jobs"],
    ["Hades", "Zeus", "Athena", "Poseidon", "Aphrodite", "Hermes", "Apollo", "Artemis", "Dionysus", "Hera"],
    ["Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"],
    ["Electron", "Muon", "Tau", "Neutrino", "Photon", "Gluon", "Higgs", "Up Quark", "Top Quark", "Bottom Quark"],
    // Seven group 18 elements, plus a named isotope for an eight-seat table.
    ["Helium", "Neon", "Argon", "Krypton", "Xenon", "Radon", "Oganesson", "Helium-3"],
    ["ChatGPT", "Claude", "Grok", "DeepSeek", "Gemini", "Mistral", "Llama", "Qwen", "Kimi", "GigaChat"]
];

const activeGroups = nameGroups.flatMap((names, index) => names ? [index] : []);
const pick = items => items[Math.floor(Math.random() * items.length)];

function seatBot(room, state, slot) {
    if (!room.botIds.length || !nameGroups[state.botNameGroup]) state.botNameGroup = pick(activeGroups);
    const names = nameGroups[state.botNameGroup];
    const taken = new Set(Object.values(room.playerNames).map(name => name.trim().toLowerCase()));
    const available = names.filter(name => !taken.has(name.toLowerCase()));
    let name = pick(available.length ? available : names);
    // A human may already be using one of the names in a short group.
    for (let n = 2, base = name; taken.has(name.toLowerCase()); n++) name = base + " " + n;
    const id = "cit-bot-" + (state.nextBotId = (state.nextBotId || 0) + 1);
    room.botIds.push(id);
    room.playerSlots[slot] = id;
    room.playerNames[id] = name;
}

module.exports = {seatBot};

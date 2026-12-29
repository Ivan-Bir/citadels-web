"use strict";
const {randomUUID} = require("node:crypto");

// Keep aliases in the private snapshot so a reconnect doesn't change an opponent's identity
function publicId(aliases, viewer, id) {
    if (id == null || id === viewer) return id;
    if (!Object.hasOwn(aliases, id)) aliases[id] = randomUUID();
    return aliases[id];
}

function resolveTarget(aliases, id) {
    return aliases ? Object.keys(aliases).find(user => aliases[user] === id) : id;
}

function maskHistory(value, mask) {
    if (Array.isArray(value)) return value.map(item => maskHistory(item, mask));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
        typeof item === "string" && ["actor", "target", "user"].includes(key) ? mask(item) : maskHistory(item, mask)
    ]));
}

// Keep the chat nickname independent of any seat or profile identifiers
function publicChatMessage({text, datetime, sender}) {
    return {text, datetime, sender};
}

function maskedRoom(room, viewer, aliases) {
    const mask = id => publicId(aliases, viewer, id);
    const seats = room.playerSlots.filter(id => id !== null);
    const spectators = [...room.spectators];
    // Do not preserve the lobby's insertion order in any user list
    const users = [...seats, ...spectators];
    const playerNames = {};
    room.playerSlots.forEach((id, slot) => {
        if (id !== null) playerNames[mask(id)] = "Игрок " + (slot + 1);
    });
    spectators.forEach((id, i) => { playerNames[mask(id)] = "Зритель " + (i + 1); });
    const hostId = room.hostId === viewer ? viewer : "hidden-host";
    if (viewer !== room.hostId) playerNames[hostId] = "Хост";
    return {...room, hostId, playerNames,
        playerSlots: room.playerSlots.map(mask),
        onlinePlayers: users.filter(id => room.onlinePlayers.has(id)).map(mask),
        spectators: spectators.map(mask),
        botIds: seats.filter(id => room.botIds.includes(id)).map(mask),
        roleHistory: maskHistory(room.roleHistory, mask),
        rankEightAction: maskHistory(room.rankEightAction, mask),
        authUsers: {}, playerAvatars: {}, userVoice: {}, userMuteSelf: {},
        chatLastMessages: (room.chatLastMessages || []).map(publicChatMessage)
    };
}

module.exports = {maskedRoom, publicId, resolveTarget, publicChatMessage, maskHistory};

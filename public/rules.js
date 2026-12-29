// Both the live room and a speculative round use these exact transitions.
// The latter has no room manager, connections, journal or bot scheduler.
(function (root, factory) {
    if (typeof module === "object" && module.exports)
        module.exports = factory(require("./setup"), require("../utils"));
    else
        root.CitadelsRules = factory(root.CitadelsSetup, root.CitadelsUtils);
}(globalThis, function (setupConfig, utils) {
    "use strict";
    const {calculateDistrictScoreDetails, normalizeTimerSettings} = setupConfig;
    const defaultTimerSettings = normalizeTimerSettings();
    const protectedRoyals = ["4_1", "4_3"];
    const ignore = () => {};

    class JSONSet extends Set {
        constructor(iterable) {
            super(iterable)
        }

        toJSON() {
            return [...this]
        }
    }

    function isResourceChoice(player) {
        return !["magistrate-open", "wizard-card-action", "scholar-response", "spy-cards",
            "district-peek", "shaman-card", "shaman-return", "shaman-keep"].includes(player.action);
    }

    // Simulations enter at the draft without running the lobby's startGame
    function freshResult() {
        return {ender: null, gameEndReason: null, winnerPlayer: null, winnerPlayers: []};
    }

    function install(hostId, random, {
        publish = ignore, sendGameSetup = ignore, sendSlot = ignore, sendStateSlot = ignore,
        updateState = ignore, onStart = ignore, onEnd = ignore, onWin = ignore,
        decision = (slot, event, args, apply) => apply()
    } = {}) {
        const room = {
            ...this.room,
            inited: true,
            hostId: hostId,
            playerSlots: Array(8).fill(null),
            botIds: [],
            playerNames: {},
            namesHidden: false,
            onlinePlayers: new JSONSet(),
            spectators: new JSONSet(),
            teamsLocked: false,
            phase: 0,
            backgroundId: "standard",
            currentPlayer: null,
            targetSlot: null,
            currentCharacter: 0,
            timerSettings: {...defaultTimerSettings},
            timer: null,
            timersPaused: false,
            playerGold: {},
            playerHand: {},
            playerDistricts: {},
            playerCharacter: {},
            roleHistory: {},
            skippedRoles: {},
            playerScore: {},
            playerScoreDetails: {},
            districtDeckCount: 0,
            districtDiscardCount: 0,
            ...freshResult()
        };
        this.room = room;
        const state = {
            players: {},
            districtDeck: [],
            districtDiscard: [],
            characterDeck: [],
            characterRoles: {},
            gameRules: setupConfig.normalizeRules(),
            randomDiscards: [],
            previousRandomDiscards: []
        };
        this.state = state;
        // Receipts leave with the next public update, including payments
        // made as a turn ends. Their card counts contain no hand identities.
        const pendingReceipts = [];
        const pendingRoleEffects = [];
        let pendingConstruction = null;
        // A forced finish may advance directly into the next draft (including the murdered Emperor's decision).
        let pendingSlotRemoval = null;
        const recordReceipt = (slot, character, role, gold, cards, fromSlot) => {
            if (!gold && !cards) return;
            const receipt = pendingReceipts.find(item => item.slot === slot && item.role === role && item.character === character && item.fromSlot === fromSlot);
            if (receipt) {
                receipt.gold += gold;
                receipt.cards += cards;
            } else pendingReceipts.push({slot, character, role, gold, cards, ...(fromSlot === undefined ? {} : {fromSlot})});
        };
        let timerTimeout = null,
            timerId = 0;
        const
            update = (payload, administrative = false) => {
                if (this.shamanGift && !state.players[this.shamanGift.slot]?.hand.includes(this.shamanGift.card))
                    this.shamanGift = null;
                updateConspiracies();
                updateBuildingBans();
                room.stateRevision = (room.stateRevision || 0) + 1;
                room.serverTime = Date.now();
                room.districtDeckCount = state.districtDeck.length;
                room.districtDiscardCount = state.districtDiscard.length;
                const {gameSetup, ...publicRoom} = room;
                if (pendingReceipts.length) publicRoom.payoutReceipts = pendingReceipts.splice(0);
                if (pendingRoleEffects.length) publicRoom.roleEffects = pendingRoleEffects.splice(0);
                if (pendingConstruction) {
                    publicRoom.cityAction = pendingConstruction;
                    pendingConstruction = null;
                }
                if (payload) Object.assign(publicRoom, payload);
                publish(publicRoom, administrative);
            },
            refreshRoom = () => update(null, true),
            getCityCompletePayload = (slot, wasComplete, payload) => !wasComplete && getDistrictsCount(slot) >= state.maxDistricts
                ? Object.assign({}, payload, {sound: "city-complete"})
                : payload,
            getRandomPlayer = () => {
                const res = [];
                room.playerSlots.forEach((user, slot) => {
                    if (user !== null)
                        res.push(slot);
                });
                return utils.shuffle(res)[0];
            },
            getNextPlayer = (slot = room.currentPlayer) => {
                slot++;
                while (!state.players[slot]) {
                    if (slot > 7)
                        slot = 0;
                    else
                        slot++;
                }
                return slot;
            },
            getPrevPlayer = () => {
                let slot = room.currentPlayer;
                slot--;
                while (!state.players[slot]) {
                    if (slot < 0)
                        slot = 7;
                    else
                        slot--;
                }
                return slot;
            },
            clearTimerTimeout = () => {
                timerId++;
                if (timerTimeout) {
                    clearTimeout(timerTimeout);
                    timerTimeout = null;
                }
            },
            clearTurnTimer = () => {
                clearTimerTimeout();
                room.timer = null;
            },
            getTimerAllowedPhases = (kind) => kind === "character" ? [1] : (kind === "response" ? [2, 3] : [1.5, 2, 3]),
            scheduleTimer = (delay) => {
                clearTimerTimeout();
                if (delay == null || room.timersPaused)
                    return;
                const currentTimerId = timerId;
                timerTimeout = setTimeout(() => {
                    if (currentTimerId !== timerId)
                        return;
                    timerTimeout = null;
                    decision(room.timer?.ownerSlot, "timeout", [], () => expireTimer());
                }, Math.max(0, delay));
            },
            getTimerDuration = (kind) => {
                if (!room.timerSettings || !room.timerSettings.enabled)
                    return 0;
                if (kind === "character")
                    return room.timerSettings.characterDurationMs;
                return kind === "response" ? room.timerSettings.responseDurationMs : room.timerSettings.mainDurationMs;
            },
            startMainTimer = (slot, remainingMs) => {
                if (slot == null || !state.players[slot] || !getTimerAllowedPhases("main").includes(room.phase))
                    return clearTurnTimer();
                if (room.timersPaused)
                    return clearTurnTimer();
                if (!room.timerSettings || !room.timerSettings.enabled || !room.timerSettings.mainDurationMs)
                    return clearTurnTimer();
                const duration = Math.max(0, remainingMs == null ? getTimerDuration("main") : remainingMs);
                const now = Date.now();
                room.timer = {
                    kind: "main",
                    ownerSlot: slot,
                    character: room.currentCharacter,
                    startedAt: now,
                    endsAt: now + duration,
                    durationMs: duration
                };
                scheduleTimer(duration);
            },
            startCharacterTimer = (slot) => {
                if (slot == null || !state.players[slot] || room.phase !== 1)
                    return clearTurnTimer();
                if (room.timersPaused)
                    return clearTurnTimer();
                const duration = getTimerDuration("character");
                if (!duration)
                    return clearTurnTimer();
                const now = Date.now();
                room.timer = {
                    kind: "character",
                    ownerSlot: slot,
                    character: room.currentCharacter,
                    startedAt: now,
                    endsAt: now + duration,
                    durationMs: duration
                };
                scheduleTimer(duration);
            },
            startResponseTimer = (slot, responseType) => {
                if (slot == null || !state.players[slot] || ![2, 3].includes(room.phase))
                    return clearTurnTimer();
                if (room.timersPaused)
                    return clearTurnTimer();
                const duration = getTimerDuration("response"),
                    now = Date.now(),
                    pausedMain = room.timer && room.timer.kind === "main"
                        ? {
                            ownerSlot: room.timer.ownerSlot,
                            character: room.timer.character,
                            remainingMs: Math.max(0, room.timer.endsAt - now)
                        }
                        : room.timer && room.timer.pausedMain;
                clearTimerTimeout();
                room.timer = {
                    kind: "response",
                    ownerSlot: slot,
                    character: room.currentCharacter,
                    startedAt: duration ? now : null,
                    endsAt: duration ? now + duration : null,
                    durationMs: duration,
                    responseType,
                    pausedMain
                };
                if (duration)
                    scheduleTimer(duration);
            },
            restorePausedMainTimer = (fallbackSlot) => {
                const pausedMain = room.timer && room.timer.pausedMain,
                    slot = pausedMain ? pausedMain.ownerSlot : fallbackSlot;
                if (pausedMain && pausedMain.character === room.currentCharacter && state.players[slot])
                    startMainTimer(slot, pausedMain.remainingMs);
                else
                    startMainTimer(slot);
            },
            restoreTurnTimer = () => {
                if (!room.timer || !room.timer.endsAt)
                    return clearTimerTimeout();
                if (!getTimerAllowedPhases(room.timer.kind).includes(room.phase) || room.timer.ownerSlot == null || room.timer.character !== room.currentCharacter)
                    return clearTurnTimer();
                scheduleTimer(room.timer.endsAt - Date.now());
            },
            currentTimerDecision = () => {
                const ownerSlot = room.currentPlayer, player = state.players[ownerSlot];
                if (!player) return null;
                const context = {ownerSlot, character: room.currentCharacter};
                if (room.phase === 1)
                    return {...context, kind: "character"};
                if (room.phase === 1.5 && player.action === "theater-action")
                    return {...context, kind: "main"};
                if ([2, 3].includes(room.phase)) {
                    if (room.witched === room.currentCharacter && room.witchedstate === 2)
                        return {...context, kind: "response", responseType: "witch"};
                    if (["blackmailed-response", "blackmailed-open", "magistrate-open"].includes(player.action))
                        return {...context, kind: "response", responseType: player.action};
                    return {...context, kind: "main"};
                }
                return null;
            },
            restartCurrentTimer = () => {
                const decision = currentTimerDecision();
                if (!room.timerSettings || !room.timerSettings.enabled || !decision)
                    return clearTurnTimer();
                if (decision.kind === "character") return startCharacterTimer(decision.ownerSlot);
                if (decision.kind === "response") return startResponseTimer(decision.ownerSlot, decision.responseType);
                startMainTimer(decision.ownerSlot);
            },
            toggleTimersPause = () => {
                room.timersPaused = !room.timersPaused;
                if (room.timersPaused)
                    clearTurnTimer();
                else
                    restartCurrentTimer();
                refreshRoom();
            },
            expireCharacterTimer = (timer) => {
                const slot = timer.ownerSlot,
                    player = state.players[slot];
                if (room.phase !== 1 || slot !== room.currentPlayer || !player || !["choose", "discard"].includes(player.action) || !state.characterDeck.length)
                    return clearTurnTimer();
                const choices = player.action === "discard" && state.gameRules.preventRoyalDiscard
                    ? state.characterDeck.filter(id => !protectedRoyals.includes(id)) : state.characterDeck;
                const cardIndex = state.characterDeck.indexOf(choices[Math.floor(random() * choices.length)]);
                if (player.action === "choose")
                    this.slotEventHandlers["take-character"](slot, cardIndex);
                else
                    this.slotEventHandlers["discard-character"](slot, cardIndex);
            },
            expireResponseTimer = (timer) => {
                const slot = timer.ownerSlot;
                if (!state.players[slot])
                    return clearTurnTimer();
                if (timer.responseType === "witch") {
                    finishPhase3Turn(slot);
                    moveToResponse();
                } else if (state.players[slot].action === "blackmailed-response") {
                    this.slotEventHandlers["blackmailed-response"](slot, "no");
                } else if (state.players[slot].action === "blackmailed-open") {
                    this.slotEventHandlers["blackmailed-open"](slot, "no");
                } else if (state.players[slot].action === "magistrate-open") {
                    this.slotEventHandlers["magistrate-open"](slot, "no");
                } else {
                    clearTurnTimer();
                }
            },
            expireTimer = (timer = room.timer) => {
                if (!timer || (timer.character !== room.currentCharacter) || !getTimerAllowedPhases(timer.kind).includes(room.phase))
                    return clearTurnTimer();
                if (timer.kind === "character")
                    return expireCharacterTimer(timer);
                if (timer.kind === "response")
                    return expireResponseTimer(timer);
                const slot = timer.ownerSlot;
                if (room.phase === 1.5 && slot === room.currentPlayer && state.players[slot] && state.players[slot].action === "theater-action")
                    return this.slotEventHandlers["theater-action"](slot, slot);
                if (slot == null || slot !== room.currentPlayer || !state.players[slot])
                    return clearTurnTimer();
                finishTurn(slot, true, true);
            },
            startGame = (setup, backgroundId) => {
                delete state.scoreRulesVersion;
                state.playersCount = room.playerSlots.filter((user) => user !== null).length;
                if (state.playersCount > 1) {
                    room.timerSettings = normalizeTimerSettings(setup.timer);
                    room.gameSetup = setup;
                    room.namesHidden = setup.rules.hidePlayerNames;
                    state.playerAliases = room.namesHidden ? {} : null;
                    room.backgroundId = backgroundId;
                    state.gameRules = setup.rules;
                    state.randomDiscards = [];
                    state.previousRandomDiscards = [];
                    room.roundNumber = 0;
                    room.turnId = 0;
                    state.lastAgedRound = 0;
                    state.pendingConspiracies = [];
                    state.nextDistrictId = 0;
                    state.pendingBuildingBans = [];
                    room.timer = null;
                    room.timersPaused = false;
                    room.targetSlot = null;
                    room.playerGold = {};
                    room.playerHand = {};
                    room.playerDistricts = {};
                    room.playerCharacter = {};
                    room.roleHistory = {};
                    room.skippedRoles = {};
                    room.playerScore = {};
                    room.playerScoreDetails = {};
                    room.teamsLocked = true;
                    state.districtDeck = utils.createDeck(state.playersCount, setup.districts.unique, setup.districts.basic);
                    state.districtDiscard = [];
                    if (room.gameEndReason || room.namesHidden)
                        utils.shuffle(room.playerSlots);
                    room.king = getRandomPlayer();
                    state.firstCrownSlot = room.king;
                    const occupiedSlots = room.playerSlots.map((user, slot) => user !== null ? slot : null).filter(slot => slot !== null);
                    const startingHands = utils.dealStartingHands(state.districtDeck, state.playersCount, setup.starting, occupiedSlots.indexOf(room.king));
                    room.playerSlots.forEach((player, slot) => {
                        if (player != null) {
                            state.players[slot] = {
                                hand: startingHands.shift()
                            };
                            room.playerHand[slot] = state.players[slot].hand.length;
                            room.playerGold[slot] = setupConfig.getStartingResources(setup.starting, slot === state.firstCrownSlot).gold;
                            room.playerDistricts[slot] = [];
                            room.playerCharacter[slot] = [];
                            room.playerScore[slot] = 0;
                            room.playerScoreDetails[slot] = calculateDistrictScoreDetails([]);
                        } else
                            delete state.players[slot];
                    });

                    Object.assign(room, freshResult());
                    room.tax = 0;
                    state.maxDistricts = setupConfig.getCitySize(state.playersCount, setup.rules);
                    room.citySize = state.maxDistricts;
                    state.wizardPlayer = null
                    sendGameSetup(room.onlinePlayers);
                    newRound();
                    onStart();
                }
            },
            randomDiscard = (count, protectCrown) => {
                const excluded = state.gameRules.preventRepeatedRandomDiscard ? [...state.previousRandomDiscards] : [];
                if (state.gameRules.preventRoyalDiscard) excluded.push(...protectedRoyals);
                const cards = utils.takeRandomCharacters(state.characterDeck, count, excluded, protectCrown, random);
                state.randomDiscards.push(...cards);
                return cards;
            },
            openDiscardCount = () => state.playersCount < 4 ? 0 : Math.max(0, room.characterInGame.length - state.playersCount - 2),
            newRound = () => {
                if (room.roundNumber && room.characterInGame.includes("4_4")) {
                    const previousKing = room.king;
                    for (let step = 1; step <= room.playerSlots.length; step++) {
                        const seat = (previousKing - step + room.playerSlots.length) % room.playerSlots.length;
                        if (room.playerSlots[seat] != null && state.players[seat]) {
                            room.king = seat;
                            break;
                        }
                    }
                    if (previousKing !== room.king) {
                        countPoints(previousKing);
                        countPoints(room.king);
                    }
                }
                this.shamanGift = null;
                room.roundNumber = (room.roundNumber || 0) + 1;
                clearTurnTimer();
                room.phase = 1;
                state.currentIndCharacter = 0;
                room.currentCharacter = "0";
                state.characterDeck = [...room.characterInGame];
                state.draftOrder = [];
                state.theaterQueue = [];
                state.theaterExchanges = [];
                state.theaterCursor = 0;
                room.theaterAction = null;
                room.seerReturnSlot = null;
                room.seerReturnPlayers = null;
                state.previousRandomDiscards = state.randomDiscards;
                state.randomDiscards = [];
                const discard = openDiscardCount();
                const forced = [];
                if (state.playersCount >= 4) {
                    for (const entry of [...(state.pendingConspiracies || [])].reverse()) {
                        if (!state.characterDeck.includes(entry.characterId) || forced.includes(entry.characterId)) continue;
                        forced.push(entry.characterId);
                        if (forced.length === discard + 1) break;
                    }
                }
                forced.forEach(character => state.characterDeck.splice(state.characterDeck.indexOf(character), 1));
                const remaining = discard + 1 - forced.length;
                const faceCount = Math.min(discard, remaining);
                // A House takes precedence, even when its secret target matches this round's rank
                const scheduled = room.characterInGame[(room.roundNumber - 1) % room.characterInGame.length];
                const ordered = state.gameRules.predictableDiscard && remaining && state.characterDeck.includes(scheduled)
                    ? state.characterDeck.splice(state.characterDeck.indexOf(scheduled), 1) : [];
                const faceUp = faceCount ? ordered : [];
                const faceDown = faceCount ? [] : ordered;
                room.characterFace = faceUp.concat(randomDiscard(faceCount - faceUp.length, true));
                // The ordinary face-down discard can return to the last chooser, unlike a House target
                state.discarded = faceDown.concat(randomDiscard(remaining - faceCount - faceDown.length, false));
                state.pendingConspiracies = [];
                updateConspiracies();

                Object.keys(state.players).forEach(slot => {
                    state.players[slot].character = [];
                    room.playerCharacter[slot] = [];
                    state.players[slot].chooseSource = null;
                    delete state.players[slot].puppeteerGuesses;
                    delete state.players[slot].banditDraft;
                    delete state.players[slot].shamanForbiddenKind;
                    delete state.players[slot].shamanReceived;
                    delete state.players[slot].shamanReturned;
                    delete state.players[slot].trueBlackmailed;
                    delete state.players[slot].trueMagistrated;
                });
                state.characterRoles = {};

                room.puppeteerMarks = [];
                room.rankEightAction = null;
                room.banditMarks = {};
                room.banditShareSlot = null;
                state.banditRecipient = null;
                room.assassined = null;
                delete state.assassinedWasDiscarded;
                room.robbed = null;
                room.witched = null;

                room.magistrated = [];
                room.trueMagistrated = null;
                state.trueMagistrated = null;
                room.blackmailed = [];
                room.trueBlackmailed = null;
                state.trueBlackmailed = null;
                room.witchedstate = 0;
                state.emperorAction = false;
                delete state.forceEndAfterBlackmail;
                room.currentPlayer = room.king;
                state.players[room.currentPlayer].action = 'choose';
                state.players[room.currentPlayer].choose = state.characterDeck;
                startCharacterTimer(room.currentPlayer);
                update();
                updateState();
            },
            nextTheater = () => {
                clearTurnTimer();
                const entry = state.theaterQueue[state.theaterCursor];
                if (!entry) {
                    room.theaterAction = null;
                    room.phase = 2;
                    return nextCharacter();
                }
                room.phase = 1.5;
                room.currentPlayer = entry.ownerSlot;
                room.theaterAction = {sourceIndex: entry.sourceIndex, position: state.theaterCursor + 1, total: state.theaterQueue.length};
                state.players[room.currentPlayer].action = "theater-action";
                startMainTimer(room.currentPlayer);
                update();
                sendStateSlot(room.currentPlayer);
            },
            beginTheaters = () => {
                state.theaterQueue = [];
                for (const ownerSlot of state.draftOrder) {
                    room.playerDistricts[ownerSlot].forEach((card, sourceIndex) => {
                        if (card.type === "theater") state.theaterQueue.push({ownerSlot, sourceIndex});
                    });
                }
                state.theaterCursor = 0;
                nextTheater();
            },
            nextChoose = () => {
                if (state.playersCount === 3 && state.characterDeck.length === 5) {
                    randomDiscard(1, false);
                    return nextChoose();
                }
                state.players[room.currentPlayer].action = null;
                state.players[room.currentPlayer].choose = null;
                sendStateSlot(room.currentPlayer);
                if (state.characterDeck.length > 1) {
                    room.currentPlayer = getNextPlayer();
                    state.players[room.currentPlayer].action = 'choose';
                    state.players[room.currentPlayer].choose = state.characterDeck;
                    startCharacterTimer(room.currentPlayer);
                    update();
                    sendStateSlot(room.currentPlayer);
                } else if (state.playersCount + 1 === room.characterInGame.length && state.discarded) {
                    state.characterDeck.push(...state.discarded);
                    state.characterDeck.sort((a, b) => room.characterInGame.indexOf(a) - room.characterInGame.indexOf(b));
                    state.discarded = null;
                    room.currentPlayer = getNextPlayer();
                    state.players[room.currentPlayer].action = 'choose';
                    state.players[room.currentPlayer].choose = state.characterDeck;
                    startCharacterTimer(room.currentPlayer);
                    update();
                    sendStateSlot(room.currentPlayer);
                } else beginTheaters();
            },
            nextChoose2 = () => {
                switch (state.characterDeck.length) {
                    case 6:
                    case 4:
                    case 2:
                        state.players[room.currentPlayer].action = null;
                        state.players[room.currentPlayer].choose = null;
                        sendStateSlot(room.currentPlayer);
                        room.currentPlayer = getNextPlayer();
                        state.players[room.currentPlayer].action = 'choose';
                        state.players[room.currentPlayer].choose = state.characterDeck;
                        startCharacterTimer(room.currentPlayer);
                        update();
                        sendStateSlot(room.currentPlayer);
                        break;
                    case 5:
                    case 3:
                        state.players[room.currentPlayer].action = 'discard';
                        state.players[room.currentPlayer].choose = state.characterDeck;
                        startCharacterTimer(room.currentPlayer);
                        update();
                        sendStateSlot(room.currentPlayer);
                        break;
                    case 1:
                        state.players[room.currentPlayer].action = null;
                        state.players[room.currentPlayer].choose = null;
                        sendStateSlot(room.currentPlayer);
                        beginTheaters();
                }
            },
            exchangeCharacters = (first, second) => {
                const a = state.players[first], b = state.players[second];
                [a.character, b.character] = [b.character, a.character];
                for (const id of a.character) state.characterRoles[id] = first;
                for (const id of b.character) state.characterRoles[id] = second;
            },
            revealPuppeteerGuess = () => {
                const marks = room.puppeteerMarks;
                const mark = marks.find(mark => mark.slot === room.currentPlayer);
                if (!mark?.predicted || mark.guess !== undefined) return;
                const puppeteer = state.characterRoles["1_4"];
                const prediction = state.players[puppeteer]?.puppeteerGuesses?.find(entry => entry.slot === mark.slot);
                if (!prediction) return;
                mark.guess = prediction.guess;
                mark.correct = mark.guess === room.currentCharacter;
                let gold = 0;
                if (mark.correct) {
                    gold = gainGold(puppeteer, prediction.gold);
                    recordReceipt(puppeteer, "1_4", "1_4", gold, 0);
                    pendingRoleEffects.push({type: "puppeteer-hit", slot: puppeteer, character: "1_4",
                        targetSlot: room.currentPlayer, role: room.currentCharacter});
                    countPoints(puppeteer);
                }
                const actions = historyFor("1_4", puppeteer).actions;
                const pending = actions.find(entry => entry.type === "prediction" && entry.target.slot === mark.slot);
                const result = {type: mark.correct ? "hit" : "miss", roles: [mark.guess], gold};
                if (pending) Object.assign(pending, result);
                else actions.push({...result, target: participant(mark.slot)}); // Snapshots from before pending predictions were recorded.
            },
            activateBanditProtection = () => {
                if (room.banditMarks.share !== room.currentCharacter || room.banditShareSlot === room.currentPlayer) return;
                room.banditShareSlot = room.currentPlayer;
                pendingRoleEffects.push({type: "bandit-protection", slot: room.currentPlayer});
            },
            markSkippedRole = role => {
                if (!room.characterFace.includes(role)) room.skippedRoles[role] = room.roundNumber;
            },
            nextCharacter = () => {
                finishSlotRemoval();
                state.currentIndCharacter++;
                if (state.currentIndCharacter > room.characterInGame.length) return endRound();
                room.currentCharacter = room.characterInGame[state.currentIndCharacter - 1];
                // The previous turn stays visible through the draft, even for a face-up discard.
                delete room.roleHistory[room.currentCharacter];
                delete room.skippedRoles[room.currentCharacter];
                room.currentPlayer = state.characterRoles[room.currentCharacter];
                if (room.currentPlayer == undefined || room.assassined === room.currentCharacter) {
                    if (room.assassined !== room.currentCharacter) markSkippedRole(room.currentCharacter);
                    if (room.witched === room.currentCharacter) {
                        const cast = room.roleHistory["1_2"]?.actions.find(action => action.type === "bewitch");
                        if (cast) cast.missed = true;
                    }
                    return nextCharacter();
                }
                room.turnId = (room.turnId || 0) + 1;
                room.playerCharacter[room.currentPlayer][state.players[room.currentPlayer].character.indexOf(room.currentCharacter)] = room.currentCharacter;

                // A Theatre exchange must never link a player to an unrevealed role.
                for (const {slot, target} of state.theaterExchanges || []) {
                    if (slot === room.currentPlayer) recordDistrict("theater", {target});
                }
                state.theaterExchanges = state.theaterExchanges?.filter(entry => entry.slot !== room.currentPlayer);
                activateBanditProtection();
                if (room.banditMarks.tribute === room.currentCharacter) collectBanditTribute(room.currentPlayer);
                revealPuppeteerGuess();
                room.buildDistricts = -1;
                room.tookResource = false;
                room.forgeryAction = false;
                room.laboratoryAction = false;
                room.museumAction = false;
                room.incomeAction = false;
                state.alchemistCoins = 0;
                state.firstBuilding = false;
                if (["4_1", "4_3"].includes(room.currentCharacter)) {
                    room.king = room.currentPlayer;
                    recordAction("crown");
                }
                const reveal = room.currentCharacter === "5_1" && room.witched !== "5_1" ? bishopShield(room.currentPlayer) : undefined;
                if (room.witched === room.currentCharacter && room.witchedstate === 2) {
                    historyFor().stolen = true;
                    pendingRoleEffects.push({type: "witch-awakens", slot: state.characterRoles["1_2"], character: "1_2", targetSlot: room.currentPlayer});
                    startResponseTimer(room.currentPlayer, "witch");
                    update();
                    sendStateSlot(room.currentPlayer);
                } else if (waitToResponse()) {
                    startMainTimer(room.currentPlayer);
                    update(reveal);
                    sendStateSlot(room.currentPlayer);
                } else {
                    startMainTimer(room.currentPlayer);
                    startTurn(reveal);
                }
            },
            waitToResponse = () => (room.witched === room.currentCharacter && room.witchedstate === 2) || room.blackmailed.includes(room.currentCharacter),
            moveToResponse = (payload) => {
                // The character's resource step ends here, including when it was skipped.
                room.tookResource = true;
                if (room.witched === room.currentCharacter) {
                    const targetSlot = room.currentPlayer;
                    // The target's resource step is complete. Subsequent actions belong to the Witch.
                    historyFor().stolen = true;
                    room.witchedstate = 1;
                    room.currentPlayer = state.characterRoles["1_2"];
                    pendingRoleEffects.push({type: "possession", slot: room.currentPlayer, character: "1_2", targetSlot, role: room.currentCharacter});
                    activateBanditProtection();
                    startMainTimer(room.currentPlayer);
                    startTurn(room.currentCharacter === "5_1" ? {...payload, ...bishopShield(room.currentPlayer)} : payload);
                } else if (room.blackmailed.includes(room.currentCharacter)) {
                    state.players[room.currentPlayer].action = 'blackmailed-response';
                    startResponseTimer(room.currentPlayer, "blackmailed-response");
                    update(payload);
                    sendStateSlot(room.currentPlayer);
                } else startTurn(payload);
            },
            startTurn = (payload) => {
                state.turnStartCitySize = getDistrictsCount(room.currentPlayer);
                if (room.robbed === room.currentCharacter) {
                    let gold = room.playerGold[room.currentPlayer];
                    room.playerGold[room.currentPlayer] = 0;
                    countPoints(room.currentPlayer);
                    const thief = room.witched === "2_1" ? "1_2" : "2_1", thiefSlot = state.characterRoles[thief];
                    const received = gainGold(thiefSlot, gold);
                    recordAction("robbed", {roles: [room.currentCharacter], gold: received}, "2_1", thiefSlot);
                    if (thiefSlot !== room.currentPlayer) {
                        recordReceipt(thiefSlot, thief, "2_1", received, 0);
                        recordReceipt(room.currentPlayer, publicPortrait(room.currentPlayer), "2_1", -gold, 0);
                    }
                    countPoints(thiefSlot);
                }

                room.buildDistricts = 1;
                room.forgeryAction = true;
                room.laboratoryAction = true;
                room.museumAction = true;
                state.alchemistCoins = 0;
                room.incomeAction = setupConfig.hasColorIncome(room.currentCharacter);
                state.players[room.currentPlayer].action = null;
                switch (room.currentCharacter) {
                    case "1_4":
                        state.players[room.currentPlayer].action = "puppeteer-action";
                        break;
                    case "1_1":
                        state.players[room.currentPlayer].action = 'assassin-action';
                        break;
                    case "1_2":
                        state.players[room.currentPlayer].action = 'witch-action';
                        room.buildDistricts = -1;
                        break;
                    case "1_3":
                        state.players[room.currentPlayer].action = 'magistrate-action';
                        break;
                    case "2_4":
                        state.players[room.currentPlayer].action = "bandit-action";
                        break;
                    case "2_1":
                        state.players[room.currentPlayer].action = 'thief-action';
                        break;
                    case "2_2":
                        state.players[room.currentPlayer].action = 'blackmailer-action';
                        break;
                    case "2_3":
                        state.players[room.currentPlayer].action = 'spy-action';
                        break;
                    case "3_1":
                        state.players[room.currentPlayer].action = 'magician-action';
                        break;
                    case "3_2":
                        state.players[room.currentPlayer].action = 'wizard-player-action';
                        break;
                    case "3_4":
                        state.players[room.currentPlayer].action = "shaman-target";
                        break;
                    case "3_3":
                        state.players[room.currentPlayer].action = 'seer-action';
                        room.buildDistricts = 2;
                        break;
                    case "4_2":
                        state.players[room.currentPlayer].action = 'emperor-action';
                        break;
                    case "5_2":
                        state.players[room.currentPlayer].action = 'abbat-action';
                        break;
                    case "5_3":
                        state.players[room.currentPlayer].action = 'cardinal-action';
                        break;
                    case "6_1":
                    case "6_4": {
                        const gold = gainGold(room.currentPlayer, room.currentCharacter === "6_4" ? 2 : 1);
                        recordAction("gain", {gold});
                        payload = {...payload, abilityGain: abilityGain(room.currentPlayer, gold, 0)};
                        countPoints(room.currentPlayer);
                        break;
                    }
                    case "7_4":
                        state.players[room.currentPlayer].action = "collector-search";
                        break;
                    case "7_1": {
                        const cards = drawIntoHand(room.currentPlayer, 2);
                        if (cards) recordAction("gain", {cards});
                        if (cards) payload = {...payload, abilityGain: abilityGain(room.currentPlayer, 0, cards)};
                        room.buildDistricts = 3;
                        countPoints(room.currentPlayer);
                        break;
                    }
                    case "7_2":
                        state.players[room.currentPlayer].action = 'navigator-action';
                        room.buildDistricts = -1;
                        break;
                    case "7_3":
                        state.players[room.currentPlayer].action = 'scholar-action';
                        room.buildDistricts = 2;
                        break;
                    case "8_1":
                        state.players[room.currentPlayer].action = 'warlord-action';
                        break;
                    case "8_2":
                        state.players[room.currentPlayer].action = 'diplomat-action';
                        break;
                    case "8_3":
                        state.players[room.currentPlayer].action = 'marshal-action';
                        break;
                    case "8_4":
                        state.players[room.currentPlayer].action = 'strategist-action';
                        break;
                    case "9_1":
                        state.players[room.currentPlayer].action = 'artist-action';
                        state.players[room.currentPlayer].artistAction = 2;
                        break;
                    case "9_2":
                        if (room.assassined !== room.characterInGame[3]) payNeighboringQueen();
                        break;
                    case "9_4":
                        state.players[room.currentPlayer].action = 'restorer-action';
                        room.buildDistricts = -1;
                        break;
                    case "9_3": {
                        const taxIncome = gainGold(room.currentPlayer, room.tax);
                        recordAction("tax", {gold: taxIncome});
                        recordReceipt(room.currentPlayer, actingPortrait(), "9_3", taxIncome, 0);
                        room.tax = 0;
                        countPoints(room.currentPlayer);
                        break;
                    }
                }
                update(payload);
                sendStateSlot(room.currentPlayer);
            },
            payNeighboringQueen = () => {
                const role = room.characterInGame[3], neighbor = state.characterRoles[role], slot = room.currentPlayer;
                if (neighbor == null || ![getNextPlayer(), getPrevPlayer()].includes(neighbor)) return;
                const character = room.witched === "9_2" ? "1_2" : "9_2";
                const gold = gainGold(slot, 3);
                recordAction("neighbor", {roles: [role], gold}, "9_2", slot);
                recordReceipt(slot, character, "9_2", gold, 0);
                const event = {type: "queen-neighbor", slot, character, role};
                // An assassinated, unrevealed rank four may be signalled only on its public token.
                if (room.playerCharacter[neighbor]?.includes(role)) event.targetSlot = neighbor;
                pendingRoleEffects.push(event);
                countPoints(slot);
            },
            endRound = () => {
                // Until the round ends, both an unchosen and a chosen assassination target look identical.
                if (room.assassined && (state.assassinedWasDiscarded ?? (state.characterRoles[room.assassined] == null)))
                    markSkippedRole(room.assassined);
                if (state.lastAgedRound !== room.roundNumber) {
                    for (const slot of Object.keys(state.players)) {
                        for (const card of room.playerDistricts[slot]) {
                            if (card.type !== "winery") continue;
                            card.wineAge = setupConfig.nextWineAge(card);
                            if (card.wineAge === 5) {
                                // Round bonuses can only be associated with a publicly revealed turn.
                                const role = room.playerCharacter[slot].filter(Boolean).sort().pop();
                                if (role) {
                                    const history = historyFor(role, Number(slot));
                                    history.districts.push({district: "winery", points: 3});
                                }
                            }
                        }
                        countPoints(Number(slot));
                    }
                    state.lastAgedRound = room.roundNumber;
                }
                clearTurnTimer();
                if (room.assassined !== "9_2" && state.characterRoles["9_2"] !== undefined) {
                    room.currentPlayer = state.characterRoles[room.witched === "9_2" ? "1_2" : "9_2"];
                    if (room.assassined === room.characterInGame[3]) payNeighboringQueen();
                }
                room.currentCharacter = "0";
                room.incomeAction = false;
                room.targetSlot = null;
                if (room.assassined === "4_1" && state.characterRoles["4_1"] !== undefined)
                    room.king = state.characterRoles["4_1"];
                if (room.assassined === "4_3" && state.characterRoles["4_3"] !== undefined)
                    room.king = state.characterRoles["4_3"];
                if (room.assassined === "4_2" && !state.emperorAction && state.characterRoles["4_2"] !== undefined) {
                    room.currentPlayer = state.characterRoles["4_2"];
                    state.players[room.currentPlayer].action = 'emperor-nores-action';
                    room.playerCharacter[room.currentPlayer][state.players[room.currentPlayer].character.indexOf("4_2")] = "4_2";
                    update();
                    sendStateSlot(room.currentPlayer);
                    return;
                }
                advanceAfterRound();
            },
            advanceAfterRound = () => {
                finishSlotRemoval();
                if (room.ender != null) return endGame("completed");
                newRound();
            },
            getWinners = () => {
                const getPrintedDistrictCost = (slot) => room.playerDistricts[slot].map(card => card.cost).reduce((a, b) => a + b, 0);
                let winners = Object.keys(state.players).map(Number);
                [
                    (slot) => room.playerScore[slot],
                    getPrintedDistrictCost,
                    (slot) => room.playerGold[slot]
                ].forEach(scoreFn => {
                    if (winners.length < 2)
                        return;
                    const maxScore = Math.max(...winners.map(scoreFn));
                    winners = winners.filter(slot => scoreFn(slot) === maxScore);
                });
                return winners;
            },
            endGame = (reason) => {
                if (room.phase === 3 && ["shaman-card", "shaman-return", "shaman-keep"].includes(state.players[room.currentPlayer]?.action))
                    finishPhase3Turn(room.currentPlayer);
                this.shamanGift = null;
                clearTurnTimer();
                room.banditMarks = {};
                room.banditShareSlot = null;
                room.currentPlayer = null;
                room.targetSlot = null;
                Object.keys(state.players).forEach(slot => {
                    countPoints(Number(slot), true);
                    delete state.players[slot].banditDraft;
                    state.players[slot].character = [];
                    room.playerCharacter[slot] = [];
                });
                room.gameEndReason = reason;
                // Version 1 has gold-producing Catacombs, no scoring bonus
                if (reason === "completed") state.scoreRulesVersion = 1;
                room.winnerPlayers = reason === "completed" ? getWinners() : [];
                room.winnerPlayer = room.winnerPlayers[0] ?? null;
                room.winnerPlayers.forEach(slot => {
                    if (room.botIds.includes(room.playerSlots[slot])) return;
                    onWin(room.playerSlots[slot]);
                });
                room.phase = 0;
                room.namesHidden = false;
                state.playerAliases = null;
                onEnd();

                room.presetSelected = null;
                update();
                updateState();
            },
            banditShare = (slot, amount) => setupConfig.banditShare(amount, room.banditShareSlot === slot &&
                state.banditRecipient != null && state.banditRecipient !== slot),
            recordBanditGain = (gold, cards) => {
                if (!gold && !cards) return;
                recordAction("loot", {gold, cards}, "2_4", state.banditRecipient);
                recordReceipt(state.banditRecipient, room.witched === "2_4" ? "1_2" : "2_4", "2_4", gold, cards);
            },
            gainGold = (slot, amount) => {
                const share = banditShare(slot, amount);
                room.playerGold[slot] += amount - share;
                if (share) {
                    room.playerGold[state.banditRecipient] += share;
                    recordBanditGain(share, 0);
                    countPoints(state.banditRecipient);
                }
                return amount - share;
            },
            gainCards = (slot, cards, shareWithBandit = true) => {
                const share = shareWithBandit ? banditShare(slot, cards.length) : 0;
                if (share) {
                    const bandit = state.banditRecipient, hand = state.players[bandit].hand;
                    for (let i = 0; i < share; i++) {
                        const [card] = cards.splice(Math.floor(random() * cards.length), 1);
                        delete card.wizard;
                        hand.push(card);
                    }
                    room.playerHand[bandit] = hand.length;
                    recordBanditGain(0, share);
                    countPoints(bandit);
                    sendStateSlot(bandit);
                }
                state.players[slot].hand.push(...cards);
                room.playerHand[slot] = state.players[slot].hand.length;
                return cards.length;
            },
            collectBanditTribute = (slot) => {
                const bandit = state.banditRecipient;
                if (bandit == null || slot === bandit) return;
                const gold = room.playerGold[slot] > 0 ? 1 : 0;
                const hand = state.players[slot].hand;
                const cards = hand.length ? 1 : 0;
                if (gold) {
                    room.playerGold[slot]--;
                    gainGold(bandit, 1);
                }
                if (cards) {
                    const [card] = hand.splice(Math.floor(random() * hand.length), 1);
                    delete card.wizard;
                    gainCards(bandit, [card]);
                    room.playerHand[slot] = hand.length;
                }
                recordBanditGain(gold, cards);
                countPoints(slot);
                countPoints(bandit);
                sendStateSlot(bandit);
            },
            discardCards = cards => {
                // An exchange can draw the same card again before the next update
                if (this.shamanGift && cards.includes(this.shamanGift.card)) this.shamanGift = null;
                utils.discardDistrictCards(state, cards);
            },
            drawCards = count => utils.drawDistrictCards(state, count, random),
            drawIntoHand = (slot, count) => gainCards(slot, drawCards(count)),
            closeDistrictPeek = (slot) => {
                const player = state.players[slot];
                player.choose = null;
                player.chooseSource = null;
                player.action = player.peekResumeAction || null;
                delete player.peekResumeAction;
                room.phase = 2;
            },
            shamanChoosing = (slot, action, turnId) => turnId === room.turnId && room.phase === 3 && room.currentCharacter === "3_4"
                && room.currentPlayer === slot && state.players[slot].action === action && (action === "shaman-keep" || room.targetSlot != null),
            returnShamanCard = (index) => {
                this.giveShamanCard(index);
                recordRoleEffect("shaman-return", room.currentPlayer, room.targetSlot);
                countPoints(room.targetSlot);
                sendStateSlot(room.targetSlot);
            },
            finishShamanRow = (slot, keepIndex) => {
                const player = state.players[slot];
                if (player.choose.length) {
                    player.hand.push(...player.choose.splice(keepIndex, 1));
                    recordAction("keep", {cards: 1});
                    recordReceipt(slot, actingPortrait(), "3_4", 0, 1);
                }
                state.districtDeck.unshift(...player.choose);
                player.choose = null;
                player.action = null;
                room.playerHand[slot] = player.hand.length;
                room.targetSlot = null;
                room.phase = 2;
                countPoints(slot);
            },
            finishPhase3Turn = (slot) => {
                const player = state.players[slot];
                if (room.phase !== 3 || !player)
                    return;
                if (player.action === "shaman-card") {
                    player.choose = null;
                    player.action = null;
                    room.targetSlot = null;
                    room.phase = 2;
                    return;
                }
                if (player.action === "shaman-return")
                    returnShamanCard(Math.floor(random() * player.choose.length));
                if (player.action === "shaman-keep") {
                    finishShamanRow(slot, Math.floor(random() * player.choose.length));
                    return;
                }
                if (player.action === 'district-peek') {
                    closeDistrictPeek(slot);
                    return;
                }
                if (player.action === 'spy-cards') {
                    if (state.players[room.spyTarget])
                        state.players[room.spyTarget].hand = player.choose || [];
                    player.choose = null;
                    if (room.spyTarget != null && state.players[room.spyTarget])
                        room.playerHand[room.spyTarget] = state.players[room.spyTarget].hand.length;
                    room.spyTarget = null;
                    room.targetSlot = null;
                } else if (player.action === 'wizard-card-action') {
                    player.choose = null;
                    state.wizardPlayer = null;
                    room.targetSlot = null;
                } else if (player.choose) {
                    if (player.chooseSource === 'districtDeck' || !player.chooseSource)
                        discardCards(player.choose);
                    player.choose = null;
                    player.chooseSource = null;
                }
                // During a basic resource choice the Emperor's pending crown action stays in this field.
                if (player.action !== 'emperor-action')
                    player.action = null;
                room.phase = 2;
                countPoints(slot);
            },
            returnSeerCard = (slot, index) => {
                const target = room.seerReturnSlot, hand = state.players[slot].hand;
                state.players[target].hand.push(...hand.splice(index, 1));
                room.playerHand[slot] = hand.length;
                room.playerHand[target] = state.players[target].hand.length;
                recordRoleEffect("seer-return", slot, target);
                recordReceipt(target, publicPortrait(target), "3_3", 0, 1);
                countPoints(target);
                room.seerReturnSlot = getNextReturnSeer();
            },
            finishSeerReturn = (slot) => {
                const player = state.players[slot];
                while (player && room.seerReturnSlot != null && state.players[room.seerReturnSlot] && player.hand.length) {
                    const target = room.seerReturnSlot;
                    returnSeerCard(slot, 0);
                    sendStateSlot(target);
                }
                if (player) {
                    player.action = null;
                    room.playerHand[slot] = player.hand.length;
                }
                room.seerReturnSlot = null;
                room.seerReturnPlayers = null;
            },
            isForceEndAfterBlackmail = (slot) => state.forceEndAfterBlackmail
                && state.forceEndAfterBlackmail.slot === slot
                && state.forceEndAfterBlackmail.character === room.currentCharacter,
            prepareForcedFinishTurn = (slot) => {
                finishPhase3Turn(slot);
                const responderSlot = room.currentPlayer;
                room.currentPlayer = slot;
                if (responderSlot !== slot && state.players[responderSlot]) {
                    if (state.players[responderSlot].action === 'magistrate-open' && state.magistrateAction)
                        tax(slot, getCityCompletePayload(slot, state.magistrateAction.wasComplete));
                    if (state.players[responderSlot].action === 'blackmailed-open') {
                        const blackmailedIndex = room.blackmailed.indexOf(room.currentCharacter);
                        if (blackmailedIndex !== -1)
                            room.blackmailed.splice(blackmailedIndex, 1);
                    }
                    state.players[responderSlot].action = null;
                }
                room.phase = 2;
                room.targetSlot = null;
                if (!state.players[slot])
                    return;
                if (state.players[slot].action === 'seer-return')
                    finishSeerReturn(slot);
                if (['blackmailed-response', 'blackmailed-open'].includes(state.players[slot].action)) {
                    const blackmailedIndex = room.blackmailed.indexOf(room.currentCharacter);
                    if (blackmailedIndex !== -1)
                        room.blackmailed.splice(blackmailedIndex, 1);
                }
                state.players[slot].action = null;
                state.players[slot].choose = null;
                state.players[slot].chooseSource = null;
            },
            autoEmperorCrown = (slot) => {
                const candidates = Object.keys(state.players)
                    .map(Number)
                    .filter(playerSlot => playerSlot !== slot && playerSlot !== room.king && state.players[playerSlot]);
                if (!candidates.length) {
                    state.emperorAction = true;
                    state.players[slot].action = null;
                    return;
                }
                const targetSlot = candidates[Math.floor(random() * candidates.length)];
                this.slotEventHandlers["emperor-crown"](slot, targetSlot, "coin");
            },
            finishTurn = (slot, forced, fromTimer) => {
                if (forced) {
                    if (![2, 3].includes(room.phase) || !state.players[slot] || (!fromTimer && (!room.timer || slot !== room.timer.ownerSlot)))
                        return;
                    if (room.phase === 3)
                        finishPhase3Turn(slot);
                    if (room.phase !== 2 || !state.players[slot])
                        return;
                    room.currentPlayer = slot;
                    if (pendingSlotRemoval !== slot && room.blackmailed.includes(room.currentCharacter) && !['blackmailed-response', 'blackmailed-open'].includes(state.players[slot].action)) {
                        state.forceEndAfterBlackmail = {slot, character: room.currentCharacter};
                        moveToResponse();
                        if (state.players[slot] && state.players[slot].action === 'blackmailed-response')
                            this.slotEventHandlers["blackmailed-response"](slot, "no");
                        return;
                    }
                    if (['emperor-action', 'emperor-nores-action'].includes(state.players[slot].action)) {
                        autoEmperorCrown(slot);
                        if (room.phase !== 2 || !state.players[slot])
                            return;
                    }
                    prepareForcedFinishTurn(slot);
                }
                if (room.phase === 2 && slot === room.currentPlayer && (forced || room.tookResource)) {
                    if (!forced && ['witch-action',
                        'magistrate-open',
                        'blackmailed-response',
                        'blackmailed-open',
                        'emperor-action',
                        'emperor-nores-action',
                        'seer-return'].includes(state.players[slot].action)) return;
                    clearTurnTimer();
                    if (room.currentCharacter != "1_2") {
                        const emptyTreasury = room.playerGold[slot] === 0, emptyHand = !state.players[slot].hand.length;
                        const courtPays = getDistrictsCount(slot) <= state.turnStartCitySize;
                        for (const district of room.playerDistricts[slot]) {
                            if (district.type === "poor_house" && emptyTreasury) {
                                const remaining = setupConfig.getPoorHouseGold(district);
                                if (!remaining) continue;
                                district.poorHouseGold = remaining - 1;
                                recordDistrictEffect(slot, district, gainGold(slot, 1), 0);
                            }
                            if (district.type === "artisans_court" && courtPays)
                                recordDistrictEffect(slot, district, gainGold(slot, 1), 0);
                            if (district.type === "masons_guild" && !emptyHand) {
                                const hand = state.players[slot].hand;
                                discountCard(hand[Math.floor(random() * hand.length)]);
                                recordDistrictEffect(slot, district, 0, 0);
                            }
                            if (district.type === "park" && emptyHand) {
                                const cards = drawIntoHand(slot, 2);
                                if (cards) recordDistrictEffect(slot, district, 0, cards);
                            }
                        }
                        if (room.currentCharacter === "6_2") {
                            const refund = gainGold(slot, state.alchemistCoins);
                            if (refund) recordAction("refund", {gold: refund});
                            recordReceipt(slot, actingPortrait(), "6_2", refund, 0);
                        }
                    }
                    state.players[slot].hand.forEach((card) => delete card.wizard);
                    delete state.players[slot].banditDraft;
                    state.players[slot].action = null;
                    state.players[slot].artistAction = undefined;
                    countPoints(slot);
                    sendStateSlot(slot);
                    nextCharacter();
                }
            },
            countPoints = (slot, finished = false, citySize = getDistrictsCount(slot)) => {
                const details = calculateDistrictScoreDetails(room.playerDistricts[slot], {
                    handCount: state.players[slot].hand.length,
                    moneylenderPoints: state.players[slot].moneylenderPoints,
                    gold: room.playerGold[slot],
                    crowned: room.king === slot,
                    allColorsBonus: state.gameRules.bonuses.allColors,
                    firstCityBonus: room.ender == slot ? state.gameRules.bonuses.firstCity : 0,
                    completedCityBonus: room.ender != slot && citySize >= state.maxDistricts
                        ? state.gameRules.bonuses.otherCities : 0,
                    // Hand identities stay private while a game is in progress.
                    secretVaultCount: finished ? state.players[slot].hand.filter(card => card.type === "secret_vault").length : 0
                });
                details.citySize = citySize;
                room.playerScoreDetails[slot] = details;
                room.playerScore[slot] = details.total;
            },
            getDistrictsCount = (slot) => setupConfig.getCityDistrictCount(room.playerDistricts[slot]),
            include = (slot, card) => room.playerDistricts[slot].some(building => building.type === card),
            countDistricts = (slot, type) => setupConfig.countDistricts(room.playerDistricts[slot], type),
            ensureCardId = (card) => {
                if (!card.instanceId) card.instanceId = 'district-' + (state.nextDistrictId = (state.nextDistrictId || 0) + 1);
                return card.instanceId;
            },
            cityCardMove = (card, slot, index, to) => ({instanceId: ensureCardId(card), from: {slot, index}, to}),
            actingPortrait = (role = room.currentCharacter) => room.witchedstate === 1 && room.witched === role ? "1_2" : role,
            // Store only public results, never player objects, physical cards or pending choices.
            // Reactions (e.g. confiscation) belong to the originating role, not the active one.
            participant = slot => ({slot, user: room.playerSlots[slot]}),
            historyFor = (role = actingPortrait(), slot = room.currentPlayer) => {
                if (room.roleHistory[role]?.round !== room.roundNumber) {
                    room.roleHistory[role] = {
                        round: room.roundNumber, actorSlot: slot, actor: room.playerSlots[slot],
                        actions: [], builds: [], districts: []
                    };
                }
                return room.roleHistory[role];
            },
            recordAction = (type, details, role, slot) => {
                const action = {type, ...details};
                historyFor(actingPortrait(role), slot).actions.push(action);
                return action;
            },
            blackmailRefusal = slot => {
                // Reuse the public refusal, including after a restore between the two responses.
                const {actions} = historyFor(actingPortrait("2_2"), slot);
                return actions.find(action => action.type === "refuse-bribe" && action.roles[0] === room.currentCharacter)
                    || recordAction("refuse-bribe", {roles: [room.currentCharacter]}, "2_2", slot);
            },
            recordDistrict = (district, details) => {
                historyFor().districts.push({district, ...details});
            },
            markRankEightAction = (slot, target, district, paid, offeredDistrict) => {
                const surcharge = paid && Math.min(paid, setupConfig.getGreatWallCount(room.playerDistricts[target]));
                if (surcharge) recordDistrict("great_wall", {gold: -surcharge});
                room.rankEightAction = {role: room.currentCharacter, actor: room.playerSlots[slot], actorSlot: slot,
                    target: room.playerSlots[target], targetSlot: target, targetCharacter: publicPortrait(target), district: district.type};
                if (paid != null) room.rankEightAction.paid = paid;
                if (offeredDistrict) room.rankEightAction.offeredDistrict = offeredDistrict.type;
                if (actingPortrait() === "1_2") {
                    room.rankEightAction.byWitch = true;
                    if (target !== slot && room.playerCharacter[target]?.includes(room.currentCharacter))
                        room.rankEightAction.targetCharacter = room.currentCharacter;
                }
                historyFor().rankEight = room.rankEightAction;
            },
            publicPortrait = slot => slot === room.currentPlayer ? actingPortrait() : room.playerCharacter[slot]?.filter(Boolean).sort().pop() || null,
            recordRoleEffect = (type, slot, targetSlot) => {
                pendingRoleEffects.push({type, slot, character: actingPortrait(), targetSlot});
                if (targetSlot != null) recordAction(type, {target: participant(targetSlot)});
            },
            bishopShield = slot => {
                recordAction("shield");
                return {cityAction: {type: "bishop", slot}};
            },
            recordDistrictEffect = (slot, source, gold, cards, details) => {
                recordDistrict(source.type, {gold, cards,
                    ...(details?.points && {points: details.points}),
                    ...(details?.exchanged && {exchanged: details.exchanged}),
                    ...(slot !== room.currentPlayer && {target: participant(slot)})});
                pendingReceipts.push({slot, character: publicPortrait(slot), district: source.type, sourceId: ensureCardId(source), gold, cards, ...details});
            },
            abilityGain = (slot, gold, cards) => ({slot, turnId: room.turnId, character: actingPortrait(), role: room.currentCharacter, gold, cards}),
            collectDistrictIncome = (slot, gold, cards, points = 0) => {
                const previousGold = room.playerGold[slot], previousHand = state.players[slot].hand.length;
                room.incomeAction = false;
                if (gold) gainGold(slot, gold);
                if (cards) drawIntoHand(slot, cards);
                if (points) state.players[slot].moneylenderPoints = (state.players[slot].moneylenderPoints || 0) + points;
                countPoints(slot);

                const color = Number(room.currentCharacter[0]);
                const receivedGold = room.playerGold[slot] - previousGold;
                const receivedCards = state.players[slot].hand.length - previousHand;
                const districtIncome = receivedGold || receivedCards || points ? {
                    slot, turnId: room.turnId, color,
                    character: actingPortrait(),
                    sources: room.playerDistricts[slot].filter(card => setupConfig.getDistrictIncome(card, color) > 0).map(ensureCardId),
                    gold: receivedGold, cards: receivedCards, points
                } : null;
                if (districtIncome) {
                    recordAction("income", {gold: receivedGold, cards: receivedCards, points});
                    for (const card of room.playerDistricts[slot]) {
                        if (card.type === "school_of_magic") recordDistrict(card.type);
                    }
                }
                update(districtIncome ? {districtIncome} : undefined);
                sendStateSlot(slot);
            },
            finishResourceGain = (slot, gold, cards) => {
                recordAction("resource", {gold, cards});
                const payload = {resourceGain: {slot, character: room.currentCharacter, turnId: room.turnId, gold, cards}};
                countPoints(slot);
                sendStateSlot(slot);
                if (waitToResponse()) return moveToResponse(payload);
                update(payload);
            },
            rankEightProtection = slot => setupConfig.getRankEightProtection(room, slot, id => state.characterRoles[id] === slot),
            districtActionAllowed = (slot) => room.phase === 2 && slot === room.currentPlayer && state.players[slot]
                && room.currentCharacter !== "1_2" && !waitToResponse()
                && !['magistrate-open', 'seer-return', 'blackmailed-response', 'blackmailed-open', 'emperor-nores-action'].includes(state.players[slot].action),
            districtSource = (slot, type, index, unused = true) => {
                const city = room.playerDistricts[slot] || [];
                const available = card => card && card.type === type
                    && (!unused || !card.actionsUsed || card.actionsUsed[type] !== (room.turnId || 0));
                const card = index === undefined ? city.find(available) : Number.isInteger(index) && city[index];
                return available(card) ? card : null;
            },
            useDistrict = (card) => {
                card.actionsUsed = {...card.actionsUsed, [card.type]: room.turnId || 0};
            },
            updateBuildingBans = () => {
                const round = room.roundNumber || 0;
                const bans = [];
                room.buildingBanSources = [];
                for (const entry of state.pendingBuildingBans || []) {
                    if (entry.round < round) continue;
                    if (entry.sourceId) {
                        let sourceSlot = null;
                        let sourceIndex = null;
                        for (const [slot, city] of Object.entries(room.playerDistricts)) {
                            const index = city.findIndex(card => card.instanceId === entry.sourceId && card.judicialUsed);
                            if (index >= 0) {
                                sourceSlot = Number(slot);
                                sourceIndex = index;
                                break;
                            }
                        }
                        if (sourceSlot === null && entry.round > round) continue;
                        room.buildingBanSources.push({ownerSlot: entry.ownerSlot, sourceSlot, sourceIndex, round: entry.round});
                    }
                    bans.push(entry);
                }
                state.pendingBuildingBans = bans;
                room.buildingBan = bans.some(entry => entry.round === round);
                room.nextRoundBuildingBan = bans.some(entry => entry.round === round + 1);
                state.buildingBanRound = room.nextRoundBuildingBan ? round + 1 : room.buildingBan ? round : null;
            },
            updateConspiracies = () => {
                room.conspiratorEffects = [];
                const targets = {};
                Object.keys(state.players).forEach(slot => { targets[slot] = []; });
                for (const entry of state.pendingConspiracies || []) {
                    const city = room.playerDistricts[entry.ownerSlot] || [];
                    const index = city.findIndex(card => card.instanceId === entry.sourceId);
                    const sourceIndex = index < 0 ? null : index;
                    room.conspiratorEffects.push({ownerSlot: entry.ownerSlot, sourceIndex});
                    if (targets[entry.ownerSlot]) targets[entry.ownerSlot].push({sourceIndex, characterId: entry.characterId});
                }
                Object.keys(state.players).forEach(slot => {
                    const changed = JSON.stringify(state.players[slot].conspiratorTargets || []) !== JSON.stringify(targets[slot]);
                    state.players[slot].conspiratorTargets = targets[slot];
                    if (changed) sendStateSlot(Number(slot));
                });
            },
            getDecorationCount = (card) => card.decoration === true ? 1 : (card.decoration || 0),
            getDistrictCost = (card) => card.cost + getDecorationCount(card),
            discountCard = card => { card.buildDiscount = (card.buildDiscount || 0) + 1; },
            getBuildCost = (slot, card) => setupConfig.getBuildCost(room.playerDistricts[slot], card),
            renewMirrorIdentity = card => {
                delete card.instanceId;
                ensureCardId(card);
                (card.exposition || []).forEach(renewMirrorIdentity);
            },
            prepareNewBuilding = (building, handCard) => {
                if (building !== handCard) return renewMirrorIdentity(building);
                delete building.wizard;
                delete building.actionsUsed;
                if (building.type === 'winery') building.wineAge = 0;
                if (building.type === 'poor_house') building.poorHouseGold = setupConfig.poorHouseCapacity;
                if (building.type === 'catacombs') building.catacombsGold = setupConfig.catacombsCapacity;
                if (building.type === 'judicial_chamber') building.judicialUsed = false;
                ensureCardId(building);
            },
            resolveMirrorBuilding = (slot, handCard, targetSlot, targetIndex) => {
                if (targetSlot === undefined && targetIndex === undefined) return handCard;
                if (handCard?.type !== "mirror_hall" || !Number.isInteger(targetSlot) || targetSlot === slot || !state.players[targetSlot]
                    || !Number.isInteger(targetIndex)) return null;
                const target = room.playerDistricts[targetSlot]?.[targetIndex];
                if (!target || target.type === 'theater') return null;
                return JSON.parse(JSON.stringify(target));
            },
            mirrorBuildEffect = (slot, building, handCard) => building !== handCard ? {mirrorBuild: {slot, instanceId: building.instanceId}} : null,
            recordBuild = (card, building, paid, sacrifice) => {
                const entry = {district: building.type, paid};
                if (sacrifice?.effect === "framework") entry.framework = true;
                const history = historyFor();
                if (card.wizard) {
                    // Reveal the district only once the Wizard actually builds it.
                    const taken = history.actions.find(action => action.type === "wizard-take");
                    if (taken) taken.district = building.type;
                } else if (["3_3", "7_1", "7_3"].includes(room.currentCharacter) && building.type !== "stable"
                    && history.builds.some(build => build.district !== "stable")) {
                    recordAction("additional-build", {district: building.type});
                }
                history.builds.push(entry);
                if (building !== card) recordDistrict("mirror_hall", {result: building.type});
            },
            build = (slot, cardInd, {sacrifice, payment, mirrorBuilding} = {}) => {
                if (!Number.isInteger(cardInd)) return [false, 0];
                const
                    paymentCard = state.players[slot].hand[cardInd],
                    building = mirrorBuilding || paymentCard,
                    districts = room.playerDistricts[slot];
                if (!building) return [false, 0];
                const restriction = setupConfig.getCharacterBuildRestriction(room.currentCharacter, building, state.players[slot].shamanForbiddenKind);
                if (restriction) {
                    sendSlot(slot, "message", restriction);
                    return [false, 0];
                }
                if (room.buildingBan) {
                    sendSlot(slot, "message", "Строительство запрещено Судейской палатой");
                    return [false, 0];
                }
                if (room.buildDistricts === -1) return [false, 0];
                const unlimitedColorBuild = setupConfig.hasUnlimitedColorBuild(room.currentCharacter, building);
                if (!(room.buildDistricts || building.type === "stable" || paymentCard.wizard || unlimitedColorBuild)) return [false, 0];
                if (building.type === "secret_vault") {
                    sendSlot(slot, "message", "Вы не можете построить Тайное убежище");
                    return [false, 0];
                }
                const needsQuarry = room.currentCharacter !== "3_2"
                    && !setupConfig.canAddDistrict(districts, building.type, state.gameRules, {removeIndex: sacrifice?.index});
                if (needsQuarry && !include(slot, "quarry")) {
                    sendSlot(slot, "message", 'У вас уже есть такой квартал');
                    return [false, 0];
                }
                const price = getBuildCost(slot, paymentCard);
                const cost = payment ?? price;
                if (room.playerGold[slot] < cost) {
                    sendSlot(slot, "message", `У вас не хватает монет (${room.playerGold[slot]}/${cost}).`);
                    return [false, 0];
                }
                recordBuild(paymentCard, building, cost, sacrifice);
                if (sacrifice?.effect === "necropolis") recordDistrict("necropolis", {result: districts[sacrifice.index].type});
                if (unlimitedColorBuild) recordAction("extra-build", {district: building.type});
                if (building.type === "stable") recordDistrict("stable");
                if (needsQuarry) recordDistrict("quarry", {result: building.type});
                const discount = setupConfig.getBuildCost([], paymentCard) - price;
                if (!sacrifice && discount) recordDistrict("factory", {discount});
                if (building.type !== "stable" && !paymentCard.wizard && !unlimitedColorBuild)
                    room.buildDistricts -= 1;
                delete state.players[slot].hand[cardInd].wizard;
                room.playerGold[slot] -= cost;
                state.alchemistCoins += cost;
                state.players[slot].hand.splice(cardInd, 1);
                prepareNewBuilding(building, paymentCard);
                districts.push(building);
                room.playerHand[slot] -= 1;
                const moves = [];
                if (sacrifice) {
                    moves.push({...cityCardMove(districts[sacrifice.index], slot, sacrifice.index), effect: sacrifice.effect});
                    destroy(slot, sacrifice.index);
                }
                const arrival = ["necropolis", "den_of_thieves"].includes(building.type) ? building.type : sacrifice?.effect;
                if (arrival) {
                    moves.push({instanceId: building.instanceId, to: {slot, index: districts.length - 1}, effect: arrival});
                    pendingConstruction = {type: "construction", moves};
                }
                return [true, cost];
            },
            wasBuilded = (slot, cost, payload, wasComplete) => {
                const building = room.playerDistricts[slot][room.playerDistricts[slot].length - 1];
                const magistate = state.characterRoles["1_3"];
                if (magistate !== undefined && slot !== magistate && room.magistrated.includes(room.currentCharacter) && (state.gameRules.magistrateOverLimit || setupConfig.canAddDistrict(room.playerDistricts[magistate], building.type, state.gameRules)) && !state.firstBuilding) {
                    state.magistrateAction = {cost: cost, action: state.players[slot].action, wasComplete};
                    state.players[slot].action = null;
                    countPoints(slot);
                    sendStateSlot(slot);
                    room.currentPlayer = magistate;
                    room.targetSlot = slot;
                    state.players[room.currentPlayer].action = 'magistrate-open';
                    startResponseTimer(room.currentPlayer, "magistrate-open");
                    sendStateSlot(room.currentPlayer);
                    update(payload);
                    return;
                }
                state.firstBuilding = true;
                tax(slot, getCityCompletePayload(slot, wasComplete, payload));
            },
            tax = (slot, payload, confiscationAction) => {
                // Confirm completion only after the Magistrate has resolved ownership.
                if (room.ender === null && getDistrictsCount(slot) >= state.maxDistricts)
                    room.ender = slot;
                if (room.characterInGame[8] === "9_3" && room.currentCharacter !== "9_3" && room.playerGold[slot]) {
                    room.playerGold[slot] -= 1;
                    room.tax += 1;
                    if (confiscationAction) confiscationAction.tax = 1;
                    // No other build may occur while the Magistrate decides who pays.
                    const construction = room.roleHistory[actingPortrait()]?.builds.at(-1);
                    if (construction) {
                        construction.tax = 1;
                        if (slot !== room.currentPlayer) construction.taxPayer = "1_3";
                    }
                    recordReceipt(null, "9_3", "9_3", 1, 0);
                }
                countPoints(slot);
                sendStateSlot(slot);
                update(payload);
            },
            returnDistrictToHand = (slot, building) => {
                const cards = [building, ...(building.exposition || [])];
                delete building.exposition;
                delete building.decoration;
                delete building.instanceId;
                delete building.actionsUsed;
                delete building.judicialUsed;
                for (const card of cards) {
                    delete card.poorHouseGold;
                    delete card.catacombsGold;
                }
                if (building.type === "winery") building.wineAge = 0;
                gainCards(slot, cards);
            },
            discardCityCards = cards => {
                for (const card of cards) {
                    if (card.exposition) {
                        discardCityCards(card.exposition);
                        delete card.exposition;
                    }
                    delete card.buildDiscount;
                }
                discardCards(cards);
            },
            destroy = (slot_d, cardInd) => {
                const building = room.playerDistricts[slot_d][cardInd];
                if (building) {
                    if (building.type === 'old_chest') recordDistrictEffect(slot_d, building, gainGold(slot_d, 3), 0, {removedIndex: cardInd});
                    discardCityCards(room.playerDistricts[slot_d].splice(cardInd, 1));
                    updateConspiracies();
                }
            },
            dropCardHand = (slot, cardInd) => discardCards(state.players[slot].hand.splice(cardInd, 1)),
            getNextReturnSeer = () => room.seerReturnPlayers[room.seerReturnPlayers.indexOf(room.seerReturnSlot) + 1],
            removeRoleMarks = slot => {
                const roles = state.characterRoles;
                const owner = role => roles[room.witched === role ? "1_2" : role];
                if (owner("2_1") === slot) room.robbed = null;
                if (owner("2_2") === slot) {
                    room.blackmailed = [];
                    room.trueBlackmailed = state.trueBlackmailed = null;
                }
                if (roles["1_3"] === slot) {
                    room.magistrated = [];
                    room.trueMagistrated = state.trueMagistrated = null;
                    delete state.magistrateAction;
                }
                if (roles["1_1"] === slot) room.assassined = null;
                if (roles["1_2"] === slot) {
                    if (room.witchedstate === 2 && room.witched === room.currentCharacter && room.roleHistory[room.witched])
                        delete room.roleHistory[room.witched].stolen;
                    room.witched = null;
                    room.witchedstate = 0;
                }
                if (state.banditRecipient === slot) {
                    state.banditRecipient = null;
                    room.banditMarks = {};
                    room.banditShareSlot = null;
                } else if (room.banditShareSlot === slot) room.banditShareSlot = null;
                if (roles["1_4"] === slot) room.puppeteerMarks = [];
                else {
                    room.puppeteerMarks = room.puppeteerMarks.filter(mark => mark.slot !== slot);
                    const puppeteer = state.players[roles["1_4"]];
                    if (puppeteer?.puppeteerGuesses)
                        puppeteer.puppeteerGuesses = puppeteer.puppeteerGuesses.filter(entry => entry.slot !== slot);
                }
            },
            finishSlotRemoval = () => {
                const slot = pendingSlotRemoval;
                if (slot == null) return;
                pendingSlotRemoval = null;
                if (room.ender != null) return;
                removeRoleMarks(slot);
                const wasCrowned = room.king === slot;
                if (wasCrowned) room.king = getNextPlayer(slot);
                const player = state.players[slot];
                discardCards(player.hand);
                discardCityCards(room.playerDistricts[slot]);
                for (const [role, owner] of Object.entries(state.characterRoles))
                    if (owner === slot) delete state.characterRoles[role];
                delete state.players[slot];
                state.playersCount = Object.keys(state.players).length;
                for (const field of ["playerCharacter", "playerDistricts", "playerHand", "playerGold", "playerScoreDetails"])
                    delete room[field][slot];
                room.playerScore[slot] = 0;
                if (this.shamanGift?.slot === slot) this.shamanGift = null;
                state.pendingConspiracies = state.pendingConspiracies.filter(entry => entry.ownerSlot !== slot);
                updateBuildingBans();
                if (wasCrowned) countPoints(room.king);
            },
            retireEmptySlot = slot => {
                const actor = room.currentPlayer;
                const action = state.players[actor]?.action;
                pendingSlotRemoval = slot;
                try {
                    if ((action === "magistrate-open" || action === "blackmailed-open") && slot === actor) {
                        this.slotEventHandlers[action](actor, "no");
                    }
                    if (pendingSlotRemoval != null && room.ender == null && room.currentPlayer === slot) {
                        if (room.witched === room.currentCharacter && room.witchedstate === 2)
                            expireResponseTimer({ownerSlot: slot, responseType: "witch"});
                        else finishTurn(slot, true, true);
                    }
                    const wasWaiting = waitToResponse();
                    finishSlotRemoval();
                    // The role was waiting for its resource step before handing control to a now-removed role.
                    if (wasWaiting && !waitToResponse() && state.players[room.currentPlayer]) {
                        startMainTimer(room.currentPlayer);
                        startTurn();
                    }
                    update();
                    updateState();
                } finally {
                    pendingSlotRemoval = null;
                }
            };
        this.slotEventHandlers = {
            "take-character": (slot, value) => {
                if (room.phase === 1 && slot === room.currentPlayer && state.players[slot].action === 'choose'
                    && Number.isInteger(value) && state.characterDeck[value]) {
                    let role = state.characterDeck.splice(value, 1)[0];
                    state.players[slot].character.push(role);
                    if (!state.draftOrder.includes(slot)) state.draftOrder.push(slot);
                    room.playerCharacter[slot].push(0);
                    state.characterRoles[role] = slot;
                    state.playersCount == 2 ? nextChoose2() : nextChoose();
                }
            },
            "discard-character": (slot, value) => {
                if (room.phase === 1 && slot === room.currentPlayer && state.players[slot].action === 'discard'
                    && Number.isInteger(value) && state.characterDeck[value]) {
                    state.characterDeck.splice(value, 1)[0];
                    nextChoose2();
                }
            },
            "theater-action": (slot, slot_d) => {
                if (room.phase === 1.5 && slot === room.currentPlayer && Number.isInteger(slot_d)
                    && state.players[slot_d] && state.players[slot].action === 'theater-action') {
                    if (slot !== slot_d) {
                        exchangeCharacters(slot, slot_d);
                        (state.theaterExchanges ??= []).push({slot, target: participant(slot_d)});
                        sendStateSlot(slot_d);
                    }
                    state.players[slot].action = null;
                    sendStateSlot(slot);
                    state.theaterCursor++;
                    nextTheater();
                }
            },
            "take-resources": (slot, res) => {
                if (room.phase === 2 && slot === room.currentPlayer && !room.tookResource && ~['coins', 'card'].indexOf(res)
                    && !['magistrate-open', 'seer-return'].includes(state.players[slot].action)) {
                    const city = room.playerDistricts[slot];
                    if (res === 'coins') {
                        room.tookResource = true;
                        const gold = setupConfig.getResourceGold(city, state.gameRules);
                        const mines = gold - state.gameRules.resourceGold;
                        if (mines) recordDistrict("gold_mine", {gold: mines});
                        return finishResourceGain(slot, gainGold(slot, gold), 0);
                    }
                    const cardsToTake = drawCards(setupConfig.getResourceCardCount(city, state.gameRules));
                    if (!cardsToTake.length) return;
                    room.tookResource = true;
                    if (cardsToTake.length > state.gameRules.resourceCards) recordDistrict("observatory", {count: cardsToTake.length});
                    if (include(slot, "library")) {
                        const kept = gainCards(slot, cardsToTake);
                        recordDistrict("library", {cards: kept});
                        return finishResourceGain(slot, 0, kept);
                    }
                    state.players[slot].choose = cardsToTake;
                    state.players[slot].chooseSource = 'districtDeck';
                    room.phase = 3;
                    countPoints(slot);
                    update();
                    sendStateSlot(slot);
                }
            },
            "take-card": (slot, cardInd) => {
                if (room.phase === 3 && slot === room.currentPlayer
                    && Number.isInteger(cardInd) && cardInd >= 0 && state.players[slot].choose?.[cardInd]
                    && isResourceChoice(state.players[slot])) {
                    const cardsKept = gainCards(slot, state.players[slot].choose.splice(cardInd, 1));
                    discardCards(state.players[slot].choose);
                    state.players[slot].chooseSource = null;
                    room.phase = 2;
                    finishResourceGain(slot, 0, cardsKept);
                }
            },
            "take-income": (slot, turnId) => {
                // Older clients omit the turn for the original income actions.
                if (turnId !== room.turnId && (turnId !== undefined || ["5_4", "6_4", "8_4"].includes(room.currentCharacter))) return;
                if (room.phase !== 2 || slot !== room.currentPlayer || !room.incomeAction || state.players[slot].action === "magistrate-open") return;
                const city = room.playerDistricts[slot], role = room.currentCharacter;
                if (role !== "6_4" && setupConfig.canSplitIncome(city, role)) return;
                const income = setupConfig.getCharacterIncome(city, role);
                if (role === "6_4") collectDistrictIncome(slot, 0, 0, income);
                else if (["4_3", "5_3"].includes(role)) collectDistrictIncome(slot, 0, income);
                else collectDistrictIncome(slot, income, 0);
            },
            "abbat-income": (slot, cards) => {
                if (room.currentCharacter === "5_2") this.slotEventHandlers["mixed-income"](slot, cards, room.turnId);
            },
            "mixed-income": (slot, cards, turnId) => {
                if (turnId !== room.turnId || room.phase !== 2 || slot !== room.currentPlayer || !room.incomeAction
                    || state.players[slot].action === "magistrate-open") return;
                const city = room.playerDistricts[slot], role = room.currentCharacter;
                if (!setupConfig.canSplitIncome(city, role)) return;
                const income = setupConfig.getCharacterIncome(city, role);
                if (!Number.isSafeInteger(cards) || cards < 0 || cards > income) return;
                collectDistrictIncome(slot, income - cards, cards);
            },
            "build": (slot, cardInd) => {
                if (districtActionAllowed(slot) && state.players[slot].hand[cardInd]) {
                    const wasComplete = getDistrictsCount(slot) >= state.maxDistricts;
                    const wasBuilt = build(slot, cardInd);
                    if (wasBuilt[0]) wasBuilded(slot, wasBuilt[1], null, wasComplete)
                }
            },
            "build-mirror": (slot, cardInd, targetSlot, targetIndex) => {
                if (!districtActionAllowed(slot) || !state.players[slot].hand[cardInd]
                    || state.players[slot].hand[cardInd].type !== 'mirror_hall') return;
                const card = state.players[slot].hand[cardInd];
                const building = resolveMirrorBuilding(slot, card, targetSlot, targetIndex);
                if (!building) return;
                const wasComplete = getDistrictsCount(slot) >= state.maxDistricts;
                const result = build(slot, cardInd, {mirrorBuilding: building});
                if (result[0]) wasBuilded(slot, result[1], mirrorBuildEffect(slot, building, card), wasComplete);
            },
            "bandit-mark": (slot, turnId, operation, character) => {
                const player = state.players[slot];
                if (room.phase !== 2 || room.currentPlayer !== slot || room.currentCharacter !== "2_4"
                    || player.action !== "bandit-action" || turnId !== room.turnId || room.banditMarks.share
                    || !setupConfig.canBanditMark(room, character)) return;
                // Older snapshots can already have the first token on the table.
                const tribute = room.banditMarks.tribute || player.banditDraft;
                if (operation === "select") {
                    if (!tribute || character === player.banditDraft) {
                        if (tribute) delete player.banditDraft;
                        else player.banditDraft = character;
                        return sendStateSlot(slot);
                    }
                    if (tribute === character || !setupConfig.canBanditMark(room, tribute)) return;
                    room.banditMarks = {tribute, share: character};
                } else if (operation === "apply" && character === player.banditDraft) {
                    room.banditMarks = {tribute};
                } else return;
                delete player.banditDraft;
                state.banditRecipient = slot;
                recordAction("tribute", {roles: [room.banditMarks.tribute]});
                if (room.banditMarks.share) recordAction("share", {roles: [room.banditMarks.share]});
                player.action = null;
                pendingRoleEffects.push({type: "bandit-place"});
                update({sound: "bandit-place"});
                sendStateSlot(slot);
            },
            "puppeteer-swap": (slot, turnId, targets) => {
                if (room.phase !== 2 || slot !== room.currentPlayer || room.currentCharacter !== "1_4"
                    || turnId !== room.turnId || state.players[slot].action !== "puppeteer-action" || room.puppeteerMarks.length
                    || !Array.isArray(targets) || targets.length !== 2 || !targets.every(target => Number.isInteger(target)
                        && target !== slot && state.players[target]?.character.length === 1)) return;
                const [first, second] = targets;
                if (first === second) return;
                state.players[slot].puppeteerGuesses = [];
                room.puppeteerMarks = targets.map(target => ({slot: target}));
                exchangeCharacters(first, second);
                recordAction("puppeteer-swap", {first: participant(first), target: participant(second)});
                state.players[slot].action = "puppeteer-predict";
                pendingRoleEffects.push({type: "puppeteer-swap", slot, firstSlot: first, secondSlot: second});
                update({sound: "puppeteer-swap"});
                sendStateSlot(first);
                sendStateSlot(second);
                sendStateSlot(slot);
            },
            "puppeteer-guess": (slot, turnId, target, guess) => {
                if (room.phase !== 2 || room.currentPlayer !== slot || room.currentCharacter !== "1_4" || turnId !== room.turnId
                    || state.players[slot].action !== "puppeteer-predict" || guess === "1_4" || !room.characterInGame.includes(guess)) return;
                const mark = room.puppeteerMarks.find(mark => mark.slot === target);
                if (!mark || mark.predicted || state.players[target]?.character.length !== 1) return;
                const guesses = state.players[slot].puppeteerGuesses;
                guesses.push({slot: target, guess, gold: state.playersCount === 4 && !guesses.length ? 1 : 2});
                mark.predicted = true;
                recordAction("prediction", {target: participant(target)});
                if (room.puppeteerMarks.every(mark => mark.predicted)) state.players[slot].action = null;
                update();
                sendStateSlot(slot);
            },
            "kill-character": (slot, char) => {
                if (room.phase === 2 && state.players[slot].action === 'assassin-action' && room.characterInGame.indexOf(char) > 0) {
                    room.assassined = char;
                    // A later seat removal must not turn a chosen role into a discard.
                    state.assassinedWasDiscarded = state.characterRoles[char] == null;
                    recordAction("kill", {roles: [char]});
                    state.players[slot].action = null;
                    update({sound: "assasin"});
                    sendStateSlot(slot);
                }
            },
            "bewitch-character": (slot, char) => {
                if (room.phase === 2 && state.players[slot].action === 'witch-action' && room.characterInGame.indexOf(char) > 0) {
                    room.witched = char;
                    recordAction("bewitch", {roles: [char]});
                    room.witchedstate = 2;
                    state.players[slot].action = null;
                    update({sound: "witch"});
                    sendStateSlot(slot);
                }
            },
            "magistrate-character": (slot, charTrue, charFalse1, charFalse2) => {
                if (room.phase === 2 && state.players[slot].action === 'magistrate-action' &&
                    new Set([charTrue, charFalse1, charFalse2]).size === 3 &&
                    [charTrue, charFalse1, charFalse2].every(char => room.characterInGame.indexOf(char) > 0)) {
                    room.magistrated = [charTrue, charFalse1, charFalse2].sort((a, b) => room.characterInGame.indexOf(a) - room.characterInGame.indexOf(b));
                    recordAction("warrants", {roles: room.magistrated.slice()});
                    state.trueMagistrated = charTrue;
                    state.players[slot].trueMagistrated = charTrue;
                    state.players[slot].action = null;
                    update({sound: "magistrate"});
                    sendStateSlot(slot);
                }
            },
            "magistrate-open": (slot, ans) => {
                if (room.phase === 2 && slot === room.currentPlayer && state.characterRoles["1_3"] === slot
                    && state.players[slot]?.action === 'magistrate-open' && state.magistrateAction
                    && ['yes', 'no'].includes(ans)) {
                    const magistratedSlot = room.targetSlot;
                    if (!Number.isInteger(magistratedSlot) || magistratedSlot === slot || !state.players[magistratedSlot])
                        return;
                    const building = room.playerDistricts[magistratedSlot]?.at(-1);
                    if (ans === 'yes' && state.trueMagistrated === room.currentCharacter
                        && (!building || !setupConfig.canAddDistrict(room.playerDistricts[slot], building.type,
                            state.gameRules, {ignoreLimit: state.gameRules.magistrateOverLimit})))
                        return sendSlot(slot, "message", 'Вы не можете забрать эту постройку себе');
                    state.players[slot].action = null;
                    room.phase = 2;

                    let payingSlot = magistratedSlot;
                    let confiscation, confiscationAction;
                    const wasComplete = getDistrictsCount(slot) >= state.maxDistricts;
                    if (ans === 'yes' && state.trueMagistrated === room.currentCharacter) {
                        const move = cityCardMove(building, magistratedSlot, room.playerDistricts[magistratedSlot].length - 1,
                            {slot, index: room.playerDistricts[slot].length});
                        confiscation = {cityAction: {type: "confiscate", moves: [move]}};
                        const refund = gainGold(magistratedSlot, state.magistrateAction.cost);
                        confiscationAction = recordAction("confiscate", {roles: [room.currentCharacter], district: building.type}, "1_3", slot);
                        const construction = room.roleHistory[actingPortrait()]?.builds.at(-1);
                        if (construction) construction.refund = refund;
                        recordReceipt(magistratedSlot, actingPortrait(), "1_3", refund, 0);
                        state.alchemistCoins -= state.magistrateAction.cost;
                        if (building.type === "winery") building.wineAge = 0;
                        room.playerDistricts[slot].push(room.playerDistricts[magistratedSlot].pop());
                        room.magistrated = [];
                        room.trueMagistrated = state.trueMagistrated;

                        countPoints(magistratedSlot);
                        countPoints(room.currentPlayer);
                        payingSlot = slot;
                    }
                    room.magistrated.splice(room.magistrated.indexOf(room.currentCharacter), 1);
                    state.players[magistratedSlot].action = state.magistrateAction.action;
                    sendStateSlot(magistratedSlot);
                    sendStateSlot(room.currentPlayer);
                    room.currentPlayer = magistratedSlot;
                    state.firstBuilding = true;
                    room.targetSlot = null;
                    const complete = payingSlot === slot ? wasComplete : state.magistrateAction.wasComplete;
                    tax(payingSlot, getCityCompletePayload(payingSlot, complete, confiscation), confiscationAction);
                    restorePausedMainTimer(magistratedSlot);
                    update();
                }
            },
            "rob-character": (slot, char) => {
                if (room.phase === 2 && state.players[slot].action === 'thief-action' && room.characterInGame.indexOf(char) > 1 && ![room.assassined, room.witched].includes(char)) {
                    room.robbed = char;
                    recordAction("rob", {roles: [char]});
                    state.players[slot].action = null;
                    update({sound: "thief-abbat-imper"});
                    sendStateSlot(slot);
                }
            },
            "threat-character": (slot, charTrue, charFalse) => {
                if (room.phase === 2 && state.players[slot].action === 'blackmailer-action' && charTrue !== charFalse &&
                    room.characterInGame.indexOf(charTrue) > 1 && ![room.assassined, room.witched].includes(charTrue) &&
                    room.characterInGame.indexOf(charFalse) > 1 && ![room.assassined, room.witched].includes(charFalse)) {
                    room.blackmailed = [charTrue, charFalse].sort((a, b) => room.characterInGame.indexOf(a) - room.characterInGame.indexOf(b));
                    recordAction("threat", {roles: room.blackmailed.slice()});
                    state.trueBlackmailed = charTrue;
                    state.players[slot].trueBlackmailed = charTrue;
                    state.players[slot].action = null;
                    update({sound: "threat"});
                    sendStateSlot(slot);
                }
            },
            "blackmailed-response": (slot, ans) => {
                if (room.phase === 2 && state.players[slot].action === 'blackmailed-response' && ~['yes', 'no'].indexOf(ans)) {
                    state.players[slot].action = null;
                    const thief = room.witched === "2_2" ? "1_2" : "2_2";
                    const thiefSlot = state.characterRoles[thief];
                    let gold = 0;
                    if (ans === 'yes') {
                        gold = Math.floor(room.playerGold[slot] / 2);
                        room.blackmailed.splice(room.blackmailed.indexOf(room.currentCharacter), 1);
                        room.playerGold[slot] -= gold;
                        const received = gainGold(thiefSlot, gold);
                        recordAction("bribe", {roles: [room.currentCharacter], gold: received}, "2_2", thiefSlot);
                        recordReceipt(thiefSlot, thief, "2_2", received, 0);
                        if (slot !== thiefSlot) recordReceipt(slot, publicPortrait(slot), "2_2", -gold, 0);
                        countPoints(slot);
                        countPoints(thiefSlot);
                        startTurn();
                        restorePausedMainTimer(slot);
                        update();
                    } else {
                        blackmailRefusal(thiefSlot);
                        room.targetSlot = slot;
                        room.currentPlayer = thiefSlot;
                        state.players[thiefSlot].action = 'blackmailed-open';
                        startResponseTimer(thiefSlot, "blackmailed-open");
                        sendStateSlot(slot);
                        sendStateSlot(thiefSlot);
                        update();
                    }
                }
            },
            "blackmailed-open": (slot, ans) => {
                if (room.phase === 2 && state.players[slot].action === 'blackmailed-open' && ~['yes', 'no'].indexOf(ans)) {
                    state.players[slot].action = null;
                    const blackmailedSlot = state.characterRoles[room.currentCharacter];
                    const forceEnd = isForceEndAfterBlackmail(blackmailedSlot);
                    const refusal = blackmailRefusal(slot);
                    if (ans === 'yes') {
                        room.blackmailed.splice(room.blackmailed.indexOf(room.currentCharacter), 1);
                        if (state.trueBlackmailed === room.currentCharacter) {
                            const gold = room.playerGold[blackmailedSlot];
                            room.playerGold[blackmailedSlot] -= gold;
                            const received = gainGold(room.currentPlayer, gold);
                            const character = room.witched === "2_2" ? "1_2" : "2_2";
                            Object.assign(refusal, {type: "blackmail", gold: received});
                            if (slot !== blackmailedSlot) {
                                recordReceipt(slot, character, "2_2", received, 0);
                                recordReceipt(blackmailedSlot, room.currentCharacter, "2_2", -gold, 0);
                            }
                            pendingRoleEffects.push({type: "roses", slot, character});
                            room.blackmailed = [];
                            room.trueBlackmailed = state.trueBlackmailed;
                            countPoints(blackmailedSlot);
                            countPoints(room.currentPlayer);
                        }
                    } else {
                        room.blackmailed.splice(room.blackmailed.indexOf(room.currentCharacter), 1);
                    }
                    room.targetSlot = null;
                    sendStateSlot(blackmailedSlot);
                    sendStateSlot(room.currentPlayer);
                    room.currentPlayer = blackmailedSlot;
                    startTurn();
                    if (forceEnd) {
                        delete state.forceEndAfterBlackmail;
                        finishTurn(blackmailedSlot, true, true);
                    } else {
                        restorePausedMainTimer(blackmailedSlot);
                    }
                    update();
                }
            },
            "spy-choose-player": (slot, slot_d, districtType) => {
                if (room.phase === 2 && slot === room.currentPlayer && state.players[slot].action === 'spy-action'
                    && Number.isInteger(slot_d) && slot !== slot_d && room.playerHand[slot_d]
                    && [4, 5, 6, 8, 9].includes(districtType)) {
                    room.spyTarget = slot_d;
                    state.players[slot].action = 'spy-cards';
                    state.players[slot].chooseSource = null;
                    const targetHand = state.players[slot_d].hand;
                    state.players[slot].choose = targetHand;
                    state.players[slot_d].hand = [];
                    const spyedCardsCount = targetHand.reduce((acc, current) => {
                        if (current.kind === districtType)
                            acc++;
                        return acc;
                    }, 0);
                    const goldTaken = Math.min(room.playerGold[slot_d], spyedCardsCount);
                    room.playerGold[slot_d] -= goldTaken;
                    const gold = gainGold(slot, goldTaken);
                    const cards = drawIntoHand(slot, spyedCardsCount);
                    room.playerHand[slot_d] = state.players[slot_d].hand.length;
                    room.phase = 3;
                    room.targetSlot = slot_d;
                    recordRoleEffect("spy-look", slot);
                    recordAction("spy", {target: participant(slot_d), gold, cards});
                    // Keep the revealed portrait until its smoke clears, also on a fruitless inspection.
                    pendingReceipts.push({slot, character: actingPortrait(), role: "2_3", gold, cards});
                    update({sound: "mag-wisard-seer-spy-sci-imp"});
                    sendStateSlot(slot_d);
                    sendStateSlot(slot);
                }
            },
            "spy-cards-end": (slot) => {
                if (room.phase === 3 && state.players[slot].action === 'spy-cards') {
                    state.players[slot].action = null;
                    state.players[room.spyTarget].hand = state.players[slot].choose;
                    state.players[slot].choose = null;
                    state.players[slot].chooseSource = null;
                    room.phase = 2;
                    sendStateSlot(room.spyTarget);
                    room.playerHand[room.spyTarget] = state.players[room.spyTarget].hand.length;
                    room.spyTarget = null;
                    room.targetSlot = null;
                    sendStateSlot(slot);
                    update();
                }
            },
            "exchange-hand": (slot, slot_d, cardInds) => {
                if (room.phase !== 2 || room.currentPlayer !== slot || state.players[slot].action !== 'magician-action'
                    || !Number.isInteger(slot_d) || !state.players[slot_d]) return;
                const hand = state.players[slot].hand;
                const shareWithBandit = state.gameRules.banditShareOnMagicianExchange === true;
                if (slot_d === slot) {
                    if (!Array.isArray(cardInds) || !cardInds.length || new Set(cardInds).size !== cardInds.length
                        || !cardInds.every(i => Number.isInteger(i) && i >= 0 && hand[i])) return;
                    for (const index of [...cardInds].sort((a, b) => b - a)) dropCardHand(slot, index);
                    const drawn = drawCards(cardInds.length);
                    pendingReceipts.push({slot, character: actingPortrait(), role: "3_1", exchanged: drawn.length});
                    const cards = gainCards(slot, drawn, shareWithBandit);
                    recordAction("exchange", {sent: cardInds.length, cards});
                } else {
                    const ownCards = hand.splice(0);
                    const otherCards = state.players[slot_d].hand.splice(0);
                    const sent = gainCards(slot_d, ownCards, shareWithBandit);
                    const received = gainCards(slot, otherCards, shareWithBandit);
                    recordAction("swap", {target: participant(slot_d), sent, cards: received});
                    if (sent || received) pendingRoleEffects.push({type: "magician-swap", slot, character: actingPortrait(), targetSlot: slot_d, sent, received});
                    countPoints(slot_d);
                    sendStateSlot(slot_d);
                }
                state.players[slot].action = null;
                countPoints(slot);
                sendStateSlot(slot);
                update({sound: "mag-wisard-seer-spy-sci-imp"});
            },
            "collector-search": (slot, basis, turnId) => {
                const player = state.players[slot];
                if (turnId !== room.turnId || room.phase !== 2 || room.currentCharacter !== "7_4" || slot !== room.currentPlayer || waitToResponse()
                    || player.action !== "collector-search" || !["hand", "city", "special"].includes(basis)) return;
                const collection = basis === "hand" ? player.hand : basis === "city" ? room.playerDistricts[slot] : [];
                const drawn = utils.drawCollectorCards(state, collection, {specialOnly: basis === "special", random});
                const cards = gainCards(slot, drawn);
                recordAction("collect", {cards});
                player.action = null;
                countPoints(slot);
                update(cards ? {abilityGain: abilityGain(slot, 0, cards)} : undefined);
                sendStateSlot(slot);
            },
            "shaman-target": (slot, target, turnId) => {
                if (turnId !== room.turnId || room.phase !== 2 || room.currentCharacter !== "3_4" || slot !== room.currentPlayer || waitToResponse()
                    || state.players[slot].action !== "shaman-target" || !Number.isInteger(target)
                    || target === slot || !state.players[target]?.hand.length) return;
                room.targetSlot = target;
                room.phase = 3;
                const player = state.players[slot];
                player.action = "shaman-card";
                player.choose = state.players[target].hand.slice();
                recordRoleEffect("shaman-look", slot, target);
                update({sound: "shaman-look"});
                sendStateSlot(slot);
            },
            "shaman-card": (slot, cardIndex, turnId) => {
                if (!shamanChoosing(slot, "shaman-card", turnId) || !Number.isInteger(cardIndex)) return;
                const targetSlot = room.targetSlot, target = state.players[targetSlot], player = state.players[slot];
                if (!target.hand[cardIndex]) return;
                player.choose = [...target.hand.splice(cardIndex, 1), ...drawCards(3)];
                player.action = "shaman-return";
                room.playerHand[targetSlot] = target.hand.length;
                recordRoleEffect("shaman-take", slot, targetSlot);
                countPoints(targetSlot);
                update();
                sendStateSlot(targetSlot);
                sendStateSlot(slot);
            },
            "shaman-return": (slot, cardIndex, turnId) => {
                if (!shamanChoosing(slot, "shaman-return", turnId) || !Number.isInteger(cardIndex)) return;
                const player = state.players[slot];
                if (!player.choose[cardIndex]) return;
                returnShamanCard(cardIndex);
                if (!player.choose.length) finishShamanRow(slot);
                update();
                sendStateSlot(slot);
            },
            "shaman-keep": (slot, cardIndex, turnId) => {
                if (!shamanChoosing(slot, "shaman-keep", turnId) || !Number.isInteger(cardIndex)) return;
                const player = state.players[slot];
                if (!player.choose[cardIndex]) return;
                finishShamanRow(slot, cardIndex);
                update();
                sendStateSlot(slot);
            },
            "wizard-choose-player": (slot, slot_d) => {
                if (room.phase === 2 && slot === room.currentPlayer && state.players[slot].action === 'wizard-player-action'
                    && Number.isInteger(slot_d) && slot !== slot_d && state.players[slot_d]?.hand.length && state.wizardPlayer == null) {
                    room.phase = 3;
                    state.wizardPlayer = slot_d;
                    state.players[slot].action = 'wizard-card-action';
                    state.players[slot].chooseSource = null;
                    state.players[slot].choose = state.players[slot_d].hand;
                    room.targetSlot = slot_d;
                    recordRoleEffect("wizard-look", slot, slot_d);
                    sendStateSlot(slot);
                    update({sound: "mag-wisard-seer-spy-sci-imp"});
                }
            },
            "wizard-choose-card": (slot, cardInd) => {
                if (room.phase === 3 && slot === room.currentPlayer && Number.isInteger(cardInd)
                    && state.players[slot].action === 'wizard-card-action' && state.players[state.wizardPlayer]?.hand[cardInd]) {
                    const card = state.players[state.wizardPlayer].hand.splice(cardInd, 1)[0];
                    card.wizard = true;
                    state.players[slot].hand.push(card);
                    room.playerHand[slot] += 1;
                    room.playerHand[state.wizardPlayer] -= 1;
                    recordRoleEffect("wizard-take", slot, state.wizardPlayer);
                    recordReceipt(slot, actingPortrait(), "3_2", 0, 1);
                    recordReceipt(state.wizardPlayer, publicPortrait(state.wizardPlayer), "3_2", 0, -1);
                    room.phase = 2;
                    countPoints(slot);
                    countPoints(state.wizardPlayer);
                    const target = state.wizardPlayer;
                    state.wizardPlayer = null;
                    room.targetSlot = null;
                    state.players[slot].action = null;
                    state.players[slot].choose = null;
                    state.players[slot].chooseSource = null;
                    sendStateSlot(slot);
                    sendStateSlot(target);
                    update();
                }
            },
            "seer-action": (slot) => {
                if (room.phase === 2 && slot === room.currentPlayer && state.players[slot].action === 'seer-action'
                    && Object.keys(room.playerHand).some((player) => parseInt(player) !== slot && room.playerHand[player])) {
                    state.players[slot].action = 'seer-return';
                    room.seerReturnPlayers = [];
                    Object.keys(state.players).forEach((playerInd) => {
                        if (state.players[playerInd].hand.length && playerInd != slot) {
                            state.players[slot].hand.push(...state.players[playerInd].hand.splice(
                                Math.floor(random() * state.players[playerInd].hand.length), 1
                                )
                            );
                            room.playerHand[playerInd] = state.players[playerInd].hand.length;
                            room.seerReturnPlayers.push(+playerInd);
                            recordRoleEffect("seer-draw", slot, Number(playerInd));
                        }
                    });
                    room.seerReturnSlot = room.seerReturnPlayers[0];
                    room.playerHand[slot] = state.players[slot].hand.length;
                    update({sound: "mag-wisard-seer-spy-sci-imp"});
                    updateState();
                }
            },
            "seer-return": (slot, cardInd) => {
                if (room.phase === 2 && slot === room.currentPlayer && state.players[slot].action === 'seer-return'
                    && Number.isInteger(cardInd) && state.players[slot].hand[cardInd] && state.players[room.seerReturnSlot]) {
                    returnSeerCard(slot, cardInd);
                    if (!state.players[room.seerReturnSlot]) {
                        state.players[slot].action = null;
                        room.seerReturnSlot = null;
                        room.seerReturnPlayers = null;
                    }
                    update();
                    updateState();
                }
            },
            "emperor-crown": (slot, slot_d, res) => {
                if (room.phase === 2 && ['emperor-action', 'emperor-nores-action'].includes(state.players[slot].action)
                    && Number.isInteger(slot_d) && state.players[slot_d]
                    && slot !== slot_d && room.king !== slot_d && ~['coin', 'card'].indexOf(res)) {
                    const action = state.players[slot].action;
                    const character = action === "emperor-nores-action" ? "4_2" : actingPortrait();
                    let payment = null;
                    let soundPayload = null;
                    if (state.players[slot].action === 'emperor-action') {
                        if (res === 'coin' && room.playerGold[slot_d] > 0) {
                            recordReceipt(slot, character, "4_2", gainGold(slot, 1), 0);
                            room.playerGold[slot_d] -= 1;
                            payment = "coin";
                            soundPayload = {sound: "thief-abbat-imper"};
                        }
                        if (res === 'card' && state.players[slot_d].hand.length) {
                            let cardInd = Math.floor(random() * state.players[slot_d].hand.length);
                            state.players[slot].hand.push(...state.players[slot_d].hand.splice(cardInd, 1));
                            room.playerHand[slot] += 1;
                            room.playerHand[slot_d] -= 1;
                            recordReceipt(slot, character, "4_2", 0, 1);
                            payment = "card";
                            soundPayload = {sound: "mag-wisard-seer-spy-sci-imp"};
                            sendStateSlot(slot_d);
                        }
                    }
                    state.emperorAction = true;
                    recordAction("give-crown", {target: participant(slot_d), gold: Number(payment === "coin"),
                        cards: Number(payment === "card")}, "4_2", slot);
                    pendingRoleEffects.push({type: "emperor-crown", slot, character, fromSlot: room.king, targetSlot: slot_d, payment});
                    room.king = slot_d;
                    state.players[slot].action = null;
                    countPoints(slot);
                    countPoints(slot_d);
                    sendStateSlot(slot);
                    if (action === 'emperor-action') update(soundPayload);
                    else advanceAfterRound();
                }
            },
            "abbat-steal": (slot, slot_d) => {
                if (districtActionAllowed(slot) && state.players[slot].action === "abbat-action" && Number.isInteger(slot_d) && state.players[slot_d] && slot !== slot_d) {
                    const maxCoins = Math.max(...Object.values(room.playerGold));
                    if (room.playerGold[slot] === maxCoins || room.playerGold[slot_d] !== maxCoins) return;
                    const gold = gainGold(slot, 1);
                    room.playerGold[slot_d] -= 1;
                    recordReceipt(slot, actingPortrait(), "5_2", gold, 0, slot_d);
                    recordReceipt(slot_d, publicPortrait(slot_d), "5_2", -1, 0);
                    recordAction("alms", {target: participant(slot_d), gold});
                    state.players[slot].action = null;
                    countPoints(slot);
                    countPoints(slot_d);
                    sendStateSlot(slot);
                    update({sound: "thief-abbat-imper"});
                }
            },
            "cardinal-sell": (slot, buyerSlot, cardInd, sellCardInds, copySlot, copyIndex) => {
                if (!districtActionAllowed(slot) || state.players[slot].action !== 'cardinal-action'
                    || !Number.isInteger(buyerSlot) || buyerSlot === slot || !state.players[buyerSlot]
                    || !Number.isInteger(cardInd) || !Array.isArray(sellCardInds)
                    || new Set(sellCardInds).size !== sellCardInds.length) return;
                const hand = state.players[slot].hand, paymentCard = hand[cardInd];
                if (!paymentCard || !sellCardInds.every(index => Number.isInteger(index) && hand[index] && index !== cardInd)) return;
                const cost = getBuildCost(slot, paymentCard);
                if (cost - room.playerGold[slot] !== sellCardInds.length || !sellCardInds.length || sellCardInds.length > room.playerGold[buyerSlot]) return;
                const building = resolveMirrorBuilding(slot, paymentCard, copySlot, copyIndex);
                if (!building) return;
                const cardsToSell = sellCardInds.map(index => hand[index]);
                const wasComplete = getDistrictsCount(slot) >= state.maxDistricts;
                if (!build(slot, cardInd, {payment: cost - sellCardInds.length, mirrorBuilding: building})[0]) return;
                room.playerGold[buyerSlot] -= sellCardInds.length;
                const kept = gainCards(buyerSlot, cardsToSell.map(card => hand.splice(hand.indexOf(card), 1)[0]));
                recordReceipt(buyerSlot, publicPortrait(buyerSlot), "5_3", -sellCardInds.length, kept, slot);
                recordAction("sell", {target: participant(buyerSlot), sent: sellCardInds.length, gold: sellCardInds.length, district: building.type});
                room.playerHand[slot] = hand.length;
                state.players[slot].action = null;
                countPoints(buyerSlot); sendStateSlot(buyerSlot);
                wasBuilded(slot, cost, {sound: "kardinal", ...mirrorBuildEffect(slot, building, paymentCard)}, wasComplete);
            },
            "navigator-resources": (slot, res) => {
                if (room.phase === 2 && room.currentPlayer === slot && state.players[slot].action === 'navigator-action' && ['coins', 'card'].includes(res)) {
                    const gold = res === 'coins' ? gainGold(slot, 4) : 0;
                    const cards = res === 'card' ? drawIntoHand(slot, 4) : 0;
                    if (!gold && !cards) return;
                    recordAction("gain", {gold, cards});
                    state.players[slot].action = null;
                    countPoints(slot);
                    update({sound: res === "coins" ? "nav-coins" : "nav-cards", abilityGain: abilityGain(slot, gold, cards)});
                    sendStateSlot(slot);
                }
            },
            "scholar-action": (slot) => {
                if (room.phase === 2 && state.players[slot].action === 'scholar-action') {
                    const cardsToTake = drawCards(7);
                    if (!cardsToTake.length) {
                        state.players[slot].action = null;
                        update();
                        sendStateSlot(slot);
                        return;
                    }
                    state.players[slot].choose = cardsToTake;
                    state.players[slot].chooseSource = 'districtDeck';
                    room.phase = 3;
                    state.players[slot].action = 'scholar-response';
                    recordAction("study", {count: cardsToTake.length});
                    update({sound: "mag-wisard-seer-spy-sci-imp"});
                    sendStateSlot(slot);
                }
            },
            "scholar-response": (slot, cardInd) => {
                if (room.phase === 3 && slot === room.currentPlayer && state.players[slot].action === 'scholar-response'
                    && Number.isInteger(cardInd) && cardInd >= 0 && state.players[slot].choose?.[cardInd]) {
                    const cards = gainCards(slot, state.players[slot].choose.splice(cardInd, 1));
                    discardCards(state.players[slot].choose);
                    room.phase = 2;
                    state.players[slot].action = null;
                    state.players[slot].chooseSource = null;
                    countPoints(slot);
                    sendStateSlot(slot);
                    recordAction("keep", {cards});
                    update({abilityGain: abilityGain(slot, 0, cards)});
                }
            },
            "destroy": (slot, slot_d, cardInd) => {
                if (districtActionAllowed(slot) && state.players[slot].action === 'warlord-action'
                    && Number.isInteger(slot_d) && Number.isInteger(cardInd) && room.playerDistricts[slot_d]?.[cardInd]) {
                    const protection = rankEightProtection(slot_d) || setupConfig.getKeepProtection(room.playerDistricts[slot_d], cardInd);
                    if (protection) return sendSlot(slot, "message", protection);
                    if (getDistrictsCount(slot_d) >= state.maxDistricts)
                        return sendSlot(slot, "message", 'Вы не можете использовать способность на законченном городе');
                    const building = room.playerDistricts[slot_d][cardInd];
                    const cost = getDistrictCost(building) - 1 + setupConfig.getGreatWallCount(room.playerDistricts[slot_d]);
                    if (room.playerGold[slot] < cost)
                        return sendSlot(slot, "message", `Недостаточно монет (${room.playerGold[slot]}/${cost}).`);
                    state.players[slot].action = null;
                    room.playerGold[slot] -= cost;
                    const move = cityCardMove(building, slot_d, cardInd);
                    markRankEightAction(slot, slot_d, building, cost);
                    destroy(slot_d, cardInd);
                    countPoints(slot_d);
                    countPoints(slot);
                    update({sound: "warlord-destroy", cityAction: {type: "destroy", moves: [move]}});
                    sendStateSlot(slot);
                }
            },
            "restore-district": (slot, index, handIndex, revision, copySlot, copyIndex) => {
                if (!districtActionAllowed(slot) || room.currentCharacter !== "9_4" || state.players[slot].action !== "restorer-action"
                    || revision !== room.stateRevision || !Number.isInteger(index) || !Number.isInteger(handIndex)) return;
                const player = state.players[slot], city = room.playerDistricts[slot], incoming = player.hand[handIndex];
                const building = resolveMirrorBuilding(slot, incoming, copySlot, copyIndex);
                if (!building || setupConfig.getRestorationReason(city, index, incoming, state.gameRules, room.buildingBan, player.shamanForbiddenKind, building)) return;
                const wasComplete = getDistrictsCount(slot) >= state.maxDistricts;
                player.action = null;
                player.hand.splice(handIndex, 1);
                prepareNewBuilding(building, incoming);
                const [outgoing] = city.splice(index, 1, building);
                recordAction("restore", {district: outgoing.type, result: building.type});
                recordBuild(incoming, building, 0);
                const moves = [cityCardMove(outgoing, slot, index, {slot}), {instanceId: building.instanceId, to: {slot, index}}];
                returnDistrictToHand(slot, outgoing);
                if (room.ender === null && getDistrictsCount(slot) >= state.maxDistricts) room.ender = slot;
                countPoints(slot);
                update(getCityCompletePayload(slot, wasComplete, {cityAction: {type: "restore", moves}, ...mirrorBuildEffect(slot, building, incoming)}));
                sendStateSlot(slot);
            },
            "strategist-return": (slot, owner, index, revision) => {
                if (!districtActionAllowed(slot) || room.currentCharacter !== "8_4" || state.players[slot].action !== "strategist-action"
                    || revision !== room.stateRevision || !Number.isInteger(owner) || !state.players[owner] || !Number.isInteger(index)) return;
                const city = room.playerDistricts[owner];
                const target = setupConfig.getStrategistTarget(city, index, room.playerGold[slot], state.maxDistricts, rankEightProtection(owner));
                if (target.reason) return;
                state.players[slot].action = null;
                const [card] = city.splice(index, 1);
                const move = cityCardMove(card, owner, index, {slot: owner});
                markRankEightAction(slot, owner, card);
                returnDistrictToHand(owner, card);
                gainGold(owner, target.compensation);
                countPoints(owner);
                update({sound: "all8", cityAction: {type: "return", moves: [move]}});
                sendStateSlot(slot);
                if (slot !== owner) sendStateSlot(owner);
            },
            "exchange-districts": (slot, my_d, opp, opp_d) => {
                if (districtActionAllowed(slot) && state.players[slot].action === 'diplomat-action'
                    && Number.isInteger(opp) && slot !== opp && Number.isInteger(my_d) && Number.isInteger(opp_d)
                    && room.playerDistricts[slot]?.[my_d] && room.playerDistricts[opp]?.[opp_d]) {
                    const protection = rankEightProtection(opp) || setupConfig.getKeepProtection(room.playerDistricts[opp], opp_d)
                        || setupConfig.getKeepProtection(room.playerDistricts[slot], my_d);
                    if (protection) return sendSlot(slot, "message", protection);
                    if (!state.gameRules.diplomatCompleteCity && getDistrictsCount(opp) >= state.maxDistricts)
                        return sendSlot(slot, "message", 'Вы не можете использовать способность на законченном городе оппонента');
                    const my_building = room.playerDistricts[slot][my_d];
                    const opp_building = room.playerDistricts[opp][opp_d];
                    if (!setupConfig.canAddDistrict(room.playerDistricts[opp], my_building.type, state.gameRules, {removeIndex: opp_d}))
                        return sendSlot(slot, "message", 'Вы не можете отдать эту постройку оппоненту');
                    if (!setupConfig.canAddDistrict(room.playerDistricts[slot], opp_building.type, state.gameRules, {removeIndex: my_d}))
                        return sendSlot(slot, "message", 'Вы не можете забрать эту постройку себе');
                    const cost = Math.max(0, getDistrictCost(opp_building) + setupConfig.getGreatWallCount(room.playerDistricts[opp]) - getDistrictCost(my_building));
                    if (room.playerGold[slot] < cost)
                        return sendSlot(slot, "message", `Недостаточно монет (${room.playerGold[slot]}/${cost}).`);
                    const wasComplete = getDistrictsCount(slot) >= state.maxDistricts;
                    const opponentWasComplete = getDistrictsCount(opp) >= state.maxDistricts;
                    state.players[slot].action = null;
                    room.playerGold[slot] -= cost;
                    gainGold(opp, cost);
                    if (my_building.type === "winery") my_building.wineAge = 0;
                    if (opp_building.type === "winery") opp_building.wineAge = 0;
                    const moves = [
                        cityCardMove(my_building, slot, my_d, {slot: opp, index: opp_d}),
                        cityCardMove(opp_building, opp, opp_d, {slot, index: my_d})
                    ];
                    markRankEightAction(slot, opp, opp_building, cost, my_building);
                    room.playerDistricts[slot].splice(my_d, 1, opp_building);
                    room.playerDistricts[opp].splice(opp_d, 1, my_building);
                    if (room.ender === null) {
                        if (getDistrictsCount(slot) >= state.maxDistricts) room.ender = slot;
                        else if (getDistrictsCount(opp) >= state.maxDistricts) room.ender = opp;
                    }
                    countPoints(opp);
                    countPoints(slot);
                    update(getCityCompletePayload(slot, wasComplete,
                        getCityCompletePayload(opp, opponentWasComplete, {sound: "diplomat-exchange", cityAction: {type: "exchange", moves}})));
                    sendStateSlot(slot);
                }
            },
            "seize-district": (slot, slot_d, cardInd) => {
                if (districtActionAllowed(slot) && state.players[slot].action === 'marshal-action'
                    && Number.isInteger(slot_d) && slot !== slot_d && Number.isInteger(cardInd) && room.playerDistricts[slot_d]?.[cardInd]) {
                    const protection = rankEightProtection(slot_d) || setupConfig.getKeepProtection(room.playerDistricts[slot_d], cardInd);
                    if (protection) return sendSlot(slot, "message", protection);
                    if (getDistrictsCount(slot_d) >= state.maxDistricts)
                        return sendSlot(slot, "message", 'Вы не можете использовать способность на законченном городе');
                    const building = room.playerDistricts[slot_d][cardInd];
                    if (getDistrictCost(building) > 3)
                        return sendSlot(slot, "message", 'Вы не можете захватить постройку, которая стоит более 3 монет');
                    if (!setupConfig.canAddDistrict(room.playerDistricts[slot], building.type, state.gameRules))
                        return sendSlot(slot, "message", 'Вы не можете забрать эту постройку себе');
                    const cost = getDistrictCost(building) + setupConfig.getGreatWallCount(room.playerDistricts[slot_d]);
                    if (room.playerGold[slot] < cost)
                        return sendSlot(slot, "message", `Недостаточно монет (${room.playerGold[slot]}/${cost}).`);
                    const wasComplete = getDistrictsCount(slot) >= state.maxDistricts;
                    const move = cityCardMove(building, slot_d, cardInd, {slot, index: room.playerDistricts[slot].length});
                    markRankEightAction(slot, slot_d, building, cost);
                    room.playerDistricts[slot_d].splice(cardInd, 1);
                    if (building.type === "winery") building.wineAge = 0;
                    room.playerDistricts[slot].push(building);
                    state.players[slot].action = null;
                    room.playerGold[slot] -= cost;
                    gainGold(slot_d, cost);
                    if (room.ender === null && getDistrictsCount(slot) >= state.maxDistricts)
                        room.ender = slot;
                    countPoints(slot_d);
                    countPoints(slot);
                    update(getCityCompletePayload(slot, wasComplete, {sound: "marshal-seize", cityAction: {type: "seize", moves: [move]}}));
                    sendStateSlot(slot);
                }
            },
            "arsenal-destroy": (slot, targetSlot, cardInd, sourceIndex) => {
                const source = districtSource(slot, 'arsenal', sourceIndex, false);
                const target = (room.playerDistricts[targetSlot] || [])[cardInd];
                if (!districtActionAllowed(slot) || !source || !target || source === target || !Number.isInteger(targetSlot) || !Number.isInteger(cardInd)) return;
                if (getDistrictsCount(targetSlot) >= state.maxDistricts)
                    return sendSlot(slot, "message", 'Вы не можете использовать Оружейную на законченном городе');
                const moves = [cityCardMove(target, targetSlot, cardInd), cityCardMove(source, slot, room.playerDistricts[slot].indexOf(source))];
                recordDistrict("arsenal", {target: participant(targetSlot), result: target.type});
                destroy(targetSlot, cardInd);
                destroy(slot, room.playerDistricts[slot].indexOf(source));
                countPoints(targetSlot); countPoints(slot);
                updateConspiracies(); update({sound: "arsenal", cityAction: {type: "arsenal", moves}}); updateState();
            },
            "judicial-chamber-action": (slot, sourceIndex) => {
                const source = districtSource(slot, 'judicial_chamber', sourceIndex, false);
                if (!districtActionAllowed(slot) || !source || source.judicialUsed) return;
                source.judicialUsed = true;
                recordDistrict(source.type);
                state.pendingBuildingBans = state.pendingBuildingBans || [];
                state.pendingBuildingBans.push({ownerSlot: slot, sourceId: ensureCardId(source), round: room.roundNumber + 1});
                update(); sendStateSlot(slot);
            },
            "conspirators-house-action": (slot, sourceIndex, characterId) => {
                const source = districtSource(slot, 'conspirators_house', sourceIndex);
                if (!districtActionAllowed(slot) || !source || state.playersCount < 4 || !room.characterInGame.includes(characterId)) return;
                useDistrict(source);
                const sourceId = ensureCardId(source);
                const capacity = openDiscardCount() + 1;
                state.pendingConspiracies = (state.pendingConspiracies || []).filter(entry => entry.characterId !== characterId);
                state.pendingConspiracies.push({ownerSlot: slot, sourceId, characterId});
                recordDistrict(source.type);
                state.pendingConspiracies = state.pendingConspiracies.slice(-capacity);
                updateConspiracies(); update(); updateState();
            },
            "divination-tower-action": (slot, sourceIndex) => {
                const source = districtSource(slot, 'divination_tower', sourceIndex);
                if (!districtActionAllowed(slot) || !source || !state.districtDeck.length) return;
                useDistrict(source);
                const player = state.players[slot];
                player.peekResumeAction = player.action;
                player.action = 'district-peek';
                player.chooseSource = 'districtPeek';
                player.choose = JSON.parse(JSON.stringify(state.districtDeck.slice(0, 3)));
                recordDistrict(source.type, {count: player.choose.length});
                room.phase = 3;
                update(); sendStateSlot(slot);
            },
            "district-peek-close": (slot) => {
                if (room.phase !== 3 || slot !== room.currentPlayer || state.players[slot].action !== 'district-peek') return;
                closeDistrictPeek(slot);
                update(); sendStateSlot(slot);
            },
            "catacombs-action": (slot, sourceIndex) => {
                if (!districtActionAllowed(slot) || !Number.isInteger(sourceIndex)) return;
                const source = districtSource(slot, 'catacombs', sourceIndex);
                if (!source) return;
                const remaining = setupConfig.getCatacombsGold(source);
                if (remaining <= 0) return;
                useDistrict(source);
                source.catacombsGold = remaining - 1;
                recordDistrictEffect(slot, source, gainGold(slot, 1), 0);
                countPoints(slot); update();
            },
            "architects-workshop-action": (slot, sourceIndex) => {
                const source = districtSource(slot, 'architects_workshop', sourceIndex);
                if (!districtActionAllowed(slot) || !source || room.playerGold[slot] < 2) return;
                useDistrict(source);
                room.playerGold[slot] -= 2;
                state.players[slot].hand.forEach(discountCard);
                recordDistrictEffect(slot, source, -2, 0);
                countPoints(slot); update(); sendStateSlot(slot);
            },
            "forgery-action": (slot, sourceIndex) => {
                const source = districtSource(slot, 'forgery', sourceIndex);
                if (!districtActionAllowed(slot) || !source || room.playerGold[slot] < 2) return;
                useDistrict(source);
                const cards = drawIntoHand(slot, 3);
                room.playerGold[slot] -= 2;
                recordDistrictEffect(slot, source, -2, cards);
                room.forgeryAction = !!districtSource(slot, 'forgery');
                countPoints(slot); update(); sendStateSlot(slot);
            },
            "framework-action": (slot, cardInd, sourceIndex, revision, copySlot, copyIndex) => {
                const source = districtSource(slot, 'framework', sourceIndex, false);
                if (!districtActionAllowed(slot) || !source || (revision !== undefined && revision !== room.stateRevision)) return;
                const card = state.players[slot].hand[cardInd];
                const building = resolveMirrorBuilding(slot, card, copySlot, copyIndex);
                if (!building) return;
                const wasComplete = getDistrictsCount(slot) >= state.maxDistricts;
                const result = build(slot, cardInd, {sacrifice: {index: room.playerDistricts[slot].indexOf(source), effect: "framework"}, payment: 0, mirrorBuilding: building});
                if (result[0]) tax(slot, getCityCompletePayload(slot, wasComplete, mirrorBuildEffect(slot, building, card)));
            },
            "museum-action": (slot, cardInd, sourceIndex) => {
                const source = districtSource(slot, 'museum', sourceIndex);
                if (!Number.isInteger(cardInd) || !districtActionAllowed(slot) || !source || !state.players[slot].hand[cardInd]) return;
                useDistrict(source);
                source.exposition = source.exposition || [];
                const [exhibit] = state.players[slot].hand.splice(cardInd, 1);
                delete exhibit.wizard;
                source.exposition.push(exhibit);
                recordDistrictEffect(slot, source, 0, 0, {points: 1});
                room.playerHand[slot] = state.players[slot].hand.length;
                room.museumAction = !!districtSource(slot, 'museum');
                countPoints(slot); update(); sendStateSlot(slot);
            },
            "flea-market-action": (slot, cardInd, sourceIndex) => {
                if (!Number.isInteger(cardInd) || !Number.isInteger(sourceIndex)) return;
                const source = districtSource(slot, 'flea_market', sourceIndex);
                if (!districtActionAllowed(slot) || !source || !state.players[slot].hand[cardInd]) return;
                // Discard first: an empty deck must recycle this card along with the existing discard.
                dropCardHand(slot, cardInd);
                useDistrict(source);
                const exchanged = drawIntoHand(slot, 1);
                recordDistrictEffect(slot, source, 0, 0, {exchanged});
                countPoints(slot); update(); sendStateSlot(slot);
            },
            "laboratory-action": (slot, cardInd, sourceIndex) => {
                const source = districtSource(slot, 'laboratory', sourceIndex);
                if (!districtActionAllowed(slot) || !source || !state.players[slot].hand[cardInd]) return;
                useDistrict(source);
                delete state.players[slot].hand[cardInd].buildDiscount;
                dropCardHand(slot, cardInd);
                room.playerHand[slot] = state.players[slot].hand.length;
                recordDistrictEffect(slot, source, gainGold(slot, 2), -1);
                room.laboratoryAction = !!districtSource(slot, 'laboratory');
                countPoints(slot); update(); sendStateSlot(slot);
            },
            "build-necropolis": (slot, cardInd, handIndex) => {
                if (!districtActionAllowed(slot) || !Number.isInteger(cardInd) || !room.playerDistricts[slot][cardInd]) return;
                const index = handIndex === undefined ? state.players[slot].hand.findIndex(card => card.type === 'necropolis') : handIndex;
                if (!Number.isInteger(index) || !state.players[slot].hand[index] || state.players[slot].hand[index].type !== 'necropolis') return;
                const wasComplete = getDistrictsCount(slot) >= state.maxDistricts;
                const result = build(slot, index, {sacrifice: {index: cardInd, effect: "necropolis"}, payment: 0});
                if (result[0]) tax(slot, getCityCompletePayload(slot, wasComplete));
            },
            "build-den-of-thieves": (slot, cardIndexes, handIndex) => {
                if (!districtActionAllowed(slot) || !Array.isArray(cardIndexes) || new Set(cardIndexes).size !== cardIndexes.length) return;
                const hand = state.players[slot].hand;
                const index = handIndex === undefined ? hand.findIndex(card => card.type === 'den_of_thieves') : handIndex;
                const building = hand[index];
                if (!Number.isInteger(index) || !building || building.type !== 'den_of_thieves'
                    || !cardIndexes.every(cardIndex => Number.isInteger(cardIndex) && hand[cardIndex] && cardIndex !== index)) return;
                const maxCost = getBuildCost(slot, building);
                const paymentIndexes = cardIndexes.slice(0, maxCost);
                const cost = maxCost - paymentIndexes.length;
                if (room.playerGold[slot] < cost) return;
                const cardsToDrop = paymentIndexes.map(cardIndex => hand[cardIndex]);
                const wasComplete = getDistrictsCount(slot) >= state.maxDistricts;
                const result = build(slot, index, {payment: cost});
                if (!result[0]) return;
                for (const card of cardsToDrop) {
                    delete card.buildDiscount;
                    dropCardHand(slot, hand.indexOf(card));
                }
                room.playerHand[slot] = hand.length;
                if (cardsToDrop.length) recordDistrictEffect(slot, building, 0, -cardsToDrop.length);
                wasBuilded(slot, cost, null, wasComplete);
            },
            "beautify": (slot, slot_d, cardInd) => {
                if (districtActionAllowed(slot) && state.players[slot].action === 'artist-action' && state.players[slot].artistAction
                    && slot === slot_d && room.playerDistricts[slot][cardInd] && room.playerGold[slot]) {
                    const building = room.playerDistricts[slot][cardInd];
                    building.decoration = getDecorationCount(building) + 1;
                    recordAction("decorate", {district: building.type, gold: -1});
                    state.players[slot].artistAction -= 1;
                    room.playerGold[slot] -= 1;
                    countPoints(slot);
                    update({sound: "architect"});
                    sendStateSlot(slot);
                }
            },
            "end-turn": (slot) => {
                finishTurn(slot, false);
            }
        };
        this.updateConspiracies = updateConspiracies;
        this.updateBuildingBans = updateBuildingBans;
        this.refreshScoreDetails = (savedDetails, hasBonusRules = false) => {
            const finished = !!room.gameEndReason;
            const oldMonumentResult = finished && Object.values(room.playerDistricts).some(city =>
                Array.isArray(city) && city.some(card => card.type === "monument" && card.cost === 4));
            // Finished results belong to the rules used when the game ended.
            room.playerScoreDetails = finished ? {...savedDetails} : {};
            for (const [slot, player] of Object.entries(state.players)) {
                const city = room.playerDistricts[slot];
                if (room.playerScoreDetails[slot] || !Array.isArray(city) || !Array.isArray(player.hand)) continue;
                // Before the rule change, a four-gold Monument counted twice anywhere in the city.
                const historicSize = oldMonumentResult
                    ? city.length + countDistricts(slot, "monument") - countDistricts(slot, "catacombs")
                    : undefined;
                const recordedTotal = finished ? room.playerScore[slot] : undefined;
                countPoints(Number(slot), finished, historicSize);
                if (!Number.isFinite(recordedTotal)) continue;
                room.playerScore[slot] = recordedTotal;
                // Recover the old two points per Catacombs only if this
                // exactly accounts for the saved result with known bonuses
                if (room.gameEndReason === "completed" && hasBonusRules && state.scoreRulesVersion == null) {
                    const details = room.playerScoreDetails[slot];
                    const points = 2 * countDistricts(slot, "catacombs");
                    if (points && recordedTotal === details.total + points &&
                        !city.some(card => card.type === "catacombs" && card.catacombsGold != null)) {
                        details.bonuses.push({id: "catacombs", label: setupConfig.districts.catacombs.name, points});
                        details.total = recordedTotal;
                    }
                }
            }
        };
        this.clearTurnTimer = clearTurnTimer;
        this.restoreTurnTimer = restoreTurnTimer;
        this.giveShamanCard = index => {
            const slot = this.room.targetSlot, target = this.state.players[slot];
            const shaman = this.state.players[this.room.currentPlayer];
            const [card] = shaman.choose.splice(index, 1);
            target.hand.push(card);
            this.room.playerHand[slot] = target.hand.length;
            this.shamanGift = {slot, card};
            shaman.shamanReturned = card.type;
            const kind = setupConfig.getDistrictType(card);
            if (kind != null) target.shamanForbiddenKind = kind;
            else delete target.shamanForbiddenKind;
            shaman.action = "shaman-keep";
        };
        return {refreshRoom, startGame, endGame, currentTimerDecision, expireTimer, toggleTimersPause, retireEmptySlot};
    }

    function createSimulation(random) {
        const game = {};
        install.call(game, "v0", random);
        return game;
    }

    return {install, createSimulation, JSONSet, isResourceChoice};
}));

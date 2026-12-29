function init(wsServer, path) {
    // Only the local sandbox supplies this exact base class. Do not load
    // its tools on the site, in a tournament or with the test room stub
    const sandboxRoom = require.cache[require("node:path").resolve(__dirname, "../meme-police-sandbox/engine/room.js")];
    const local = sandboxRoom && sandboxRoom.exports.RoomState === wsServer.users.RoomState;
    const
        app = wsServer.app,
        registry = wsServer.users,
        rules = require("./public/rules"),
        utils = require('./utils'),
        {maskedRoom, publicId, resolveTarget, publicChatMessage} = require("./room-privacy"),
        {seatBot} = require("./bot/seats.cjs"),
        emotes = require("./public/emotes"),
        setupConfig = require("./public/setup"),
        normalizeTimerSettings = setupConfig.normalizeTimerSettings;

    registry.handleAppPage(path, `${__dirname}/public/app.html`);

    app.use("/citadels", wsServer.static(`${__dirname}/public`));

    // Expose the flat strategy modules, never the scheduler, tools or room adapter
    app.get("/citadels/utils.js", (req, res) => res.sendFile(__dirname + "/utils.js"));
    app.get("/citadels/bot/:file", (req, res, next) => {
        const {file} = req.params;
        if (!/^[a-z-]+\.mjs$/.test(file) || ["table.mjs", "server-strategy.mjs"].includes(file)) return next();
        res.type("application/javascript").sendFile(__dirname + "/bot/" + file);
    });

    app.get('/', (req, res) => {
        res.sendFile(__dirname + '/public/app.html');
    });

    function registeredId(catalog, key) {
        return catalog && Object.hasOwn(catalog, key) ? catalog[key]?.id ?? null : null;
    }

    function restoreDistrictIds(entry, ...fields) {
        for (const key of fields) {
            if (typeof entry?.[key] === "string") entry[key] = setupConfig.normalizeDistrictId(entry[key]);
        }
    }

    class GameState extends wsServer.users.RoomState {
        constructor(hostId, hostData, userRegistry, registry) {
            // Speculative rounds use a private random stream. Ordinary tables
            // resolve Math.random at draw time, including seeded match replays
            const random = registry.citadelsRandom ?? (() => Math.random());
            const gameId = registeredId(registry.games, "citadels");
            super(hostId, hostData, userRegistry, gameId, path);
            this.lastInteraction = new Date();
            const decision = (slot, event, args, apply) => this.localJournal
                ? this.localJournal.record(slot, event, args, apply) : apply();
            let botTable, loadingBots;
            const
                /* Only to those online in this room. A player who left keeps the seat, and the
                   game goes on without them (timers, other players' actions), but they are now
                   in another room on the same channel: anything sent here would land there and
                   replace their hand and character with this room's. */
                send = (target, event, data) => {
                    if (target == null)
                        return;
                    const online = target.forEach
                        ? new Set([...target].filter(user => room.onlinePlayers.has(user)))
                        : (room.onlinePlayers.has(target) ? target : null);
                    if (online == null) return;
                    if (room.namesHidden) {
                        if (event === "profile") return;
                        if (event === "chat-history") data = {chat: data.chat, messages: data.messages.map(publicChatMessage)};
                        if (event === "chat-message") data = {chat: data.chat, message: publicChatMessage(data.message)};
                        if (event === "state" || event === "emote") {
                            for (const viewer of typeof online === "string" ? [online] : online) {
                                const masked = event === "state" ? maskedRoom(data, viewer, state.playerAliases)
                                    : {...data, user: publicId(state.playerAliases, viewer, data.user)};
                                userRegistry.send(viewer, event, masked);
                            }
                            return;
                        }
                    }
                    userRegistry.send(online, event, data);
                },
                publish = (publicRoom, administrative) => {
                    if (room.phase) botTable?.receive(null, "state", publicRoom, administrative);
                    send(room.onlinePlayers, "state", publicRoom);
                },
                sendGameSetup = (target) => send(target, "game-setup", room.gameSetup || null),
                sendSlot = (slot, event, data) => {
                    send(room.playerSlots[slot], event, data);
                },
                sendState = (user) => {
                    const slot = room.playerSlots.indexOf(user);
                    const player = state.players[slot];
                    const index = this.shamanGiftIndex(slot);
                    const data = index >= 0 ? {...player, shamanGiftIndex: index} : player || {};
                    if (room.botIds.includes(user)) botTable?.receive(user, "player-state", data);
                    else send(user, "player-state", data);
                },
                updateState = () => [...room.onlinePlayers, ...room.botIds].forEach(sendState),
                sendStateSlot = (slot) => sendState(room.playerSlots[slot]),
                connectBots = (ids = room.botIds) => {
                    if (!room.phase || !ids.length) return;
                    if (!botTable) {
                        // Load the AI only in rooms that use it. Re-read the active
                        // seats after import in case a bot left during loading.
                        loadingBots ??= import("./bot/table.mjs").then(({createBotTable}) => {
                            botTable = createBotTable({
                                room, state, send,
                                allowed: event => event !== "send-emote" && Object.hasOwn(this.slotEventHandlers, event),
                                dispatch: (slot, event, args) => {
                                    this.lastInteraction = new Date();
                                    decision(slot, event, args, () => this.slotEventHandlers[event](slot, ...args));
                                }
                            });
                            connectBots();
                        }).catch(error => {
                            loadingBots = null;
                            console.error("Citadels: cannot initialize bots", error);
                            send(room.hostId, "message", "Не удалось подключить ботов. Можно освободить их места через меню имени.");
                        });
                        return;
                    }
                    const {gameSetup, ...publicRoom} = room;
                    // Old saves may predate game-setup. Use public defaults for
                    // unknown deck counts, never inspect the actual piles.
                    const setup = gameSetup || {...setupConfig.getDefaultSetup(Object.keys(room.playerCharacter).length),
                        characters: room.characterInGame};
                    for (const id of ids) {
                        botTable.connect(id);
                        botTable.receive(id, "game-setup", setup);
                        botTable.receive(id, "state", publicRoom);
                        sendState(id);
                    }
                },
                removePlayer = (playerId) => {
                    if (room.botIds.includes(playerId)) {
                        botTable?.disconnect(playerId);
                        room.botIds.splice(room.botIds.indexOf(playerId), 1);
                        room.playerSlots[room.playerSlots.indexOf(playerId)] = null;
                        delete room.playerNames[playerId];
                    } else if (room.spectators.has(playerId)) {
                        this.emit("user-kicked", playerId);
                        room.spectators.delete(playerId);
                    } else if (room.playerSlots.includes(playerId)) {
                        room.playerSlots[room.playerSlots.indexOf(playerId)] = null;
                        if (room.onlinePlayers.has(playerId)) {
                            room.spectators.add(playerId);
                            sendState(playerId);
                        }
                    }
                },
                userJoin = (data) => {
                    const user = data.userId;
                    if (room.botIds.includes(user)) return;
                    if (!room.playerSlots.includes(user))
                        room.spectators.add(user);
                    room.onlinePlayers.add(user);
                    room.playerNames[user] = data.userName.substr && data.userName.substr(0, 60);
                    sendGameSetup(user);
                    update();
                    sendState(user);
                },
                userLeft = (user) => {
                    room.onlinePlayers.delete(user);
                    if (room.spectators.has(user))
                        delete room.playerNames[user];
                    room.spectators.delete(user);
                    update();
                },
                userEvent = (user, event, data) => {
                    this.lastInteraction = new Date();
                    try {
                        if (this.userEventHandlers[event])
                            this.userEventHandlers[event](user, ...data);
                        else if (this.slotEventHandlers[event] && ~room.playerSlots.indexOf(user)) {
                            const slot = room.playerSlots.indexOf(user);
                            decision(slot, event, data, () => this.slotEventHandlers[event](slot, ...data));
                        }
                    } catch (error) {
                        console.error(error);
                        registry.log(error.message);
                    }
                };

            // Common engine events (login, chat, room settings) must use the same privacy boundary
            this.send = send;
            this.updatePublicState = (target = room.onlinePlayers) => {
                const {gameSetup, ...publicRoom} = room;
                send(target, "state", publicRoom);
            };
            this.userJoin = userJoin;
            this.userLeft = userLeft;
            this.userEvent = (user, event, args) => {
                if (room.namesHidden && event === "get-profile") return;
                if (!room.botIds.includes(user)) userEvent(user, event, args);
            };
            this.restoreBots = () => {
                botTable?.clear();
                connectBots();
            };

            const {refreshRoom: update, startGame, endGame, currentTimerDecision, expireTimer, toggleTimersPause, retireEmptySlot}
                = rules.install.call(this, hostId, random, {
                    publish, sendGameSetup, sendSlot, sendStateSlot, updateState, decision,
                    onStart: () => {
                        this.localJournal?.start();
                        connectBots();
                    },
                    onEnd: () => botTable?.clear(),
                    onWin: user => {
                        const userData = {user, room};
                        const wins = registeredId(registry.achievements, "win100Citadels");
                        const games = registeredId(registry.achievements, "winGames");
                        if (wins != null) registry.authUsers.processAchievement(userData, wins);
                        if (games != null && gameId != null) registry.authUsers.processAchievement(userData, games, {game: gameId});
                    }
                });
            const {room, state} = this;
            if (local) this.localJournal = require("./bot/tools/local-journal.cjs").createJournal(this);
            this.slotEventHandlers["send-emote"] = (slot, id) => {
                const user = room.playerSlots[slot];
                if (!room.phase || !state.players[slot] || !room.onlinePlayers.has(user) || !emotes.isEmote(id)) return;
                send(room.onlinePlayers, "emote", {slot, user, id});
            };
            this.userEventHandlers = {
                ...this.eventHandlers,
                "bot-answer": (user, id, event, args) => botTable?.answer(user, id, event, args),
                "bot-recover": (user, id) => botTable?.recover(user, id),
                "start-game": (user, characters, districts, presetSelected, timerSettings, basicCounts, options) => {
                    let setup;
                    try {
                        if (user !== room.hostId)
                            throw new Error("Начать игру может только владелец комнаты.");
                        if (room.phase !== 0)
                            throw new Error("Игра уже началась.");
                        if (options !== undefined && (!options || typeof options !== "object" || Array.isArray(options)
                            || Object.keys(options).some(key => !["starting", "rules", "creatorMode", "backgroundId"].includes(key))))
                            throw new Error("Неверные параметры начала партии.");
                        if (options && Object.prototype.hasOwnProperty.call(options, "creatorMode")
                            && typeof options.creatorMode !== "boolean")
                            throw new Error("Режим творца: ожидается логическое значение.");
                        if (options && options.creatorMode)
                            throw new Error("Выключите режим творца перед началом партии.");
                        setup = setupConfig.normalizeSetup({
                            format: setupConfig.FORMAT,
                            version: setupConfig.VERSION,
                            districts: {basic: setupConfig.normalizeBasicCounts(basicCounts), unique: setupConfig.normalizeUniqueDistricts(districts)},
                            characters,
                            starting: options && options.starting,
                            rules: options && options.rules,
                            // Old clients used the server's timer defaults and clamping.
                            timer: basicCounts === undefined ? normalizeTimerSettings(timerSettings) : timerSettings,
                            metadata: {presetId: typeof presetSelected === "string" ? presetSelected : null}
                        });
                        const errors = setupConfig.getStartErrors(setup, room.playerSlots.filter(user => user !== null).length);
                        if (errors.length)
                            throw new Error(errors.join("\n"));
                    } catch (error) {
                        send(user, basicCounts === undefined ? "message" : "setup-error", error.message);
                        return;
                    }
                    room.characterInGame = setup.characters;
                    room.presetSelected = setup.metadata.presetId;
                    startGame(setup, setupConfig.normalizeBackgroundId(options && options.backgroundId));
                },
                "abort-game": (user) => {
                    if (user === room.hostId && room.phase !== 0)
                        decision(room.playerSlots.indexOf(user), "abort-game", [], () => endGame("aborted"));
                },
                "set-names-hidden": (user, hidden) => {
                    if (user !== room.hostId || !room.phase || typeof hidden !== "boolean" || hidden === room.namesHidden) return;
                    room.namesHidden = hidden;
                    state.playerAliases = hidden ? {} : null;
                    update();
                },
                "toggle-lock": (user) => {
                    if (user !== room.hostId) return;
                    room.teamsLocked = !room.teamsLocked;
                    update();
                },
                "toggle-timers-pause": (user) => {
                    if (user === room.hostId)
                        toggleTimersPause();
                },
                "add-bot": (user, slot, revision) => {
                    if (user !== room.hostId) return;
                    if (room.phase === 0) {
                        if (slot !== undefined || revision !== undefined) return;
                        slot = room.playerSlots.indexOf(null);
                    } else if (!Number.isSafeInteger(revision) || revision !== room.stateRevision ||
                        !Number.isInteger(slot) || !state.players[slot] || !Array.isArray(room.playerCharacter[slot])) return;
                    if (slot < 0 || slot >= room.playerSlots.length || room.playerSlots[slot] !== null) return;
                    seatBot(room, state, slot);
                    update();
                    this.localJournal?.join();
                    connectBots([room.playerSlots[slot]]);
                },
                "remove-bot": user => {
                    if (user !== room.hostId || room.phase !== 0 || !room.botIds.length) return;
                    removePlayer(room.botIds.at(-1));
                    update();
                },
                "skip-empty-turn": (user, slot, revision) => {
                    if (user !== room.hostId || !Number.isInteger(slot) || slot !== room.currentPlayer
                        || room.playerSlots[slot] !== null || !Number.isSafeInteger(revision) || revision !== room.stateRevision)
                        return;
                    const timer = currentTimerDecision();
                    if (timer) decision(slot, "skip-empty-turn", [], () => expireTimer(timer));
                },
                "remove-empty-slot": (user, slot, revision) => {
                    if (user !== room.hostId || !Number.isSafeInteger(revision) || revision !== room.stateRevision
                        || !setupConfig.canShowSlotRemoval(room, slot) || setupConfig.getSlotRemovalBlock(room, slot)) return;
                    decision(slot, "remove-empty-slot", [], () => retireEmptySlot(slot));
                },
                "players-join": (user, slot) => {
                    if (!room.teamsLocked && Number.isInteger(slot) && room.playerSlots[slot] === null
                        && (room.phase === 0 || (state.players[slot] && Array.isArray(room.playerCharacter[slot])))) {
                        if (~room.playerSlots.indexOf(user))
                            room.playerSlots[room.playerSlots.indexOf(user)] = null;
                        room.playerSlots[slot] = user;
                        state.players[slot] = state.players[slot] || {};
                        room.spectators.delete(user);
                        update();
                        this.localJournal?.join();
                        sendState(user)
                    }
                },
                "spectators-join": (user) => {
                    if (!room.teamsLocked && ~room.playerSlots.indexOf(user)) {
                        room.playerSlots[room.playerSlots.indexOf(user)] = null;
                        room.spectators.add(user);
                        update();
                        sendState(user);
                    }
                },
                "remove-player": (user, id) => {
                    if (room.hostId !== user) return;
                    const playerId = resolveTarget(state.playerAliases, id);
                    if (!playerId) return;
                    removePlayer(playerId);
                    update();
                },
                "give-host": (user, id) => {
                    if (room.hostId !== user) return;
                    const playerId = resolveTarget(state.playerAliases, id);
                    if (!playerId || room.botIds.includes(playerId)
                        || !(room.playerSlots.includes(playerId) || room.spectators.has(playerId))) return;
                    if (!setupConfig.canReceiveHost(room, playerId))
                        return send(user, "message", "В партии с ботами передать права хоста можно только участнику в сети");
                    room.hostId = playerId;
                    this.emit("host-changed", user, playerId);
                    update();
                },
            };
        }

        getPlayerCount() {
            return Object.keys(this.room.playerNames).length - this.room.botIds.length;
        }

        getActivePlayerCount() {
            return this.room.onlinePlayers.size;
        }

        getLastInteraction() {
            return this.lastInteraction;
        }

        // Only the recipient sees the current position. The card itself carries no marker into other hands or cities.
        shamanGiftIndex(slot) {
            return this.shamanGift && this.shamanGift.slot === slot
                ? this.state.players[slot].hand.indexOf(this.shamanGift.card) : -1;
        }

        getSnapshot() {
            const gift = this.shamanGift;
            const index = gift ? this.shamanGiftIndex(gift.slot) : -1;
            return {
                room: this.room,
                state: index >= 0 ? {...this.state, shamanGiftPosition: {slot: gift.slot, index}} : this.state
            };
        }

        restoreRoleHistory() {
            const {roleHistory, roundNumber, rankEightAction, puppeteerMarks, playerSlots, playerCharacter} = this.room;
            restoreDistrictIds(rankEightAction, "district", "offeredDistrict");
            if (rankEightAction && !roleHistory[rankEightAction.role]) {
                const {actor, actorSlot, role, byWitch} = rankEightAction;
                roleHistory[role] = {round: roundNumber, actor, actorSlot, byWitch, actions: [], builds: [], districts: [], rankEight: rankEightAction};
            }
            // Old rooms stored the Witch's actions on the borrowed token. Only use public identities.
            for (const [role, history] of Object.entries(roleHistory)) {
                history.districts = history.districts.filter(entry => !entry.doubleIncome);
                restoreDistrictIds(history.rankEight, "district", "offeredDistrict");
                for (const build of history.builds) restoreDistrictIds(build, "district");
                for (const entry of history.districts) restoreDistrictIds(entry, "district", "result");
                for (const action of history.actions) {
                    restoreDistrictIds(action, "district", "result");
                    if (action.type === "collect") delete action.basis;
                }
                if (!history.byWitch) continue;
                const {round, actor, actorSlot, actions, builds, districts, rankEight} = history;
                const resource = actions.find(action => action.type === "resource");
                const owner = resource?.target;
                const seat = owner?.slot ?? (round === roundNumber
                    ? playerSlots.findIndex((_, index) => playerCharacter[index]?.includes(role)) : -1);
                if (seat >= 0) {
                    roleHistory[role] = {round, actorSlot: seat, actor: owner ? owner.user : playerSlots[seat], stolen: true,
                        actions: resource ? [{type: "resource", gold: resource.gold, cards: resource.cards}] : [], builds: [], districts: []};
                } else delete roleHistory[role];
                if (!roleHistory["1_2"] && round === roundNumber) {
                    roleHistory["1_2"] = {round, actor, actorSlot, actions: [{type: "bewitch", roles: [role]}], builds: [], districts: []};
                }
                const witch = roleHistory["1_2"];
                if (witch?.round !== round) continue;
                witch.actions.push(...actions.filter(action => !["resource", "crown"].includes(action.type)));
                witch.builds.push(...builds);
                witch.districts.push(...districts.filter(entry => !["gold_mine", "library", "observatory", "theater"].includes(entry.district)));
                if (rankEight) witch.rankEight = rankEight;
            }
            const puppet = roleHistory["1_4"];
            if (puppet?.round === roundNumber) {
                for (const {slot, predicted, guess} of puppeteerMarks) {
                    if (predicted && !guess && !puppet.actions.some(a => a.type === "prediction" && a.target.slot === slot))
                        puppet.actions.push({type: "prediction", target: {slot, user: playerSlots[slot]}});
                }
            }
        }

        setSnapshot(snapshot) {
            Object.assign(this.room, snapshot.room);
            // Never publish private inspection data from an older room
            for (const key of ["testMode", "demoView", "canToggleDemoView", "demoPaused"])
                delete this.room[key];
            this.room.botIds = snapshot.room.botIds || [];
            const {shamanGiftPosition, ...savedState} = snapshot.state;
            Object.assign(this.state, savedState);
            const giftCard = shamanGiftPosition && this.state.players[shamanGiftPosition.slot]?.hand[shamanGiftPosition.index];
            this.shamanGift = giftCard ? {slot: shamanGiftPosition.slot, card: giftCard} : null;
            // Older snapshots kept only the type. During the Shaman's own turn the gift is still last in the recipient's hand.
            if (!shamanGiftPosition && this.room.phase !== 0 && this.room.currentCharacter === "3_4") {
                for (const [slot, player] of Object.entries(this.state.players)) {
                    const last = player.hand?.at(-1);
                    if (last && player.shamanReceived === last.type)
                        this.shamanGift = {slot: Number(slot), card: last};
                }
            }
            const chooser = this.state.players[this.room.currentPlayer];
            // JSON snapshots cannot preserve the shared draft offer. A
            // snapshot saved during discard may already contain a stale list
            if (this.room.phase === 1 && ["choose", "discard"].includes(chooser?.action))
                chooser.choose = this.state.characterDeck;
            // Early snapshots did not tag deck choices. A resource draw
            // preserves the current role action, even under the Witch
            if (this.room.phase === 3 && this.room.targetSlot == null && chooser?.chooseSource == null &&
                Array.isArray(chooser?.choose) && chooser.choose.length &&
                (chooser.action === "scholar-response" || this.room.tookResource && rules.isResourceChoice(chooser)))
                chooser.chooseSource = "districtDeck";
            // Previous rooms kept the first click as an index in the full row until the second click
            if (this.room.phase === 3 && this.room.currentCharacter === "3_4" && chooser?.action === "shaman-keep"
                && this.state.players[this.room.targetSlot] && Number.isInteger(chooser.shamanReturnIndex)
                && chooser.choose?.[chooser.shamanReturnIndex]) {
                this.giveShamanCard(chooser.shamanReturnIndex);
                delete chooser.shamanReturnIndex;
            }
            for (const player of Object.values(this.state.players))
                restoreDistrictIds(player, "shamanReceived", "shamanReturned");
            for (const move of this.state.localJournal?.hidden || [])
                restoreDistrictIds(move, "selected");
            this.room.winnerPlayer = snapshot.room.winnerPlayer ?? null;
            this.room.winnerPlayers = snapshot.room.winnerPlayers ?? (this.room.winnerPlayer == null ? [] : [this.room.winnerPlayer]);
            this.room.gameEndReason = setupConfig.getGameEndReason(snapshot.room);
            this.state.districtDiscard = snapshot.state.districtDiscard || [];
            this.state.gameRules = setupConfig.normalizeRules(snapshot.state.gameRules || (snapshot.room.gameSetup && snapshot.room.gameSetup.rules));
            this.room.namesHidden = !!this.room.phase && (snapshot.room.namesHidden ?? this.state.gameRules.hidePlayerNames);
            this.state.playerAliases = this.room.namesHidden ? savedState.playerAliases || {} : null;
            this.state.randomDiscards = snapshot.state.randomDiscards || [];
            this.state.previousRandomDiscards = snapshot.state.previousRandomDiscards || [];
            this.room.roundNumber = snapshot.room.roundNumber ?? (this.room.phase ? 1 : 0);
            this.room.turnId = snapshot.room.turnId ?? 0;
            this.room.puppeteerMarks = snapshot.room.puppeteerMarks || [];
            // Older predictions followed the role from its original seat to the other player.
            const marks = this.room.puppeteerMarks;
            const puppeteer = this.state.players[this.state.characterRoles?.["1_4"]];
            if (marks.length === 2 && !marks.some(mark => mark.predicted) && puppeteer?.puppeteerGuesses?.length === 2) {
                const otherSeat = slot => marks.find(mark => mark.slot !== slot).slot;
                this.room.puppeteerMarks = marks.map(mark => ({...mark, slot: otherSeat(mark.slot), predicted: true}));
                puppeteer.puppeteerGuesses = puppeteer.puppeteerGuesses.map(entry => ({...entry, slot: otherSeat(entry.slot)}));
            }
            puppeteer?.puppeteerGuesses?.forEach((prediction, index) => {
                prediction.gold ??= this.state.playersCount === 4 && index === 0 ? 1 : 2;
            });
            this.room.rankEightAction = snapshot.room.rankEightAction ?? null;
            this.room.roleHistory = snapshot.room.roleHistory || {};
            this.room.skippedRoles = snapshot.room.skippedRoles || {};
            for (const role of this.room.characterFace || []) delete this.room.skippedRoles[role];
            this.restoreRoleHistory();
            // Former ransom tokens were indistinguishable and saved in rank order.
            const oldBanditMarks = Array.isArray(snapshot.room.banditMarks);
            this.room.banditMarks = oldBanditMarks ? {} : snapshot.room.banditMarks || {};
            this.room.banditShareSlot = snapshot.room.banditShareSlot ?? null;
            this.state.banditRecipient = oldBanditMarks ? null : snapshot.state.banditRecipient ?? null;
            if (oldBanditMarks && snapshot.room.banditMarks.length && [2, 3].includes(this.room.phase)
                && this.room.currentCharacter === "2_4") {
                const player = this.state.players[this.room.currentPlayer];
                if (player?.action === "magistrate-open" && this.state.magistrateAction)
                    this.state.magistrateAction.action = "bandit-action";
                else if (player?.action === "district-peek") player.peekResumeAction = "bandit-action";
                else if (player && player.action == null) player.action = "bandit-action";
            }
            // Previous versions could leave the resource step open after a forced handoff.
            const currentAction = this.state.players[this.room.currentPlayer]?.action;
            if (this.room.phase === 2 && ((this.room.witchedstate === 1 && this.room.witched === this.room.currentCharacter)
                || currentAction === "blackmailed-open" || currentAction === "blackmailed-response"))
                this.room.tookResource = true;
            if (snapshot.room.turnId === undefined && [2, 3].includes(this.room.phase)) {
                const legacyActions = {laboratory: "laboratoryAction", forgery: "forgeryAction", museum: "museumAction"};
                const city = this.room.playerDistricts[this.room.currentPlayer] || [];
                for (const [type, flag] of Object.entries(legacyActions)) {
                    const source = city.find(card => card.type === type);
                    if (source && snapshot.room[flag] === false)
                        source.actionsUsed = {...source.actionsUsed, [type]: this.room.turnId};
                }
            }
            this.state.lastAgedRound = snapshot.state.lastAgedRound ?? Math.max(0, this.room.roundNumber - 1);
            this.state.pendingConspiracies = snapshot.state.pendingConspiracies || [];
            this.state.pendingBuildingBans = [...(snapshot.state.pendingBuildingBans || [])];
            const round = this.room.roundNumber;
            // Older snapshots recorded the ban round without identifying its Chamber.
            for (const [banRound, enabled] of [[round, snapshot.room.buildingBan], [round + 1, snapshot.room.nextRoundBuildingBan]]) {
                if ((enabled ?? (snapshot.state.buildingBanRound === banRound)) && !this.state.pendingBuildingBans.some(entry => entry.round === banRound))
                    this.state.pendingBuildingBans.push({round: banRound});
            }
            this.state.draftOrder = snapshot.state.draftOrder || [...new Set(Object.values(this.state.characterRoles).map(Number))];
            this.state.theaterQueue = snapshot.state.theaterQueue || [];
            this.state.theaterCursor = snapshot.state.theaterCursor ?? 0;
            this.room.theaterAction = snapshot.room.theaterAction || null;
            if (this.room.phase === 1.5 && !snapshot.state.theaterQueue) {
                // Legacy snapshots contain a single pending exchange, without a queue.
                const ownerSlot = this.room.currentPlayer;
                const sourceIndex = (this.room.playerDistricts[ownerSlot] || []).findIndex(card => card.type === "theater");
                this.state.theaterQueue = sourceIndex < 0 ? [] : [{ownerSlot, sourceIndex}];
                this.state.theaterCursor = 0;
                this.room.theaterAction = sourceIndex < 0 ? null : {sourceIndex, position: 1, total: 1};
            }
            this.state.turnStartCitySize = snapshot.state.turnStartCitySize
                ?? setupConfig.getCityDistrictCount(this.room.playerDistricts[this.room.currentPlayer] || []);
            this.state.nextDistrictId = Number.isSafeInteger(snapshot.state.nextDistrictId) ? snapshot.state.nextDistrictId : 0;
            const savedCards = [
                ...Object.values(this.room.playerDistricts).flat(),
                ...Object.values(this.state.players).flatMap(player => player.hand || []),
                ...Object.values(this.state.players).flatMap(player => player.choose || []),
                ...this.state.districtDeck, ...this.state.districtDiscard
            ];
            const seenCards = new Set();
            const previousCosts = {monument: 4, architects_workshop: 4, divination_tower: 4};
            for (const card of savedCards) {
                if (!card || typeof card !== "object" || seenCards.has(card)) continue;
                seenCards.add(card);
                restoreDistrictIds(card, "type");
                if (this.room.phase !== 0 && Object.hasOwn(previousCosts, card.type) && card.cost === previousCosts[card.type])
                    card.cost = setupConfig.districts[card.type].cost;
                const match = /^district-(\d+)$/.exec(card.instanceId);
                if (match && Number.isSafeInteger(Number(match[1])))
                    this.state.nextDistrictId = Math.max(this.state.nextDistrictId, Number(match[1]));
                if (Array.isArray(card.exposition)) {
                    // Older snapshots may retain a Wizard hand privilege on a Museum exhibit.
                    for (const exhibit of card.exposition) delete exhibit.wizard;
                    savedCards.push(...card.exposition);
                }
            }
            // Older saves may contain recycled cards with play effects and IDs counted above
            this.state.districtDeck.forEach(utils.clearDistrictPlayState);
            this.state.districtDiscard.forEach(utils.clearDistrictPlayState);
            this.updateConspiracies();
            this.updateBuildingBans();
            this.room.gameSetup = snapshot.room.gameSetup
                ? setupConfig.normalizeSetup(snapshot.room.gameSetup, {restoreSnapshot: true}) : undefined;
            this.room.backgroundId = setupConfig.normalizeBackgroundId(snapshot.room.backgroundId);
            // Old server-side form drafts are no longer shared or persisted.
            for (const key of ["setupDraft", "setupDraftAutomatic", "setupDraftInvalid", "setupDraftPreserveCharacters"])
                delete this.room[key];
            this.room.districtDeckCount = this.state.districtDeck.length;
            this.room.districtDiscardCount = this.state.districtDiscard.length;
            this.room.citySize = this.state.maxDistricts;
            const savedRules = snapshot.state.gameRules ?? snapshot.room.gameSetup?.rules;
            this.refreshScoreDetails(snapshot.room.playerScoreDetails, !!savedRules?.bonuses);
            this.room.onlinePlayers = new rules.JSONSet();
            this.room.spectators = new rules.JSONSet();
            this.room.onlinePlayers.clear();
            this.localJournal?.start(true);
            if (this.restoreTurnTimer)
                this.restoreTurnTimer();
            this.restoreBots();
        }
    }

    registry.createRoomManager(path, GameState);
}

module.exports = init;

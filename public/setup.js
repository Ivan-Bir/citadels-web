(function (root, factory) {
    if (typeof module === "object" && module.exports)
        module.exports = factory();
    else
        root.CitadelsSetup = factory();
}(typeof self !== "undefined" ? self : this, function () {
    "use strict";

    const districts = {

        manor: {name: "Поместье", type: 4, cost: 3, quantity: 5},
        castle: {name: "Замок", type: 4, cost: 4, quantity: 4},
        palace: {name: "Дворец", type: 4, cost: 5, quantity: 3},

        tavern: {name: "Таверна", type: 6, cost: 1, quantity: 5},
        market: {name: "Рынок", type: 6, cost: 2, quantity: 4},
        trading_post: {name: "Лавка", type: 6, cost: 2, quantity: 3},
        docks: {name: "Доки", type: 6, cost: 3, quantity: 3},
        harbor: {name: "Гавань", type: 6, cost: 4, quantity: 3},
        town_hall: {name: "Ратуша", type: 6, cost: 5, quantity: 2},

        temple: {name: "Храм", type: 5, cost: 1, quantity: 3},
        church: {name: "Церковь", type: 5, cost: 2, quantity: 3},
        monastery: {name: "Монастырь", type: 5, cost: 3, quantity: 3},
        cathedral: {name: "Собор", type: 5, cost: 5, quantity: 2},

        watchtower: {name: "Дозорная башня", type: 8, cost: 1, quantity: 3},
        prison: {name: "Тюрьма", type: 8, cost: 2, quantity: 3},
        barracks: {name: "Казармы", type: 8, cost: 3, quantity: 3},
        fortress: {name: "Крепость", type: 8, cost: 5, quantity: 2},

        secret_vault: {name: "Тайное убежище", type: 9, cost: 0, quantity: 1},
        stable: {name: "Конюшня", type: 9, cost: 2, quantity: 1},
        haunted_quarter: {name: "Квартал призраков", type: 9, cost: 3, quantity: 1},
        keep: {name: "Форт", type: 9, cost: 3, quantity: 1},
        memorial: {name: "Статуя", type: 9, cost: 3, quantity: 1},
        framework: {name: "Строительные леса", type: 9, cost: 3, quantity: 1},
        arsenal: {name: "Оружейная", type: 9, cost: 3, quantity: 1},
        observatory: {name: "Обсерватория", type: 9, cost: 4, quantity: 1},
        poor_house: {name: "Богадельня", type: 9, cost: 4, quantity: 1,
            description: "Если в конце вашего хода у вас нет золота, получите 1 золотой (всего не более 4 золотых)"},
        monument: {name: "Монумент", type: 9, cost: 5, quantity: 1,
            description: "Считается за 2 квартала, если слева построено меньше 4-х кварталов"},
        basilica: {name: "Базилика", type: 9, cost: 4, quantity: 1},
        museum: {name: "Музей", type: 9, cost: 4, quantity: 1},
        quarry: {name: "Каменоломня", type: 9, cost: 4, quantity: 1},
        ivory_tower: {name: "Башня из слоновой кости", type: 9, cost: 5, quantity: 1},
        well_of_wishes: {name: "Колодец желаний", type: 9, cost: 5, quantity: 1},
        factory: {name: "Фабрика", type: 9, cost: 5, quantity: 1},
        map_room: {name: "Зал картографии", type: 9, cost: 5, quantity: 1},
        capitol: {name: "Капитолий", type: 9, cost: 5, quantity: 1},
        necropolis: {name: "Некрополь", type: 9, cost: 5, quantity: 1},
        imperial_treasury: {name: "Имперская казна", type: 9, cost: 5, quantity: 1},
        forgery: {name: "Кузница", type: 9, cost: 5, quantity: 1},
        laboratory: {name: "Лаборатория", type: 9, cost: 6, quantity: 1},
        school_of_magic: {name: "Школа магии", type: 9, cost: 6, quantity: 1},
        den_of_thieves: {name: "Воровское логово", type: 9, cost: 6, quantity: 1},
        theater: {name: "Театр", type: 9, cost: 6, quantity: 1},
        dragon_gate: {name: "Драконьи врата", type: 9, cost: 6, quantity: 1},
        park: {name: "Парк", type: 9, cost: 6, quantity: 1},
        great_wall: {name: "Великая стена", type: 9, cost: 6, quantity: 1},
        library: {name: "Библиотека", type: 9, cost: 6, quantity: 1},
        gold_mine: {name: "Золотая шахта", type: 9, cost: 6, quantity: 1},

        stone_bridge: {name: "Каменный мост", type: 0, cost: 3, quantity: 0,
            description: "Не имеет типа квартала. В конце игры получите 2 дополнительных очка.",
            image: "/citadels/cards/stone_bridge.jpg", fullCardImage: true},
        catacombs: {name: "Катакомбы", type: 9, cost: 2, quantity: 1,
            description: "Один раз в ход получите 1 золотой (всего не более 3). Не учитывается в счет кварталов для строительства города",
            image: "/citadels/cards/catacombs.jpg", fullCardImage: true},
        architects_workshop: {name: "Мастерская зодчих", type: 9, cost: 5, quantity: 1,
            description: "Раз в ход за 2 золотых снизьте плату за строительство всех карт вашей руки на 1 до конца игры",
            image: "/citadels/cards/architects_workshop.jpg", fullCardImage: true},
        winery: {name: "Винодельня", type: 9, cost: 3, quantity: 1,
            description: "После 5 завершений раунда даёт 3 дополнительных очка",
            image: "/citadels/cards/winery.jpg", fullCardImage: true},
        mirror_hall: {name: "Зеркальный чертог", type: 9, cost: 6, quantity: 1,
            description: "Становится точной копией уже построенного квартала",
            image: "/citadels/cards/mirror_hall.jpg", fullCardImage: true},
        conspirators_house: {name: "Дом заговорщиков", type: 9, cost: 6, quantity: 1,
            description: "Раз в ход тайно выберите персонажа для сброса в следующем раунде",
            image: "/citadels/cards/conspirators_house.jpg", fullCardImage: true},
        divination_tower: {name: "Башня прорицателя", type: 9, cost: 3, quantity: 1,
            description: "Один раз в ход посмотрите 3 верхние карты колоды",
            image: "/citadels/cards/divination_tower.jpg", fullCardImage: true},
        artisans_court: {name: "Ремесленный двор", type: 9, cost: 4, quantity: 1,
            description: "В конце хода получите 1 золотой, если размер вашего города не увеличился",
            image: "/citadels/cards/artisans_court.jpg", fullCardImage: true},
        judicial_chamber: {name: "Судейская палата", type: 9, cost: 3, quantity: 1,
            description: "Один раз запретите всем игрокам строительство на следующий раунд. Если до начала этого раунда Палату разрушат, её запрет отменяется.",
            image: "/citadels/cards/judicial_chamber.jpg", fullCardImage: true},
        seminary: {name: "Семинария", type: 5, cost: 4, quantity: 0, description: "",
            image: "/citadels/cards/seminary.jpg", fullCardImage: true},
        sloboda: {name: "Слобода", type: 4, cost: 6, quantity: 0,
            description: "Даёт +1 ресурс при получении дохода за дворянские кварталы",
            image: "/citadels/cards/sloboda.jpg", fullCardImage: true},
        exchange: {name: "Биржа", type: 6, cost: 6, quantity: 0,
            description: "Даёт +1 ресурс при получении дохода за торговые кварталы",
            image: "/citadels/cards/exchange.jpg", fullCardImage: true},
        papal_residence: {name: "Папская резиденция", type: 5, cost: 6, quantity: 0,
            description: "Даёт +1 ресурс при получении дохода за кварталы духовенства",
            image: "/citadels/cards/papal_residence.jpg", fullCardImage: true},
        citadel: {name: "Цитадель", type: 8, cost: 6, quantity: 0,
            description: "Даёт +1 ресурс при получении дохода за воинские кварталы",
            image: "/citadels/cards/citadel.jpg", fullCardImage: true},
        flea_market: {name: "Барахолка", type: 9, cost: 2, quantity: 1,
            description: "Раз в свой ход можете сбросить 1 карту из руки, чтобы взять 1 карту из колоды.",
            image: "/citadels/cards/flea_market.jpg", fullCardImage: true},
        // Сохраняем исходный ID для сетапов и снимков партий
        masons_guild: {name: "Фонтан удачи", type: 9, cost: 5, quantity: 1,
            description: "В конце вашего хода снижает стоимость постройки случайного квартала в руке на 1 золотой до конца игры",
            image: "/citadels/cards/fountain_of_fortune.jpg", fullCardImage: true},
        old_chest: {name: "Старый сундук", type: 9, cost: 1, quantity: 1,
            description: "При разрушении этого квартала его владелец получает 3 золотых.",
            image: "/citadels/cards/old_chest.jpg", fullCardImage: true},
        philharmonic: {name: "Филармония", type: 9, cost: 6, quantity: 1,
            description: "Вы можете получать доход за кварталы своего цвета золотом и картами в любом сочетании",
            image: "/citadels/cards/philharmonic.jpg", fullCardImage: true}
    };

    const FORMAT = "citadels-setup";
    const VERSION = 2;
    const MAX_COPIES = 99;
    const MAX_FILE_SIZE = 65536;
    const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
    // Presentation preferences stay outside the importable/exportable game setup.
    const backgrounds = Object.freeze({
        standard: {name: "Стандартный", image: "/citadels/bg.jpg", thumbnail: "/citadels/backgrounds/standard-thumb.webp"},
        royal: {name: "Королевская гавань", image: "/citadels/backgrounds/royal.webp", thumbnail: "/citadels/backgrounds/royal-thumb.webp"},
        waterfront: {name: "Ночной порт", image: "/citadels/backgrounds/waterfront.webp", thumbnail: "/citadels/backgrounds/waterfront-thumb.webp"},
        waterfall_ring: {name: "Кольцо водопадов", image: "/citadels/backgrounds/waterfall-ring.webp", thumbnail: "/citadels/backgrounds/waterfall-ring-thumb.webp"},
        island: {name: "Островной замок", image: "/citadels/backgrounds/island.webp", thumbnail: "/citadels/backgrounds/island-thumb.webp"},
        northwatch: {name: "Северный дозор", image: "/citadels/backgrounds/northwatch.webp", thumbnail: "/citadels/backgrounds/northwatch-thumb.webp"},
        camelot: {name: "Ярмарка в Камелоте", image: "/citadels/backgrounds/camelot.webp", thumbnail: "/citadels/backgrounds/camelot-thumb.webp"},
        gdansk: {name: "Огни Гданьска", image: "/citadels/backgrounds/gdansk.webp", thumbnail: "/citadels/backgrounds/gdansk-thumb.webp"},
        grand_square: {name: "Ратушная площадь", image: "/citadels/backgrounds/grand-square.webp", thumbnail: "/citadels/backgrounds/grand-square-thumb.webp"},
        castle_gate: {name: "Ворота крепости", image: "/citadels/backgrounds/castle-gate.webp", thumbnail: "/citadels/backgrounds/castle-gate-thumb.webp"}
    });
    function normalizeBackgroundId(value) {
        return typeof value === "string" && own(backgrounds, value) ? value : "standard";
    }

    function createBackgroundStore(getStorage, userId) {
        const keyFor = roomId => typeof userId === "string" && userId.length
            && typeof roomId === "string" && roomId.length
            ? "citadels:background:v1:" + encodeURIComponent(userId) + ":" + encodeURIComponent(roomId) : null;
        return {
            read(roomId) {
                const key = keyFor(roomId);
                if (!key) return "standard";
                try { return normalizeBackgroundId(getStorage().getItem(key)); }
                catch (error) { return "standard"; }
            },
            write(roomId, value) {
                const key = keyFor(roomId);
                if (!key) return false;
                try {
                    getStorage().setItem(key, normalizeBackgroundId(value));
                    return true;
                } catch (error) { return false; }
            }
        };
    }
    const isObject = value => value !== null && Object.prototype.toString.call(value) === "[object Object]";
    const basicIds = Object.keys(districts).filter(id => districts[id].type !== 9);
    const uniqueIds = Object.keys(districts).filter(id => districts[id].type === 9);
    const groups = [
        {type: 4, name: "Дворянские"},
        {type: 5, name: "Церковные"},
        {type: 6, name: "Торговые"},
        {type: 8, name: "Воинские"},
        {type: 0, name: "Без типа"}
    ];
    const timerPresets = {
        short: {name: "Быстрая", characterDurationMs: 50000, mainDurationMs: 40000, responseDurationMs: 15000},
        normal: {name: "Обычная", characterDurationMs: 70000, mainDurationMs: 60000, responseDurationMs: 18000},
        long: {name: "Длинная", characterDurationMs: 150000, mainDurationMs: 150000, responseDurationMs: 40000}
    };
    const timerLimits = {
        characterDurationMs: {min: 30000, max: 240000},
        mainDurationMs: {min: 30000, max: 180000},
        responseDurationMs: {min: 10000, max: 60000}
    };
    // Saved games retain durations accepted before the setup editor limits were reduced.
    const snapshotTimerLimits = {
        characterDurationMs: {min: 30000, max: 900000},
        mainDurationMs: {min: 30000, max: 600000},
        responseDurationMs: {min: 10000, max: 120000}
    };

    function assertObject(value, label) {
        if (!isObject(value))
            throw new Error(label + ": ожидается объект.");
    }

    function assertKeys(value, allowed, label) {
        const unknown = Object.keys(value).find(key => !allowed.includes(key));
        if (unknown !== undefined)
            throw new Error(label + ": неизвестное поле «" + unknown + "».");
    }

    function getDefaultBasicCounts() {
        const counts = {};
        basicIds.forEach(id => counts[id] = districts[id].quantity);
        return counts;
    }

    // Omitted argument means the legacy default. An explicit map is a complete
    // deck definition: omitted IDs are zero, including cards added in the future.
    function normalizeBasicCounts(value) {
        if (value === undefined)
            return getDefaultBasicCounts();
        return normalizeDistrictCounts(value, basicIds, "Базовая колода", true);
    }

    function normalizeDistrictCounts(value, ids, label, keepZeros) {
        assertObject(value, label);
        assertKeys(value, ids, label);
        const result = {};
        ids.forEach(id => {
            const count = own(value, id) ? value[id] : 0;
            if (!Number.isInteger(count) || count < 0 || count > MAX_COPIES)
                throw new Error(districts[id].name + ": укажите целое количество от 0 до " + MAX_COPIES + ".");
            if (keepZeros || count > 0) result[id] = count;
        });
        return result;
    }

    const legacyPhilharmonicId = "money_changers";
    function normalizeDistrictId(id) {
        return id === legacyPhilharmonicId ? "philharmonic" : id;
    }

    function normalizeUniqueDistricts(value, players) {
        // Version-one packs, built-in presets and older start-game clients use one ID per name.
        if (Array.isArray(value)) {
            value = Array.from(value, normalizeDistrictId);
            if (value.some(id => typeof id !== "string" || !uniqueIds.includes(id)))
                throw new Error("Особые кварталы: неизвестная карта или неверный список.");
            if (new Set(value).size !== value.length)
                throw new Error("Особые кварталы не должны повторяться в списке.");
            value = Object.fromEntries(value.map(id => [id, 1]));
        } else if (isObject(value) && own(value, legacyPhilharmonicId)) {
            if (own(value, "philharmonic")) throw new Error("Филармония указана дважды");
            const {[legacyPhilharmonicId]: count, ...others} = value;
            value = {...others, philharmonic: count};
        }
        const counts = normalizeDistrictCounts(value, uniqueIds, "Особые кварталы", false);
        if (players !== undefined) {
            const errors = getDistrictPlayerErrors(counts, players);
            if (errors.length) throw new Error(errors.join("\n"));
        }
        return counts;
    }

    function getDistrictPlayerErrors(value, players) {
        if (players >= 4) return [];
        const restricted = {theater: "Театр", conspirators_house: "Дом заговорщиков"};
        return Object.keys(restricted).filter(id => value[id] > 0)
            .map(id => restricted[id] + " доступен только при 4–8 игроках.");
    }
    const characterVariants = [1, 2, 3, 4];
    const characterNames = {
        "1_1": "Ассасин", "1_2": "Ведьма", "1_3": "Магистрат", "1_4": "Кукловод",
        "2_1": "Вор", "2_2": "Шантажистка", "2_3": "Шпион", "2_4": "Разбойница",
        "3_1": "Маг", "3_2": "Волшебник", "3_3": "Провидица", "3_4": "Шаман",
        "4_1": "Король", "4_2": "Император", "4_3": "Патриций", "4_4": "Визирь",
        "5_1": "Епископ", "5_2": "Аббат", "5_3": "Кардинал", "5_4": "Патриарх",
        "6_1": "Торговка", "6_2": "Алхимик", "6_3": "Лавочник", "6_4": "Процентщица",
        "7_1": "Зодчий", "7_2": "Навигатор", "7_3": "Учёный", "7_4": "Коллекционер",
        "8_1": "Кондотьер", "8_2": "Дипломат", "8_3": "Маршал", "8_4": "Стратег",
        "9_1": "Скульптор", "9_2": "Королева", "9_3": "Мытарь", "9_4": "Реставратор"
    };
    const characterRequirements = {
        "1_4": {name: characterNames["1_4"], players: 4},
        "4_2": {name: characterNames["4_2"], players: 3},
        "9_1": {name: characterNames["9_1"], players: 3},
        "9_2": {name: characterNames["9_2"], players: 5},
        "9_3": {name: characterNames["9_3"], players: 3},
        "9_4": {name: characterNames["9_4"], players: 3}
    };

    function getCharacterPlayerErrors(value, players) {
        const errors = [];
        value.forEach(id => {
            const requirement = characterRequirements[id];
            if (requirement && players < requirement.players)
                errors.push("Для персонажа «" + requirement.name + "» нужно минимум " + requirement.players + " игроков. Сейчас: " + players + ".");
        });
        if ([3, 8].includes(players) && value.length !== 9)
            errors.push("Для " + players + " игроков нужен персонаж ранга 9.");
        return errors;
    }

    function normalizeCharacters(value, players) {
        if (!Array.isArray(value) || ![8, 9].includes(value.length) || Array.from(value).some((id, index) => {
            return typeof id !== "string" || !own(characterNames, id) || Number(id[0]) !== index + 1;
        }))
            throw new Error("Выберите по одному персонажу каждого ранга в порядке от 1 до 8 или 9.");
        if (players !== undefined) {
            const errors = getCharacterPlayerErrors(value, players);
            if (errors.length) throw new Error(errors.join("\n"));
        }
        return value.slice();
    }

    // Preserve the server's legacy defaults/clamping for old socket clients
    // and saved rooms. File imports use strict validation instead.
    function normalizeTimerSettings(value, strict, limits = timerLimits) {
        const settings = value || {};
        if (strict) {
            assertObject(value, "Таймер");
            assertKeys(value, ["enabled", "preset"].concat(Object.keys(limits)), "Таймер");
            if (typeof settings.enabled !== "boolean" || !(settings.preset === "custom" || own(timerPresets, settings.preset)))
                throw new Error("Таймер: неверное включение или пресет.");
            Object.keys(limits).forEach(key => {
                const duration = settings[key], limit = limits[key];
                if (!Number.isInteger(duration) || (duration !== 0 && (duration < limit.min || duration > limit.max)))
                    throw new Error("Таймер: " + key + " должен быть 0 или целым числом от " + limit.min + " до " + limit.max + " мс.");
            });
        }
        const preset = settings.preset === "custom" || own(timerPresets, settings.preset) ? settings.preset : "normal";
        const defaults = timerPresets[preset] || timerPresets.normal;
        const result = {enabled: settings.enabled !== false, preset};
        Object.keys(limits).forEach(key => {
            const limit = limits[key];
            const duration = Math.floor(Number(settings[key] !== undefined ? settings[key] : defaults[key]) || 0);
            result[key] = duration ? Math.min(limit.max, Math.max(limit.min, duration)) : 0;
        });
        result.enabled = result.enabled && Object.keys(limits).some(key => result[key] > 0);
        return result;
    }

    function normalizeStarting(value = {}) {
        assertObject(value, "Стартовые ресурсы");
        assertKeys(value, ["handSize", "minUnique", "gold", "exactUnique", "balanced", "firstCrownReduction"], "Стартовые ресурсы");
        const result = Object.assign({handSize: 4, minUnique: 0, gold: 2, exactUnique: false, balanced: false}, value);
        const labels = {handSize: "Карт на старте", minUnique: "Минимум особых кварталов", gold: "Стартовое золото"};
        Object.keys(labels).forEach(key => {
            if (!Number.isSafeInteger(result[key]) || result[key] < 0)
                throw new Error(labels[key] + ": укажите целое неотрицательное число.");
        });
        if (typeof result.exactUnique !== "boolean")
            throw new Error("Фиксированное число особых кварталов: ожидается логическое значение.");
        if (typeof result.balanced !== "boolean")
            throw new Error("Равномерная раздача: ожидается логическое значение.");
        if (result.minUnique > result.handSize)
            throw new Error("Минимум особых кварталов не может превышать размер стартовой руки.");
        const reduction = own(value, "firstCrownReduction") ? value.firstCrownReduction : {};
        assertObject(reduction, "Уменьшение ресурсов первой короны");
        assertKeys(reduction, ["cards", "gold"], "Уменьшение ресурсов первой короны");
        result.firstCrownReduction = Object.assign({cards: 0, gold: 0}, reduction);
        ["cards", "gold"].forEach(key => {
            if (!Number.isSafeInteger(result.firstCrownReduction[key]) || result.firstCrownReduction[key] < 0)
                throw new Error("Уменьшение ресурсов первой короны: укажите целое неотрицательное число.");
        });
        if (result.firstCrownReduction.cards > result.handSize)
            throw new Error("Уменьшение карт первой короны не может превышать стартовую руку.");
        if (result.firstCrownReduction.gold > result.gold)
            throw new Error("Уменьшение золота первой короны не может превышать стартовое золото.");
        if (result.minUnique > result.handSize - result.firstCrownReduction.cards)
            throw new Error("Минимум особых кварталов не может превышать стартовую руку первого владельца короны после уменьшения.");
        return result;
    }

    const resourceDefaults = {resourceGold: 2, resourceCards: 2};
    function normalizeRules(value = {}) {
        assertObject(value, "Правила партии");
        assertKeys(value, ["citySize", "resourceGold", "resourceCards", "bonuses", "preventRepeatedRandomDiscard", "preventRoyalDiscard",
            "predictableDiscard", "hidePlayerNames", "duplicateLimit", "diplomatCompleteCity", "magistrateOverLimit", "banditShareOnMagicianExchange"], "Правила партии");
        const citySize = own(value, "citySize") ? value.citySize : null;
        if (citySize !== null && (!Number.isInteger(citySize) || citySize < 2 || citySize > 10))
            throw new Error("Размер завершённого города: укажите целое число от 2 до 10.");
        const resourceGold = own(value, "resourceGold") ? value.resourceGold : resourceDefaults.resourceGold;
        const resourceCards = own(value, "resourceCards") ? value.resourceCards : resourceDefaults.resourceCards;
        if (!Number.isSafeInteger(resourceGold) || resourceGold < 1)
            throw new Error("Монеты при получении ресурса: укажите целое положительное число.");
        if (!Number.isSafeInteger(resourceCards) || resourceCards < 1)
            throw new Error("Карты на выбор при получении ресурса: укажите целое положительное число.");
        const suppliedBonuses = own(value, "bonuses") ? value.bonuses : {};
        assertObject(suppliedBonuses, "Бонусные очки");
        assertKeys(suppliedBonuses, ["firstCity", "otherCities", "allColors"], "Бонусные очки");
        const bonuses = Object.assign({firstCity: 4, otherCities: 2, allColors: 3}, suppliedBonuses);
        Object.keys(bonuses).forEach(key => {
            if (!Number.isSafeInteger(bonuses[key]) || bonuses[key] < 0)
                throw new Error("Бонусные очки: укажите целое неотрицательное число.");
        });
        const switches = {};
        for (const [key, label] of Object.entries({
            preventRepeatedRandomDiscard: "Запрет повторного случайного сброса",
            preventRoyalDiscard: "Запрет случайного сброса Короля и Патриция",
            predictableDiscard: "Предсказуемый сброс сверху вниз",
            hidePlayerNames: "Скрыть ники игроков"
        })) {
            switches[key] = own(value, key) ? value[key] : false;
            if (typeof switches[key] !== "boolean")
                throw new Error(label + ": ожидается логическое значение.");
        }
        const duplicateLimit = own(value, "duplicateLimit") ? value.duplicateLimit : 0;
        if (!Number.isSafeInteger(duplicateLimit) || duplicateLimit < 0)
            throw new Error("Базовый лимит повторяющихся карт: укажите целое неотрицательное число.");
        const diplomatCompleteCity = own(value, "diplomatCompleteCity") ? value.diplomatCompleteCity : false;
        const magistrateOverLimit = own(value, "magistrateOverLimit") ? value.magistrateOverLimit : false;
        if (typeof diplomatCompleteCity !== "boolean" || typeof magistrateOverLimit !== "boolean")
            throw new Error("Настройки Дипломата и Магистрата: ожидается логическое значение.");
        const banditShareOnMagicianExchange = own(value, "banditShareOnMagicianExchange") ? value.banditShareOnMagicianExchange : false;
        if (typeof banditShareOnMagicianExchange !== "boolean")
            throw new Error("Второй жетон Разбойницы при обмене карт Магом: ожидается логическое значение.");
        return {citySize, resourceGold, resourceCards, bonuses, ...switches, duplicateLimit, diplomatCompleteCity, magistrateOverLimit, banditShareOnMagicianExchange};
    }

    function getStartingResources(value, firstCrown) {
        const starting = normalizeStarting(value);
        return {
            handSize: starting.handSize - (firstCrown ? starting.firstCrownReduction.cards : 0),
            gold: starting.gold - (firstCrown ? starting.firstCrownReduction.gold : 0)
        };
    }

    function getStartingRequirements(value, players) {
        if (!Number.isInteger(players) || players < 2 || players > 8)
            throw new Error("Число игроков должно быть от 2 до 8.");
        const starting = normalizeStarting(value);
        const cards = starting.handSize * players - starting.firstCrownReduction.cards;
        const unique = starting.minUnique * players;
        return {cards, unique, basic: cards - unique};
    }

    const balancedDealError = "Невозможно раздать стартовые руки с заданным лимитом карт одного цвета. Измените состав колоды или стартовые ресурсы.";

    // Reserve the guaranteed specials, then find a joint allocation of the remaining
    // cards. Edges go from source to seats, from seats to colors and from colors to sink.
    function getBalancedStartingPlan(countsByType, players, value, firstCrownIndex = 0, reorder = array => array) {
        const starting = normalizeStarting(value);
        const {unique, cards} = getStartingRequirements(starting, players);
        if (!Number.isInteger(firstCrownIndex) || firstCrownIndex < 0 || firstCrownIndex >= players)
            throw new Error("Неверный индекс первого владельца короны.");
        const kinds = groups.map(group => group.type).concat(9);
        if (unique > (countsByType[9] || 0)) return null;
        const includeSpecials = !starting.exactUnique && countsByType[9] > 0;
        const source = players + kinds.length, sink = source + 1;
        const residual = Array.from({length: sink + 1}, () => Array(sink + 1).fill(0));
        kinds.forEach((kind, i) => {
            residual[players + i][sink] = (countsByType[kind] || 0) - (kind === 9 ? unique : 0);
        });
        const neighbors = residual.map(row => reorder(Array.from(row.keys())));

        let missing = cards - unique;
        for (let seat = 0; seat < players; seat++) {
            const handSize = starting.handSize - (seat === firstCrownIndex ? starting.firstCrownReduction.cards : 0);
            const remaining = handSize - starting.minUnique;
            const total = includeSpecials ? handSize : remaining;
            const limit = Math.ceil(total / (includeSpecials ? 5 : 4));
            if (includeSpecials && starting.minUnique > limit) return null;
            residual[source][seat] = remaining;
            for (const color of neighbors[seat]) {
                if (color < players || color >= source) continue;
                const kind = kinds[color - players];
                const guaranteed = kind === 9 ? starting.minUnique : 0;
                residual[seat][color] = kind === 9 && !includeSpecials ? 0 : limit - guaranteed;
            }
        }

        // Minimize same-color pairs across hands. Adding the nth card of a
        // color creates n-1 pairs. Reassigning one must undo that cost, so a
        // scarce first copy is never traded for an avoidable repeat
        function pairCost(from, to) {
            if (from === source || to === sink) return 0;
            const reverse = from >= players;
            const color = reverse ? from : to;
            const seat = reverse ? to : from;
            const count = residual[color][seat] + (kinds[color - players] === 9 ? starting.minUnique : 0);
            return reverse ? 1 - count : count;
        }
        // Each path sends one card, then marginal costs change. Revisit
        // improved distances because reverse edges can have negative cost
        while (missing > 0) {
            const parent = Array(sink + 1).fill(-1);
            const distance = Array(sink + 1).fill(Infinity);
            const queue = [source];
            distance[source] = 0;
            for (let head = 0; head < queue.length; head++) {
                const from = queue[head];
                for (const to of neighbors[from]) {
                    if (to === source || residual[from][to] <= 0) continue;
                    const candidate = distance[from] + pairCost(from, to);
                    if (candidate >= distance[to]) continue;
                    distance[to] = candidate;
                    parent[to] = from;
                    if (to !== sink) queue.push(to);
                }
            }
            if (parent[sink] < 0) return null;
            for (let to = sink; to !== source; to = parent[to]) {
                residual[parent[to]][to]--;
                residual[to][parent[to]]++;
            }
            missing--;
        }
        return Array.from({length: players}, (_, seat) => Object.fromEntries(kinds.map((kind, i) =>
            [kind, residual[players + i][seat] + (kind === 9 ? starting.minUnique : 0)])));
    }

    function normalizeSetup(value, {restoreSnapshot = false} = {}) {
        assertObject(value, "Настройки");
        if (value.format !== FORMAT || ![1, VERSION].includes(value.version))
            throw new Error("Неподдерживаемый формат или версия файла настроек.");
        assertKeys(value, ["format", "version", "districts", "characters", "timer", "metadata", "starting", "rules"], "Настройки");
        assertObject(value.districts, "Кварталы");
        assertKeys(value.districts, ["basic", "unique"], "Кварталы");
        assertObject(value.districts.basic, "Базовая колода");
        if (value.version === VERSION) assertObject(value.districts.unique, "Особые кварталы");
        const result = {
            format: FORMAT,
            version: VERSION,
            districts: {
                basic: normalizeBasicCounts(value.districts.basic),
                unique: normalizeUniqueDistricts(value.districts.unique)
            },
            characters: normalizeCharacters(value.characters),
            timer: normalizeTimerSettings(value.timer, true, restoreSnapshot ? snapshotTimerLimits : timerLimits),
            starting: normalizeStarting(value.starting),
            rules: normalizeRules(value.rules)
        };
        if (value.metadata !== undefined) {
            assertObject(value.metadata, "Метаданные");
            result.metadata = Object.assign({}, value.metadata);
        }
        return result;
    }

    function parseSetup(text) {
        if (typeof text !== "string" || text.length > MAX_FILE_SIZE)
            throw new Error("Файл настроек должен быть не больше 64 КБ.");
        let value;
        try {
            value = JSON.parse(text.replace(/^\uFEFF/, ""));
        } catch (error) {
            throw new Error("Не удалось прочитать JSON. Проверьте содержимое файла.");
        }
        return normalizeSetup(value);
    }

    function serializeSetup(value) {
        return JSON.stringify(normalizeSetup(value), null, 2) + "\n";
    }

    function getDefaultSetup(players = 2) {
        return normalizeSetup({
            format: FORMAT, version: VERSION,
            districts: {basic: getDefaultBasicCounts(), unique: {
                dragon_gate: 1, factory: 1, haunted_quarter: 1, imperial_treasury: 1, keep: 1,
                laboratory: 1, library: 1, map_room: 1, quarry: 1, den_of_thieves: 1, well_of_wishes: 1
            }},
            characters: Array.from({length: [3, 8].includes(players) ? 9 : 8}, (_, index) => (index + 1) + "_1"),
            timer: normalizeTimerSettings(), metadata: {presetId: "basic"}
        });
    }

    function getDeckSummary(basic, unique) {
        const counts = normalizeBasicCounts(basic);
        const selected = normalizeUniqueDistricts(unique);
        const byType = {};
        groups.forEach(group => byType[group.type] = 0);
        basicIds.forEach(id => byType[districts[id].type] += counts[id]);
        const basicTotal = basicIds.reduce((sum, id) => sum + counts[id], 0);
        const uniqueTotal = Object.values(selected).reduce((sum, count) => sum + count, 0);
        return {
            basic: basicTotal, unique: uniqueTotal, total: basicTotal + uniqueTotal, byType,
            buildableKinds: basicIds.filter(id => counts[id] > 0).length + Object.keys(selected).filter(id => id !== "secret_vault").length
        };
    }

    // A catalog's type is a color; an in-game card's type is its district ID.
    // Nullish fallback preserves the colorless kind 0 on cards and old snapshots.
    function getDistrictType(card) {
        return card.kind ?? districts[card.type]?.type;
    }

    function countDistricts(city, typeId) {
        return city.filter(card => card.type === typeId).length;
    }

    const poorHouseCapacity = 4;
    function getPoorHouseGold(card) {
        return card.type === "poor_house" ? card.poorHouseGold ?? poorHouseCapacity : 0;
    }

    function getPoorHouseIncome(city) {
        return city.reduce((total, card) => total + Number(getPoorHouseGold(card) > 0), 0);
    }

    const catacombsCapacity = 3;
    function getCatacombsGold(card) {
        return card.type === "catacombs" ? card.catacombsGold ?? catacombsCapacity : 0;
    }

    function getCityDistrictCount(city) {
        return city.reduce((size, card) => {
            if (card.type === "catacombs") return size;
            return size + (card.type === "monument" && size < 4 ? 2 : 1);
        }, 0);
    }
    function getCharacterBuildRestriction(character, building, shamanForbiddenKind) {
        const kind = getDistrictType(building);
        if (shamanForbiddenKind != null && shamanForbiddenKind === kind) return "Этот тип кварталов запрещён Шаманом";
        if (character === "5_4" && kind !== 5 && kind !== 9) return "Патриарх может строить только церковные и особые кварталы";
        if (character === "7_4" && building.cost < 4) return "Коллекционер может строить кварталы номиналом от 4";
        if (character === "9_4") return "Реставратор может только заменять кварталы";
        return null;
    }
    function hasColorIncome(character) {
        return own(characterNames, character) && [4, 5, 6, 8].includes(Number(character[0])) && character !== "6_2";
    }
    function hasUnlimitedColorBuild(character, building) {
        const kind = getDistrictType(building);
        return character === "4_4" && kind === 4 || character === "6_3" && kind === 6;
    }
    function getBuildCost(city, card) {
        return Math.max(0, card.cost - (card.buildDiscount || 0)
            - (getDistrictType(card) === 9 ? countDistricts(city, "factory") : 0));
    }
    const doubleIncomeDistricts = ["sloboda", "exchange", "papal_residence", "citadel"];
    function getDistrictIncome(card, color) {
        return (getDistrictType(card) === color ? 1 + Number(doubleIncomeDistricts.includes(card.type)) : 0)
            + Number(card.type === "school_of_magic");
    }
    function getColorIncome(city, color) {
        return city.reduce((income, card) => income + getDistrictIncome(card, color), 0);
    }
    function getCharacterIncome(city, character) {
        if (!hasColorIncome(character)) return 0;
        return getColorIncome(city, Number(character[0])) * (character === "5_4" ? 2 : 1);
    }
    function canSplitIncome(city, character) {
        return character === "4_4" || character === "5_2"
            || (hasColorIncome(character) && city.some(card => card.type === "philharmonic"));
    }
    function banditShare(amount, shared) {
        return shared ? Math.floor(amount / 2) : 0;
    }
    function nextWineAge(card) {
        return (card.wineAge || 0) + 1;
    }
    function endRoundCity(city) {
        if (!city.some(card => card.type === "winery")) return city;
        return city.map(card => card.type === "winery" ? {...card, wineAge: nextWineAge(card)} : card);
    }
    function getResourceGold(city, rules) {
        return (rules?.resourceGold ?? resourceDefaults.resourceGold) + countDistricts(city, "gold_mine");
    }
    function getResourceCardCount(city, rules) {
        return Math.min(Number.MAX_SAFE_INTEGER, (rules?.resourceCards ?? resourceDefaults.resourceCards) +
            countDistricts(city, "observatory"));
    }
    function getGreatWallCount(city) {
        return countDistricts(city, "great_wall");
    }
    // Construction exceptions are supplied explicitly: Quarry must not waive
    // limits for a Marshal, Diplomat or Magistrate receiving a district.
    function canAddDistrict(city, typeId, rules, {ignoreLimit = false, removeIndex} = {}) {
        if (ignoreLimit) return true;
        const limit = normalizeRules(rules).duplicateLimit;
        const existing = countDistricts(city, typeId);
        const outgoingSameType = city[removeIndex]?.type === typeId;
        return existing <= limit || outgoingSameType;
    }
    function getKeepProtection(city, index) {
        if (!Number.isInteger(index) || !city[index] || city[index].type === "keep") return null;
        return city[index - 1]?.type === "keep" || city[index + 1]?.type === "keep"
            ? "Квартал защищён соседним Фортом от персонажей ранга 8" : null;
    }

    function getStrategistTarget(city, index, gold, citySize, protection) {
        const card = city[index];
        if (!card) return {reason: "Нет постройки"};
        const reserve = card.cost + 2 + getGreatWallCount(city);
        const immunity = protection === true ? "Город защищён Епископом" : protection || getKeepProtection(city, index);
        let reason;
        if (immunity) reason = immunity;
        else if (getCityDistrictCount(city) >= citySize) reason = "Город завершён";
        else if (gold < reserve) reason = "Для возврата нужно иметь " + reserve + " золота";
        return {reserve, compensation: card.cost, reason};
    }

    function getRestorationReason(city, index, incoming, rules, buildingBan, forbiddenKind, building = incoming) {
        const outgoing = city[index];
        if (!outgoing || !incoming) return "Выберите квартал в городе и карту из руки";
        if (buildingBan) return "Строительство запрещено Судейской палатой";
        if (building.type === "secret_vault") return "Тайное убежище нельзя поместить в город";
        const restriction = getCharacterBuildRestriction(null, building, forbiddenKind);
        if (restriction) return restriction;
        if (Math.abs(getBuildCost(city, incoming) - outgoing.cost) > 3)
            return "Разница между номиналом постройки и стоимостью карты в руке превышает 3";
        if (!canAddDistrict(city, building.type, rules, {removeIndex: index, ignoreLimit: countDistricts(city, "quarry") > 0}))
            return "Превышен лимит повторяющихся кварталов";
        return null;
    }

    function getCitySize(players, rules) {
        const custom = normalizeRules(rules).citySize;
        return custom === null ? (players === 3 ? 8 : 7) : custom;
    }

    function getDecorationCount(card) {
        return card.decoration === true ? 1 : (card.decoration || 0);
    }

    function calculateColorBonuses(city, allColorsBonus) {
        const colors = {4: 0, 5: 0, 6: 0, 8: 0, 9: 0};
        let ghosts = 0;
        for (const card of city) {
            if (card.type === "haunted_quarter") {
                ghosts++;
                continue;
            }
            const color = getDistrictType(card);
            if (color in colors) colors[color]++;
        }
        const wells = city.filter(card => card.type === "well_of_wishes").length;
        const towers = city.filter(card => card.type === "ivory_tower").length;
        const capitols = city.filter(card => card.type === "capitol").length;
        const initial = [4, 5, 6, 8].map(color => Math.min(colors[color], 3));
        let distributions = new Map([[initial.join(","), initial]]);
        let maximum = -1;
        let bestBonuses = {};

        // Ordinary color counts above three cannot change a scoring condition.
        // At most 4^4 distributions survive each step; all remaining ghosts are special.
        for (let ordinaryGhosts = 0; ordinaryGhosts <= ghosts; ordinaryGhosts++) {
            const specialCount = colors[9] + ghosts - ordinaryGhosts;
            for (const counts of distributions.values()) {
                const bonuses = {
                    all_colors: specialCount > 0 && counts.every(count => count > 0) ? allColorsBonus : 0,
                    capitol: specialCount >= 3 || counts.some(count => count >= 3) ? 3 * capitols : 0,
                    well_of_wishes: (specialCount - 1) * wells,
                    ivory_tower: specialCount === 1 ? 5 * towers : 0
                };
                const bonus = Object.values(bonuses).reduce((sum, points) => sum + points, 0);
                if (bonus > maximum) {
                    maximum = bonus;
                    bestBonuses = bonuses;
                }
            }
            if (ordinaryGhosts === ghosts) break;
            const next = new Map();
            for (const counts of distributions.values()) {
                for (let color = 0; color < counts.length; color++) {
                    const assigned = counts.slice();
                    assigned[color] = Math.min(3, assigned[color] + 1);
                    next.set(assigned.join(","), assigned);
                }
            }
            distributions = next;
        }
        return bestBonuses;
    }

    function calculateDistrictScoreDetails(city, {
        handCount = 0, gold = 0, crowned = false, allColorsBonus = 3,
        firstCityBonus = 0, completedCityBonus = 0, secretVaultCount = 0, moneylenderPoints = 0
    } = {}) {
        const labels = {
            all_colors: "Разноцвет",
            decorations: "Украшения",
            moneylender: "Процентщица",
            first_city: "Первый завершённый город",
            completed_city: "Завершённый город"
        };
        const bonusPoints = new Map();
        const add = (id, points) => {
            if (points) bonusPoints.set(id, (bonusPoints.get(id) || 0) + points);
        };
        const nominal = city.reduce((sum, card) => sum + card.cost, 0);
        const decorations = city.reduce((sum, card) => sum + getDecorationCount(card), 0);
        add("decorations", decorations + Math.floor(decorations / 2));
        const oddCosts = city.filter(card => (card.cost + getDecorationCount(card)) % 2).length;
        for (const card of city) {
            if (card.type === "dragon_gate") add(card.type, 3);
            if (card.type === "basilica") add(card.type, oddCosts);
            if (card.type === "stone_bridge") add(card.type, 2);
            if (card.type === "winery" && card.wineAge >= 5) add(card.type, 3);
            if (card.type === "map_room") add(card.type, handCount);
            if (card.type === "imperial_treasury") add(card.type, gold);
            if (card.type === "memorial" && crowned) add(card.type, 5);
            if (card.type === "museum") add(card.type, card.exposition ? card.exposition.length : 0);
        }
        // Use the same optimal Haunted Quarter assignment for both the total and its explanation.
        for (const [id, points] of Object.entries(calculateColorBonuses(city, allColorsBonus))) add(id, points);
        add("first_city", firstCityBonus);
        add("completed_city", completedCityBonus);
        add("secret_vault", secretVaultCount * 3);
        add("moneylender", moneylenderPoints);
        const bonuses = [...bonusPoints].map(([id, points]) => ({id, label: labels[id] || districts[id].name, points}));
        return {
            citySize: getCityDistrictCount(city),
            nominal,
            bonuses,
            total: nominal + bonuses.reduce((sum, bonus) => sum + bonus.points, 0)
        };
    }

    function calculateDistrictScore(city, options) {
        return calculateDistrictScoreDetails(city, options).total;
    }

    function getGameEndReason(room) {
        if (room.phase !== 0) return null;
        // Older hosts marked their final board only by assigning a winner.
        return room.gameEndReason || (room.winnerPlayer != null ? "completed" : null);
    }

    function getPlayerScoreDetails(data, slot) {
        if (data.playerScoreDetails && data.playerScoreDetails[slot])
            return data.playerScoreDetails[slot];
        const city = data.playerDistricts && data.playerDistricts[slot];
        if (!Array.isArray(city)) return null;
        const rules = normalizeRules(data.gameSetup && data.gameSetup.rules);
        const players = (data.playerSlots || []).filter(id => id !== null).length;
        const cityLimit = data.citySize || getCitySize(players, rules);
        const handCount = (data.playerHand && data.playerHand[slot]) || 0;
        const details = calculateDistrictScoreDetails(city, {
            handCount,
            gold: (data.playerGold && data.playerGold[slot]) || 0,
            crowned: data.king === Number(slot),
            allColorsBonus: rules.bonuses.allColors,
            firstCityBonus: data.ender == slot ? rules.bonuses.firstCity : 0,
            completedCityBonus: data.ender != slot && getCityDistrictCount(city) >= cityLimit
                ? rules.bonuses.otherCities : 0
        });
        // Older hosts publish the final total without a breakdown. Infer Secret
        // Vaults only with known historical rules: missing custom bonuses can also
        // cause a difference divisible by three. The public hand must account for it.
        const historicalRules = data.gameSetup && data.gameSetup.rules;
        const knownRules = historicalRules && typeof historicalRules === "object" && !Array.isArray(historicalRules);
        const finalDifference = data.playerScore && data.playerScore[slot] - details.total;
        if (knownRules && getGameEndReason(data) && finalDifference > 0
            && finalDifference % 3 === 0 && finalDifference <= handCount * 3) {
            details.bonuses.push({id: "secret_vault", label: districts.secret_vault.name, points: finalDifference});
            details.total += finalDifference;
        }
        return details;
    }

    // Only an online host can run the Worker for a game in progress
    function canReceiveHost(room, id) {
        if (id == null || room.botIds?.includes(id)) return false;
        if (!room.phase || !room.botIds?.length) return true;
        const online = room.onlinePlayers;
        return Array.isArray(online) ? online.includes(id) : online.has(id);
    }

    function canShowSlotRemoval(room, slot) {
        return room.phase > 0 && room.ender == null && Number.isInteger(slot)
            && room.playerSlots[slot] === null && Array.isArray(room.playerCharacter?.[slot])
            && Object.keys(room.playerCharacter).length >= 5;
    }

    function getSlotRemovalBlock(room, slot) {
        if (room.phase === 1 || room.phase === 1.5)
            return "Нельзя удалить слот, пока идет выбор персонажей";
        if (room.seerReturnSlot != null)
            return "Нельзя удалить слот, пока Провидица раздаёт карты";
        if (room.targetSlot === slot) {
            if (room.phase === 3) {
                if (room.currentCharacter === "2_3") return "Нельзя удалить слот, пока Шпион смотрит карты этого игрока";
                if (room.currentCharacter === "3_2") return "Нельзя удалить слот, пока Волшебник смотрит карты этого игрока";
                if (room.currentCharacter === "3_4") return "Нельзя удалить слот, пока Шаман выбирает карты для обмена с этим игроком";
            }
            return "Нельзя удалить слот, пока другой персонаж взаимодействует с этим игроком";
        }
        return null;
    }

    function getRankEightProtection(room, slot, ownsRole = id => room.playerCharacter?.[slot]?.includes(id)) {
        if (slot == null) return null;
        if (room.banditShareSlot === slot) return "Город защищён вторым жетоном Разбойницы";
        if (room.witched === "5_1")
            return room.witchedstate === 1 && ownsRole("1_2") ? "Город Ведьмы защищён Епископом" : null;
        return room.assassined !== "5_1" && ownsRole("5_1") ? "Город защищён Епископом" : null;
    }

    function canBanditMark(room, id) {
        return room.characterInGame.indexOf(id) >= 2 && !room.characterFace.includes(id) && id !== room.assassined;
    }

    function getStartErrors(value, players) {
        const errors = [];
        let setup;
        try {
            setup = normalizeSetup(value);
        } catch (error) {
            return [error.message];
        }
        if (!Number.isInteger(players) || players < 2 || players > 8)
            return ["Для начала игры нужно от 2 до 8 игроков."];
        errors.push(...getCharacterPlayerErrors(setup.characters, players));
        errors.push(...getDistrictPlayerErrors(setup.districts.unique, players));
        const summary = getDeckSummary(setup.districts.basic, setup.districts.unique);
        const citySize = getCitySize(players, setup.rules), minimum = citySize * players;
        const required = getStartingRequirements(setup.starting, players);
        if (required.cards > summary.total)
            errors.push("Недостаточно карт для стартовой раздачи: нужно " + required.cards + ", в наборе: " + summary.total + ".");
        if (required.unique > summary.unique)
            errors.push("Недостаточно особых кварталов: нужно минимум " + required.unique + ", выбрано " + summary.unique + ".");
        if (setup.starting.exactUnique && required.basic > summary.basic)
            errors.push("Недостаточно базовых кварталов для фиксированного числа особых: нужно " + required.basic + ", в наборе: " + summary.basic + ".");
        if (setup.starting.balanced && required.cards <= summary.total && required.unique <= summary.unique
            && (!setup.starting.exactUnique || required.basic <= summary.basic)
            && !getBalancedStartingPlan({...summary.byType, 9: summary.unique}, players, setup.starting))
            errors.push(balancedDealError);
        if (summary.total < minimum)
            errors.push("Недостаточно карт: " + summary.total + ". Для " + players + " игроков нужно минимум " + minimum + " (" + citySize + " × " + players + ").");
        const unique = setup.districts.unique;
        const ignoresDuplicateLimit = unique.quarry > 0 || setup.characters.includes("3_2");
        const copiesPerName = ignoresDuplicateLimit ? Infinity : setup.rules.duplicateLimit + 1;
        // At most two Monuments can be built with fewer than four city spaces to their left.
        const monuments = Math.min(unique.monument || 0, copiesPerName);
        const capacity = basicIds.reduce((sum, id) => sum + Math.min(setup.districts.basic[id], copiesPerName), 0)
            + Object.entries(unique).reduce((sum, [id, count]) =>
                ["secret_vault", "catacombs", "monument"].includes(id) ? sum : sum + Math.min(count, copiesPerName), 0)
            + monuments + Math.min(2, monuments);
        if (capacity < citySize)
            errors.push("Недостаточная вместимость города: " + capacity + " при размере " + citySize
                + ". Проверьте количество разных кварталов и лимит повторяющихся карт.");
        return errors;
    }

    function getCreatorErrors(value) {
        let setup;
        try {
            setup = normalizeSetup(value);
        } catch (error) {
            return [error.message];
        }
        let closest;
        for (let players = 2; players <= 8; players++) {
            if (getCharacterPlayerErrors(setup.characters, players).length
                || getDistrictPlayerErrors(setup.districts.unique, players).length) continue;
            const errors = getStartErrors(setup, players);
            if (!errors.length) return [];
            if (!closest || errors.length < closest.errors.length) closest = {players, errors};
        }
        return closest ? ["Пак не готов ни для одного состава 2–8 игроков. Для " + closest.players + " игроков:"]
            .concat(closest.errors) : ["Для выбранных персонажей и кварталов нет подходящего состава 2–8 игроков."];
    }
    // Keep draft storage in this existing browser entry point: the host caches app.html
    // until restart, while it serves updated scripts directly from disk.
    function createDraftStore(getStorage, userId) {
        const keyFor = roomId => typeof userId === "string" && userId.length
            && typeof roomId === "string" && roomId.length
            ? "citadels:setup-draft:v1:" + encodeURIComponent(userId) + ":" + encodeURIComponent(roomId) : null;
        return {
            read(roomId) {
                const key = keyFor(roomId);
                if (!key) return null;
                let storage;
                try {
                    storage = getStorage();
                    const text = storage.getItem(key);
                    if (text === null) return null;
                    if (text.length > MAX_FILE_SIZE + 512) throw new Error("Draft too large");
                    const draft = JSON.parse(text);
                    if (!draft || draft.version !== 1
                        || typeof draft.preserveCharacters !== "boolean"
                        || (own(draft, "creatorMode") && typeof draft.creatorMode !== "boolean"))
                        throw new Error("Invalid draft");
                    return {
                        setup: normalizeSetup(draft.setup),
                        preserveCharacters: draft.preserveCharacters,
                        creatorMode: draft.creatorMode === true
                    };
                } catch (error) {
                    try { if (storage) storage.removeItem(key); } catch (ignored) {}
                    return null;
                }
            },
            write(roomId, draft) {
                const key = keyFor(roomId);
                if (!key) return false;
                try {
                    const value = {
                        version: 1,
                        setup: normalizeSetup(draft.setup),
                        preserveCharacters: draft.preserveCharacters === true,
                        creatorMode: draft.creatorMode === true
                    };
                    getStorage().setItem(key, JSON.stringify(value));
                    return true;
                } catch (error) {
                    return false;
                }
            }
        };
    }

    return {
        FORMAT, VERSION, MAX_COPIES, MAX_FILE_SIZE, getRankEightProtection, canBanditMark, canReceiveHost, canShowSlotRemoval, getSlotRemovalBlock,
        backgrounds, normalizeBackgroundId, createBackgroundStore,
        districts, basicIds, uniqueIds, groups, timerPresets, timerLimits,
        getDefaultBasicCounts, normalizeBasicCounts, normalizeDistrictId, normalizeUniqueDistricts, getDistrictPlayerErrors,
        normalizeCharacters, getCharacterPlayerErrors, characterRequirements, characterVariants, characterNames,
        normalizeTimerSettings, normalizeStarting, normalizeRules, normalizeSetup,
        getStartingResources, getStartingRequirements, getBalancedStartingPlan, balancedDealError, createDraftStore,
        calculateDistrictScore, calculateDistrictScoreDetails, getPlayerScoreDetails, getGameEndReason,
        poorHouseCapacity, getPoorHouseGold, getPoorHouseIncome, catacombsCapacity, getCatacombsGold,
        getDistrictType, countDistricts, getCityDistrictCount, getBuildCost, getCharacterBuildRestriction, hasUnlimitedColorBuild,
        banditShare, nextWineAge, endRoundCity,
        hasColorIncome, getDistrictIncome, getColorIncome, getCharacterIncome, canSplitIncome, getResourceGold, getResourceCardCount, getGreatWallCount, canAddDistrict,
        getKeepProtection, getStrategistTarget, getRestorationReason,
        parseSetup, serializeSetup, getDefaultSetup, getDeckSummary, getCitySize, getStartErrors, getCreatorErrors
    };
}));

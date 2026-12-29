window.CitadelsRoleHistory = (() => {
    const markPaths = {
        "1_1": "M8 14 17 3l4-1-1 5-10 9M5 11l8 8M8 16l-5 5",
        "1_2": "M20 16A10 10 0 0 1 8 3a10 10 0 1 0 12 13ZM17 3v7m-3-4h6",
        "1_3": "M6 16V6a3 3 0 0 1 3-3h10.5M17 8h5V5.5a2.5 2.5 0 0 0-5 0V18a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-2h9v2a3 3 0 0 0 3 3M9.5 8h4m-4 4h4",
        "1_4": "M3 5l18 4M21 5 3 9M5 9v9m14-9v9M12 7v14",
        "2_1": "M8 8 6 3l6 1 6-1-2 5c10 9 5 14-4 14S-2 17 8 8Zm-1 0h10m-5 4v6m-3-3h6",
        "2_2": "M2 5h20v15H2zM2 6l10 8L22 6M12 14v3",
        "2_3": "M1 12Q12-4 23 12 12 28 1 12Zm15 0a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z",
        "2_4": "M2 6q10 4 20 0v6q-3 9-10 3-7 6-10-3ZM6 11l2 1m10-1-2 1",
        "3_1": "M3 20 16 7l2 2L5 22ZM6 3v6M3 6h6M19 15v6m-3-3h6M20 2v1",
        "3_2": "M6 17 12 3l6 14M2 18q10-4 20 0-10 7-20 0ZM11 11h2",
        "3_3": "M20 10a8 8 0 1 0-16 0 8 8 0 1 0 16 0ZM8 10q0-3 3-4M8 18l-3 3h14l-3-3",
        "3_4": "M12 22V9M5 5l7 5 7-5M3 3l2 11 7 5 7-5 2-11M8 12l1 1m7-1-1 1",
        "4_1": "M4 17 2 6l6 5 4-8 4 8 6-5-2 11ZM5 21h14",
        "4_2": "M2 12 1 4l5 4 4-6 4 6 5-4-1 8ZM5 18h16m-4-4 4 4-4 4",
        "4_3": "M4 8 12 2l8 6ZM6 11v7m6-7v7m6-7v7M3 21h18",
        "4_4": "M4 21V7h16v14M2 7l10-5 10 5ZM2 21h20m-13 0v-7l3-3 3 3v7",
        "5_1": "M12 2 4 6v6q0 6 8 10 8-4 8-10V6ZM12 7v9M8 10h8",
        "5_2": "M11 22V8a5 5 0 1 1 5 5m-9 3h8M5 4v6M2 7h6",
        "5_3": "M4 17V8l8-6 8 6v9ZM4 21h16M12 7v7M9 10h6",
        "5_4": "M12 2v20M7 6h10M4 12h16M8 18l8 2",
        "6_1": "M15 14a6 6 0 1 1-12 0 6 6 0 1 1 12 0ZM8 7a7 7 0 1 1 8 9M9 12v4",
        "6_2": "M8 2h8M9 2v7L3 19q-1 3 3 3h12q4 0 3-3L15 9V2M6 15h12",
        "6_3": "M2 10l3-7h14l3 7q-3 4-6 0-4 4-8 0-3 4-6 0ZM4 13v8h16v-8m-10 8v-6h4v6",
        "6_4": "M4 20 20 4M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm12 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
        "7_1": "M4 21 12 5l8 16M12 2v3M4 13q8 6 16 0",
        "7_2": "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 16l2-6 6-2-2 6Z",
        "7_3": "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14",
        "7_4": "M10 6h11v15H10ZM7 18l-4-2L8 2l9 2m-2 7v5m-2-3h5",
        "8_1": "M3 21l2-12V4h4v4h3V4h3v4h4V4h2v6l-1 11H3Zm11-12-4 6h4l-3 6",
        "8_2": "M3 7h17m-5-5 5 5-5 5M21 17H4m5-5-5 5 5 5",
        "8_3": "M5 22V3m0 1c5-4 9 4 16 0l-2 5 2 4c-7 4-11-4-16 0",
        "8_4": "M10 5 3 11l7 6M4 11h9c5 0 7 2 7 7v2",
        "9_1": "M4 21 13 8l4 3-9 10Zm6-15 4-4 8 6-3 4Z",
        "9_2": "M4 18 2 8l6 4 4-9 4 9 6-4-2 10ZM6 21h12m-6-9v2",
        "9_3": "M4 4h15v17l-4-2-3 2-4-2-4 2ZM8 9h7m-7 5h4",
        "9_4": "M3 4v7h7M4 10a9 9 0 1 1 1 8m4-5 3-3 3 3v4H9Z"
    };

    function playerName(user, slot) {
        return window.commonRoom.getPlayerName(user) || "Игрок " + (slot + 1);
    }

    function rankEightActionHints(action) {
        const actor = playerName(action.actor, action.actorSlot);
        const target = playerName(action.target, action.targetSlot);
        const districtName = type => "«" + CitadelsSetup.districts[type].name + "»";
        const card = districtName(action.district);
        const role = CitadelsSetup.characterNames[action.role];
        const title = (action.byWitch ? "Ведьма (" + role + ")" : role) + " · " + actor;
        switch (action.role) {
            case "8_1": return [title, "Разрушен квартал " + card, "Владелец — " + target];
            case "8_2": return [title, actor + " → " + target + " · " + districtName(action.offeredDistrict),
                target + " → " + actor + " · " + card];
            case "8_3": return [title, "Захвачен квартал " + card, target + " → " + actor];
            case "8_4": return [title, "Квартал " + card + " возвращён в руку", "Владелец — " + target];
            default: return [];
        }
    }

    const nameSegments = typeof Intl.Segmenter === "function" && new Intl.Segmenter("ru", {granularity: "grapheme"});
    function shortName(name) {
        const letters = nameSegments ? Array.from(nameSegments.segment(name), part => part.segment) : Array.from(name);
        return letters.length > 8 ? letters.slice(0, 8).join("") + "…" : name;
    }

    function RankEightPlayer({name, slot, character, byWitch = false}) {
        return <div className="rank-eight-player">
            <strong data-citadels-name-slot={slot}>{shortName(name)}</strong>
            <div className="rank-eight-portraits">
                <img src={character ? `/citadels/character-tokens/${character}.jpg` : "/citadels/characters/card_back.jpg"}
                     alt={CitadelsSetup.characterNames[character] || "Скрытая роль"}/>
                {byWitch && <span className="rank-eight-witch">(<img src="/citadels/character-tokens/1_2.jpg" alt="Ведьма"/>)</span>}
            </div>
        </div>;
    }

    function RankEightDistrict({type}) {
        const district = CitadelsSetup.districts[type];
        return <figure className="rank-eight-district">
            <img src={district.image || `/citadels/cards/${type}.jpg`} alt=""/>
            <figcaption>{district.name}</figcaption>
        </figure>;
    }

    function RankEightActionDetails({action}) {
        const samePlayer = action.actorSlot === action.targetSlot;
        const exchange = action.role === "8_2";
        const transfer = exchange || action.role === "8_3";
        const actor = <RankEightPlayer name={playerName(action.actor, action.actorSlot)} slot={action.actorSlot}
                                       character={action.role} byWitch={action.byWitch}/>;
        const target = <RankEightPlayer name={playerName(action.target, action.targetSlot)}
                                        slot={action.targetSlot} character={action.targetCharacter}/>;
        const district = <RankEightDistrict type={action.district}/>;
        const price = action.role !== "8_4" && Number.isInteger(action.paid) && <span
            className="rank-eight-price"
            aria-label={"Плата — " + action.paid + " золота"}>
            {!transfer && <span aria-hidden="true">↓</span>}
            <b>{action.paid}<img src="/citadels/icons/coin.svg" alt="золота"/></b>
            {transfer && <span aria-hidden="true">→</span>}
        </span>;
        if (exchange) return <div className="rank-eight-details rank-eight-transfer">
            {actor}<div className="rank-eight-transfer-price">{price}</div>{target}
            <RankEightDistrict type={action.offeredDistrict}/>
            <svg viewBox="0 0 24 24" aria-label="Обмен"><path d={markPaths["8_2"]}/></svg>
            {district}
        </div>;
        if (action.role === "8_3") return <div className="rank-eight-details rank-eight-marshal">
            {actor}{district}<div className="rank-eight-transfer-price">{price}</div>{target}
        </div>;
        return <div className="rank-eight-details rank-eight-participants">
            {price ? <div className="rank-eight-spender">{actor}{price}</div> : actor}
            {district}{!samePlayer && target}
        </div>;
    }

    const actionNames = {
        kill: "Убийство", bewitch: "Колдовство", warrants: "Ордера", confiscate: "Конфискация",
        "puppeteer-swap": "Обмен ролями",
        rob: "Цель кражи", robbed: "Кража", threat: "Шантаж", bribe: "Откуп", "refuse-bribe": "Отказ", blackmail: "Отказ",
        spy: "Проверка руки", tribute: "Дань", share: "Доля", loot: "Добыча",
        exchange: "Замена карт", swap: "Обмен руками", "wizard-look": "Просмотр руки", "wizard-take": "Взята карта",
        "seer-draw": "Взята карта", "shaman-look": "Просмотр руки", keep: "Способность",
        crown: "Получена корона", "give-crown": "Передача короны",
        "extra-build": "Вне лимита построек", shield: "Защита города", alms: "Сбор милостыни",
        sell: "Продажа карт", refund: "Возврат за постройки", collect: "Способность", gain: "Способность",
        decorate: "Украшение", neighbor: "Соседство", tax: "Сбор налогов", restore: "Замена квартала"
    };
    const districtNames = {
        arsenal: "Разрушен квартал", necropolis: "Принесён в жертву", judicial_chamber: "Назначен запрет строительства",
        conspirators_house: "Тайно выбрана роль", architects_workshop: "Скидка на карты руки",
        masons_guild: "Скидка на случайную карту",
        theater: "Обмен ролями", quarry: "Разрешена повторка", stable: "Вне лимита построек",
        great_wall: "Доплата за действие", winery: "Пять раундов выдержки", factory: "Скидка на постройку",
        school_of_magic: "Дополнительный источник дохода", library: "Оставлено в руке",
        observatory: "Просмотр карт", divination_tower: "Просмотр карт"
    };
    function actionName(action) {
        if (action.type === "additional-build") return action.districts.length === 1 ? "Дополнительная постройка" : "Дополнительные постройки";
        return actionNames[action.type];
    }
    function visibleAbilities(actions, role) {
        const abilities = [];
        const wizardTookCard = actions.some(entry => entry.type === "wizard-take");
        for (const entry of actions) {
            if (["income", "resource", "seer-return", "shaman-take", "shaman-return", "study"].includes(entry.type)) continue;
            if (entry.type === "keep" && role === "3_4") continue;
            if (entry.type === "wizard-look" && wizardTookCard) continue;
            if (["seer-draw", "extra-build", "additional-build"].includes(entry.type)) {
                let group = abilities.find(action => action.type === entry.type);
                if (!group) {
                    group = {type: entry.type, targets: [], districts: []};
                    abilities.push(group);
                }
                if (entry.target) group.targets.push(entry.target);
                if (entry.district) group.districts.push(entry.district);
            } else abilities.push(entry);
        }
        return abilities;
    }
    function turnLabel(history, round) {
        return history.round < round ? "Прошлый ход" : "Текущий ход";
    }

    function hints(role, history, round) {
        const labels = history.rankEight ? rankEightActionHints(history.rankEight)
            : [CitadelsSetup.characterNames[role], playerName(history.actor, history.actorSlot)];
        labels.unshift(turnLabel(history, round));
        if (Number.isInteger(history.rankEight?.paid)) labels.push("Плата — " + history.rankEight.paid + " золота");
        return labels;
    }

    // The printed medallions have slightly different centres on the 408 × 489 portraits.
    const medallions = {
        "1_1": [88, 389], "1_2": [87, 392], "1_3": [86, 390], "1_4": [81, 399],
        "2_1": [84, 392], "2_2": [87, 388], "2_3": [86, 392], "2_4": [83, 396],
        "3_1": [86, 393], "3_2": [86, 392], "3_3": [87, 389], "3_4": [82, 395],
        "4_1": [88, 388], "4_2": [86, 388], "4_3": [89, 390], "4_4": [79, 397],
        "5_1": [88, 391], "5_2": [87, 392], "5_3": [87, 394], "5_4": [87, 390],
        "6_1": [89, 388], "6_2": [86, 391], "6_3": [92, 392], "6_4": [78, 394],
        "7_1": [89, 385], "7_2": [86, 392], "7_3": [86, 393], "7_4": [85, 394],
        "8_1": [89, 388], "8_2": [87, 390], "8_3": [87, 391], "8_4": [83, 394],
        "9_1": [85, 388], "9_2": [88, 389], "9_3": [91, 389], "9_4": [86, 393]
    };
    function Mark({role, previous, skipped = false, entering, leaving, onGone}) {
        const [x, y] = medallions[role];
        const style = {"--mark-x": x / 408 * 100 + "cqw", "--mark-y": y / 489 * 100 + "cqh"};
        return <span className="role-history-clip" aria-hidden={leaving || undefined}>
            <svg className={cs("role-history-mark", {"previous-turn": previous, "role-skipped": skipped,
                        "history-enter": entering && !leaving, "history-exit": leaving})}
                 style={style} viewBox="0 0 24 24" aria-hidden={!skipped} role={skipped ? "img" : undefined}
                 onAnimationEnd={leaving ? onGone : undefined}
                 aria-label={skipped ? (previous ? "Роль сброшена в прошлом раунде" : "Роль сброшена") : undefined}>
                {skipped ? <><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6 18.4 18.4"/></> : <path d={markPaths[role]}/>}
            </svg>
        </span>;
    }

    // A single server update can retire last round's mark and grant a new one.
    // Keep the old SVG until its exit completes. Repeated actions in the same turn
    // and the initial state on reconnect must not replay the entrance.
    function TurnMarks({role, round, historyRound, skippedRound}) {
        const skipped = skippedRound != null;
        const origin = skipped ? skippedRound : historyRound;
        const id = origin == null ? null : origin + (skipped ? "-skip" : "-action");
        const [view, setView] = React.useState({round, id, skipped, origin});
        if (view.id !== id || view.round !== round) {
            const replace = view.id !== id && round >= view.round;
            const leaving = replace && view.id && (!view.skipped || round === view.round)
                ? {id: view.id, skipped: view.skipped, previous: view.origin < view.round}
                : (round === view.round && view.leaving?.id !== id ? view.leaving : null);
            setView({round, id, skipped, origin, entering: replace, leaving});
        }
        const old = view.leaving;
        return <>
            {old && <Mark key={old.id} role={role} previous={old.previous} skipped={old.skipped} leaving
                onGone={() => setView(current => current.leaving === old ? {...current, leaving: null} : current)}/>}
            {view.id && <Mark key={view.id} role={role} previous={view.origin < view.round}
                skipped={view.skipped} entering={view.entering}/>}
        </>;
    }

    function Amount({value, icon, label, signed = true}) {
        const amount = signed && value > 0 ? "+" + value : value;
        return <b className="history-amount">{amount}{icon
            ? <img src={"/citadels/icons/" + icon + ".svg"} alt={label}/>
            : <small>{label}</small>}</b>;
    }

    function Resources({entry}) {
        return <>
            {!!entry.sent && <Amount value={-entry.sent} icon="card" label="карт"/>}
            {(!!entry.gold || ["tax", "bribe", "robbed", "blackmail"].includes(entry.type)) &&
                <Amount value={entry.gold} icon="coin" label="золота"/>}
            {(!!entry.cards || entry.type === "collect") && <Amount value={entry.cards} icon="card" label="карт"/>}
            {!!entry.count && <Amount value={entry.count} signed={false} icon="card" label="карт"/>}
            {!!entry.exchanged && <Amount value={entry.exchanged} signed={false} icon="card-exchange" label="обменено карт"/>}
            {!!entry.points && <Amount value={entry.points} label="оч."/>}
            {!!entry.discount && <Amount value={entry.discount} signed={false} icon="coin" label="золота"/>}
        </>;
    }

    function Participant({player}) {
        return <strong className="history-name" data-citadels-name-slot={player.slot}>{shortName(playerName(player.user, player.slot))}</strong>;
    }

    function Token({role}) {
        return <img className="history-token" src={"/citadels/character-tokens/" + role + ".jpg"} alt={CitadelsSetup.characterNames[role]}/>;
    }

    function Prediction({entry}) {
        const guess = entry.roles?.[0];
        return <div className="history-action history-prediction">
            <Participant player={entry.target}/>
            <Token role={guess || "1_4"}/>
            {guess ? <>
                <span>{CitadelsSetup.characterNames[guess]}<small>{entry.type === "hit" ? "Угадано" : "Промах"}</small></span>
                <Amount value={entry.gold} icon="coin" label="золота"/>
            </> : <span>Прогноз скрыт</span>}
        </div>;
    }

    function Tax({amount}) {
        return amount ? <span className="history-tax">
            <Token role="9_3"/><Amount value={amount} icon="coin" label="налога" signed={false}/>
        </span> : null;
    }

    function Action({entry}) {
        if (["prediction", "hit", "miss"].includes(entry.type)) return <Prediction entry={entry}/>;
        const name = actionName(entry);
        const decoration = entry.type === "decorate";
        const transfer = entry.type === "alms" || entry.type === "sell";
        const districts = entry.districts || (entry.district && !decoration ? [entry.district] : []);
        return <>
            <div className="history-action">
                {name && <span>{name}{!["crown", "shield"].includes(entry.type) && ":"}</span>}
                {entry.first && <><Participant player={entry.first}/> ⇄</>}
                {!transfer && entry.target && <Participant player={entry.target}/>}
                {entry.roles?.map(id => <Token key={id} role={id}/>)}
                {entry.type === "blackmail" && <span className="history-rose" role="img" aria-label="Раскрыт настоящий шантаж">
                    <ReactInlineSVG.default src="/citadels/icons/blackmailed-true.svg"/>
                </span>}
                {entry.missed && <span>(Промах)</span>}
                {decoration && <strong>{CitadelsSetup.districts[entry.district].name}</strong>}
                {!transfer && <Resources entry={entry}/>}
            </div>
            {transfer && <div className="history-action history-transfer">
                <Participant player={entry.target}/>
                <Resources entry={entry}/>
            </div>}
            {!!entry.targets?.length && <div className="history-action">
                {entry.targets.map(player => <Participant key={player.slot} player={player}/>)}
            </div>}
            {!!districts.length && <div className="history-action-cards">
                {districts.map((type, index) => <RankEightDistrict key={index} type={type}/>)}
                {entry.result && <><span className="history-arrow">→</span><RankEightDistrict type={entry.result}/></>}
                <Tax amount={entry.tax}/>
            </div>}
        </>;
    }

    function HistoryTotal({label, entry}) {
        return <div className="history-action">
            <span>{label}</span>
            {entry ? <Resources entry={entry}/> : "—"}
            {entry?.target && <Participant player={entry.target}/>}
        </div>;
    }

    function Construction({entry}) {
        return <div className="history-build">
            <RankEightDistrict type={entry.district}/>
            {entry.framework && <small>(Строительные леса)</small>}
            <div className="history-payment" aria-label="Плата за строительство">
                <Amount value={entry.paid} icon="coin" label="золота" signed={false}/>
                <Tax amount={entry.tax}/>
            </div>
            {entry.refund != null && <small>Конфискация · возврат {entry.refund}</small>}
            {entry.taxPayer && <small>Налог уплатил {CitadelsSetup.characterNames[entry.taxPayer]}</small>}
        </div>;
    }

    function DistrictEffect({entry}) {
        const district = CitadelsSetup.districts[entry.district];
        const result = CitadelsSetup.districts[entry.result];
        const caption = districtNames[entry.district];
        return <div className="history-effect">
            <img src={district.image || "/citadels/cards/" + entry.district + ".jpg"} alt=""/>
            <div><strong>{district.name}</strong>{caption && <small>{caption}</small>}
                {entry.target && <Participant player={entry.target}/>}
            </div>
            {result && <span className="history-arrow">→</span>}
            <div className="history-effect-result">
                {result ? <>
                    <img src={result.image || "/citadels/cards/" + entry.result + ".jpg"} alt=""/>
                    <strong>{result.name}</strong>
                </> : <Resources entry={entry}/>}
            </div>
        </div>;
    }

    function Details({role, history, round}) {
        const {actions, builds, districts, rankEight, stolen} = history;
        const abilityRole = actions.find(action => action.type === "bewitch" && !action.missed)?.roles[0] || role;
        const abilities = visibleAbilities(actions, abilityRole);
        const income = actions.find(action => action.type === "income");
        const resource = actions.find(action => action.type === "resource");
        const colored = CitadelsSetup.hasColorIncome(role);
        return <>
            <header className="history-heading">{turnLabel(history, round)}</header>
            <section className={cs("history-role", {"has-rank-eight": !!rankEight})}>
                {rankEight ? <RankEightActionDetails action={rankEight}/> :
                    <RankEightPlayer character={role} slot={history.actorSlot}
                        name={playerName(history.actor, history.actorSlot)}/>}
                <div className="history-actions">
                    {!rankEight && <strong className="history-title">{CitadelsSetup.characterNames[role]}</strong>}
                    {stolen ? <div className="history-action">Украдена Ведьмой <Token role="1_2"/></div>
                        : abilities.map((action, index) => <Action key={index} entry={action}/>)}
                    {colored && <HistoryTotal label="Доход:" entry={stolen ? null : income}/>}
                    {!colored && income && <HistoryTotal label="Способность:" entry={income}/>}
                    <HistoryTotal label="Ресурс:" entry={resource}/>
                </div>
            </section>
            {!stolen && !!builds.length && <section aria-label="Построенные кварталы" className="history-builds">
                {builds.map((entry, index) => <Construction key={index} entry={entry}/>)}
            </section>}
            {!stolen && !!districts.length && <section aria-label="Способности кварталов" className="history-effects">
                {districts.map((entry, index) => <DistrictEffect key={index} entry={entry}/>)}
            </section>}
        </>;
    }

    return {Mark, TurnMarks, Details, hints};
})();

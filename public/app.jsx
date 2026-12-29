//const React = require('react');
//const ReactDOM = require('react-dom');
//const io = require('socket.io');

function makeId() {
    let text = "";
    const possible = "abcdefghijklmnopqrstuvwxyz0123456789";

    for (let i = 0; i < 5; i++)
        text += possible.charAt(Math.floor(Math.random() * possible.length));
    return text;
}

function sortDistrictIds(ids) {
    return ids.map((id, index) => ({id, index})).sort((a, b) => {
        const first = CitadelsSetup.districts[a.id], second = CitadelsSetup.districts[b.id];
        return first.cost - second.cost || Number(!!first.image) - Number(!!second.image) || a.index - b.index;
    }).map(entry => entry.id);
}

function specialDistrictsByCost(districts) {
    const ids = [...CitadelsSetup.uniqueIds, "stone_bridge"];
    return sortDistrictIds(districts ? ids.filter(id => id === "stone_bridge"
        ? districts.basic.stone_bridge > 0 : districts.unique[id] > 0) : ids);
}

function getInitialEditorSetup(players) {
    const setup = CitadelsSetup.getDefaultSetup(players);
    setup.districts.unique = CitadelsSetup.normalizeUniqueDistricts([
        "haunted_quarter", "keep", "framework", "arsenal", "observatory", "poor_house",
        "basilica", "museum", "well_of_wishes", "factory", "capitol", "necropolis",
        "forgery", "laboratory", "school_of_magic", "den_of_thieves", "dragon_gate",
        "great_wall", "library", "gold_mine", "catacombs", "architects_workshop",
        "winery", "mirror_hall", "divination_tower", "artisans_court", "judicial_chamber",
        "flea_market", "masons_guild", "philharmonic"
    ]);
    setup.metadata.presetId = null;
    return setup;
}

const cardImageVersions = {
    "1_4": 3, architects_workshop: 3, catacombs: 3, citadel: 2, conspirators_house: 3,
    divination_tower: 3, exchange: 2, flea_market: 2, haunted_quarter: 2, masons_guild: 2,
    mirror_hall: 2, papal_residence: 2, philharmonic: 3, poor_house: 4, seminary: 2,
    sloboda: 2, stone_bridge: 2
};
const resourceSettings = [
    ["resourceGold", "Монет при получении ресурса"],
    ["resourceCards", "Карт на выбор при получении ресурса"]
];

function cardImages(card, {isCharacter, isToken, district}) {
    if (district?.image && !district.fullCardImage) return {customFace: true};
    const id = isCharacter ? (card === "0_1" ? "card_back" : card) : card.type || "card_back";
    const folder = isCharacter ? "characters" : "cards";
    const path = district?.fullCardImage ? district.image : `/citadels/${folder}/${id}.jpg`;
    const version = cardImageVersions[id];
    const url = version ? `${path}?v=${version}` : path;
    // Separate cache keys keep Chromium from resampling the thumbnail from the zoomed image
    const preview = district ? `${url}${version ? "&" : "?"}zoom=1` : url;
    return {
        backgroundImage: isToken ? `url(/citadels/character-tokens/${id}.jpg)` : `url(${url})`,
        backgroundImageZoomed: `url(${preview})`
    };
}

function setupValueClass(value, standard) {
    if (!Number.isFinite(value) || !Number.isFinite(standard) || value === standard)
        return "setup-value-standard";
    return value < standard ? "setup-value-lower" : "setup-value-higher";
}

class Player extends React.Component {
    canGiveHost() {
        const {data, id} = this.props;
        return data.userId === data.hostId && data.userId !== id && CitadelsSetup.canReceiveHost(data, id);
    }

    render() {
        const
            data = this.props.data,
            game = this.props.game,
            id = this.props.id,
            isHost = data.userId === data.hostId,
            isBot = data.botIds?.includes(id),
            hasPlayer = id !== null;
        return (
            <div className={
                "player"
                + (!isBot && !~data.onlinePlayers.indexOf(id) && hasPlayer ? " offline" : "")
                + (id === data.userId ? " self" : "")
            }
                 onTouchStart={(e) => e.target.focus()}
                 data-playerId={id}>
                {data.namesHidden && hasPlayer && this.props.slot != null
                    ? <span className="cit-name-fog" role="img" aria-label={data.playerNames[id]}/>
                    : isBot ? <span className="cit-bot-name" title={data.playerNames[id]}>
                    <span className="player-name-text">{data.playerNames[id]}</span>
                    <BotIcon/>
                </span> : hasPlayer
                    ? (<PlayerName data={data} id={id} />)
                    : (data.teamsLocked
                        ? (<div className="slot-empty">Empty</div>)
                        : (<div className="join-slot-button"
                                onClick={() => this.props.handlePlayerJoin(this.props.slot)}>Занять</div>))}
                {(hasPlayer && (isHost || data.hostId === id))
                    ? (<div className="player-host-controls">
                        {this.canGiveHost() ?
                            (<i className="material-icons host-button"
                                title="Give host"
                                onClick={(evt) => game.handleGiveHost(id, evt)}>
                                vpn_key
                            </i>) : ""}
                        {isHost && data.userId !== id ?
                            (<i className="material-icons host-button"
                                title="Remove"
                                onClick={(evt) => game.handleRemovePlayer(id, evt)}>
                                delete_forever
                            </i>) : ""}
                        {(data.hostId === id) ? (
                            <i className="material-icons host-button inactive"
                               title="Game host">
                                stars
                            </i>
                        ) : ""}
                    </div>) : ""}
            </div>
        );
    }
}

function BotIcon() {
    return <svg className="cit-bot-icon" role="img" aria-label="Бот" viewBox="0 0 20 20"
                fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M10 3v3M1.5 10v3m17-3v3"/>
        <circle cx="10" cy="2.5" r="1.5" fill="currentColor" stroke="none"/>
        <rect x="3.5" y="6" width="13" height="11" rx="3"/>
        <path d="M7.5 10v1.5m5-1.5v1.5M9 14h2"/>
    </svg>;
}

class Spectators extends React.Component {
    render() {
        const
            data = this.props.data,
            game = this.props.game,
            handleSpectatorsClick = this.props.handleSpectatorsClick;
        return (
            <div
                onClick={handleSpectatorsClick}
                className="spectators panel">
                Наблюдают:
                {
                    data.spectators.length ? data.spectators.map(
                        (player, index) => (<Player key={index} data={data} id={player} game={game}/>)) : " ..."
                }
            </div>
        );
    }
}

function DistrictFace({district, inHand = false}) {
    if (district.fullCardImage)
        return <img className="district-face district-face-full-card" src={district.image} alt={district.name}/>;
    const typeNames = {4: "Дворянский", 5: "Церковный", 6: "Торговый", 8: "Воинский", 9: "Особый"};
    return <div className={"district-face district-face-kind-" + district.type}>
        <div className="district-face-heading"><strong>{district.name}</strong><span className="district-face-cost" title={inHand ? undefined : "Номинальная стоимость"}>{district.cost}</span></div>
        <img className="district-face-art" src={district.image} alt=""/>
        {district.type !== 0 ? <div className="district-face-type">{typeNames[district.type]}</div> : null}
        <div className="district-face-description">{district.description}</div>
    </div>;
}

function OriginalCharacterToken({card}) {
    return <div className="card-item-original" aria-hidden="true"
        style={{backgroundImage: `url(/citadels/character-tokens/${card}.jpg)`}}/>;
}

class Card extends React.Component {
    constructor(props) {
        super(props);
        this.state = {hint: null};
        this.hideHint = event => {
            if (event?.type === "scroll" && this.props.turnHistory) return;
            clearTimeout(this.hintTimer);
            if (this.state.hint) this.setState({hint: null});
        };
    }
    componentDidMount() {
        window.addEventListener("scroll", this.hideHint, true);
        window.addEventListener("resize", this.hideHint);
    }
    componentWillUnmount() {
        clearTimeout(this.hintTimer);
        window.removeEventListener("scroll", this.hideHint, true);
        window.removeEventListener("resize", this.hideHint);
        if (this.props.game.cardPress && this.props.game.cardPress.node === this.cardElement)
            this.props.game.handleBodyRelease();
    }
    componentDidUpdate(previous) {
        if (previous.turnHistory === this.props.turnHistory) return;
        if (!this.state.hint) {
            if (!previous.turnHistory && this.props.turnHistory && this.cardElement.matches(":hover:not(.zoomed)"))
                this.showHintAt();
            return;
        }
        if (!this.props.turnHistory) this.hideHint();
        else this.positionHint();
    }
    leaveHint() {
        if (this.hintElement?.scrollHeight > this.hintElement?.clientHeight && this.props.turnHistory)
            this.hintTimer = setTimeout(this.hideHint, 160);
        else this.hideHint();
    }
    moveHint(event) {
        clearTimeout(this.hintTimer);
        if (event.buttons || event.currentTarget.classList.contains("zoomed") || event.target.closest(".card-zoom-button")) {
            this.hideHint();
            return;
        }
        this.showHintAt(event.clientX, event.clientY);
    }
    showHintAt(x, y) {
        const anchored = !!this.props.turnHistory;
        if (anchored && this.state.hint) return;
        const hint = anchored ? {left: 0, top: 0, visibility: "hidden"} : {left: x + 16, top: y + 18};
        this.setState({hint}, () => this.positionHint(x, y));
    }
    positionHint(x = 0, y = 0) {
        if (!this.hintElement) return;
        const rect = this.hintElement.getBoundingClientRect();
        let left = x + 16, top = y + rect.height + 18 < window.innerHeight - 8 ? y + 18 : y - rect.height - 12;
        const hint = {};
        if (this.props.turnHistory) {
            const token = this.cardElement.getBoundingClientRect();
            const beside = token.left >= rect.width + 18 && window.innerWidth > 750;
            left = beside ? token.left - rect.width - 10 : token.right - rect.width;
            top = beside ? token.top + (token.height - rect.height) / 2 : token.bottom + 8;
            if (this.hintElement.scrollHeight > this.hintElement.clientHeight) hint.pointerEvents = "auto";
        }
        hint.left = Math.max(8, Math.min(left, document.documentElement.clientWidth - rect.width - 8));
        hint.top = Math.max(8, Math.min(top, window.innerHeight - rect.height - 8));
        this.setState({hint});
    }
    renderMirrorTransformation(animation, instanceId) {
        if (!animation) return null;
        return <div className="mirror-transformation" aria-hidden="true"
                    onAnimationEnd={event => {
                        if (event.target === event.currentTarget && event.animationName === "mirror-veil")
                            this.props.game.finishMirrorAnimation(instanceId);
                    }}>
            <img className="mirror-transformation-source" src="/citadels/cards/mirror_hall.jpg" alt=""/>
            <div className="mirror-transformation-dark"/>
            <div className="mirror-transformation-light"/>
        </div>;
    }
    render() {
        const
            game = this.props.game,
            type = this.props.type,
            isCharacter = type === "character",
            data = this.props.game.state,
            portraitState = (this.props.portrait && data.finishingRound) || data,
            originalCard = this.props.card,
            isToken = this.props.isToken,
            isSetupPreview = this.props.isSetupPreview,
            card = (originalCard === "1_2" && portraitState.witchedstate === 1 && !isToken && !isSetupPreview) ? portraitState.witched : originalCard,
            cardType = card.type,
            district = !isCharacter && CitadelsSetup.districts[cardType],
            {customFace, backgroundImage, backgroundImageZoomed} = cardImages(card, {isCharacter, isToken, district}),
            cardChosen = this.props.play === undefined && data.userAction != null && data.cardChosen.includes(this.props.id),
            blackmailedChosen = data.cardChosen.includes(card) && !isToken,
            magistrateNotChosen = data.player && data.player.action === 'magistrate-action' && data.cardChosen.indexOf(card) > 0 && !isToken,
            diplomatCard = data.player && data.player.action === 'diplomat-action' && this.props.play && !isCharacter
                && data.cardChosen[0] === this.props.slot && data.cardChosen[1] === this.props.id,
            currentCharacter = isToken && (data.phase === 2 || data.phase === 3) && data.currentCharacter === card,
            isSecretVault = card.type === "secret_vault",
            decorationCount = card.decoration === true ? 1 : (card.decoration || 0);
        const sourceSelected = this.props.play && this.props.slot === data.userSlot && data.districtSource === this.props.id;
        const mirrorAnimation = this.props.play && data.mirrorAnimations && data.mirrorAnimations[card.instanceId];
        const theaterSelected = this.props.play && data.phase === 1.5 && this.props.slot === data.currentPlayer
            && data.theaterAction && data.theaterAction.sourceIndex === this.props.id;
        const activeAssignment = this.props.play && (data.conspiratorEffects || []).some(effect =>
            (effect.sourceSlot === undefined ? effect.ownerSlot : effect.sourceSlot) === this.props.slot && effect.sourceIndex === this.props.id);
        const banSource = this.props.play && card.type === "judicial_chamber" && (data.buildingBanSources || []).find(effect =>
            (effect.sourceSlot === undefined ? effect.ownerSlot : effect.sourceSlot) === this.props.slot && effect.sourceIndex === this.props.id);
        const activeBan = !!banSource && data.phase !== 0 && data.buildingBan && banSource.round === data.roundNumber;
        const pendingBan = !!banSource && data.phase !== 0 && data.nextRoundBuildingBan && banSource.round === data.roundNumber + 1;
        const spentBan = this.props.play && card.type === "judicial_chamber" && card.judicialUsed && !activeBan && !pendingBan;
        const discount = !isCharacter && !isSecretVault && !this.props.play && Number.isFinite(card.buildDiscount) ? Math.max(0, card.buildDiscount) : 0;
        const markers = <>
            {this.props.setupCopies > 1 && <span className={cs("setup-stack-count", {"setup-stack-comparison": this.props.setupStandardCopies !== undefined})} aria-hidden="true">×{this.props.setupStandardCopies === undefined ? this.props.setupCopies : <SetupValue value={this.props.setupCopies} standard={this.props.setupStandardCopies}/>}</span>}
            {this.props.inHand && data.phase > 0 && data.player?.shamanGiftIndex === this.props.id
                ? <span aria-hidden="true" className={"shaman-gift-glint shaman-kind-" + CitadelsSetup.getDistrictType(card)}/> : null}
            {discount > 0 ? <span className="district-discount-marker" aria-label={"Постоянная скидка на строительство: " + discount}>
                <span className="district-discount-coin" aria-hidden="true"/><strong>−{discount}</strong>
            </span> : null}
            {activeBan || pendingBan || spentBan ? <span className={cs("judicial-state-marker", {active: activeBan, pending: pendingBan, spent: spentBan})}
                aria-label={activeBan ? "Запрет строительства действует" : pendingBan ? "Запрет строительства в следующем раунде" : "Способность использована"}>
                <i className="material-icons" aria-hidden="true">{activeBan ? "gavel" : pendingBan ? "hourglass_full" : "lock"}</i>
            </span> : null}
        </>;
        const targetPreview = this.props.play
            ? game.getRankEightTarget(this.props.slot, this.props.id) || game.getRestorerTarget(this.props.slot, this.props.id)
            : null;
        const mirrorTarget = data.userAction === "mirror_hall" && this.props.play ? game.getMirrorTargetStatus(this.props.slot, this.props.id) : null;
        const handBuildBlocked = this.props.inHand && game.isHandBuildTargetBlocked(this.props.id);
        const handBuild = this.props.inHand && game.getHandBuildStatus(this.props.id);
        const hints = this.props.turnHistory ? CitadelsRoleHistory.hints(card, this.props.turnHistory, data.roundNumber) : [];
        if (activeAssignment && card.type === "conspirators_house" && this.props.slot === data.userSlot) {
            for (const target of data.player?.conspiratorTargets || []) {
                if (target.sourceIndex === this.props.id)
                    hints.push("Выбранный персонаж — " + CitadelsSetup.characterNames[target.characterId]);
            }
        }
        if (mirrorTarget && mirrorTarget.reason) hints.push(mirrorTarget.reason);
        if (targetPreview) {
            if (targetPreview.reason) hints.push(targetPreview.reason);
            if (targetPreview.cost != null) hints.push("Плата: " + targetPreview.cost + " золота");
            if (targetPreview.reserve != null) hints.push("Нужен запас " + targetPreview.reserve + " золота. Владелец получит " + targetPreview.compensation + " из банка.");
            if (targetPreview.details && (!targetPreview.reason || targetPreview.reserve != null)) hints.push(targetPreview.details);
        }
        if (this.props.play && card.type === "poor_house")
            hints.push("Запас: " + CitadelsSetup.getPoorHouseGold(card));
        if (this.props.play && card.type === "catacombs")
            hints.push("Запас: " + CitadelsSetup.getCatacombsGold(card));
        if (this.props.play && card.type === "winery") hints.push("Выдержка: " + (card.wineAge || 0) + "/5" + (card.wineAge >= 5 ? " · +3 очка" : ""));
        if (this.props.play && card.type === "judicial_chamber") {
            const previewDestruction = targetPreview && data.player.action === "warlord-action" && data.buildingBan;
            if (previewDestruction) hints.push("После разрушения Палаты действующий запрет на строительство сохранится до конца раунда.");
            if (!activeBan || !previewDestruction)
                hints.push(activeBan ? "Запрет строительства действует в этом раунде" : pendingBan ? "Запрет строительства начнётся в следующем раунде" : card.judicialUsed ? "Способность использована" : "Запрет доступен");
        }
        const districtGlows = (this.props.districtEffects || []).map(effect => <span key={effect.id} aria-hidden="true"
            className={"income-source-glow " + districtEffectColor(effect.district)}/>);
        return (
            <div className={cs(type, "card-item", {
                "card-chosen": this.props.selected || cardChosen || blackmailedChosen || diplomatCard,
                "card-not-chosen": magistrateNotChosen,
                "card-wizard": card.wizard,
                "current-character": currentCharacter,
                "secret-vault": isSecretVault,
                "decoration": decorationCount,
                "in-action": !isCharacter && ((sourceSelected && data.userAction) || theaterSelected || (data.buildTarget === this.props.id && this.props.inHand)),
                "custom-district": !!customFace,
                "district-deferred-active": !!activeAssignment,
                "judicial-active": !!activeBan,
                "judicial-pending": !!pendingBan,
                "judicial-spent": !!spentBan,
                "hand-card": !!this.props.inHand,
                "hand-can-build": handBuild && !handBuild.reason && !handBuild.requiresFramework && !handBuildBlocked
                    && (!data.userAction || data.userAction === "framework"),
                "has-build-discount": discount > 0,
                "district-copy-unavailable": !!(mirrorTarget && !mirrorTarget.available) || !!handBuildBlocked || !!(targetPreview && !targetPreview.available),
                "witched-state": !isSetupPreview && !isToken && portraitState.witchedstate === 1 && originalCard === portraitState.witched
            })}
                 ref={node => this.cardElement = node}
                 style={{backgroundImage}}
                 data-mirror-start={mirrorAnimation ? mirrorAnimation.startedAt : undefined}
                 data-city-card={this.props.play ? card.instanceId : undefined}
                 aria-label={this.props.turnHistory ? hints.join(". ") : isCharacter ? CitadelsSetup.characterNames[card] :
                     this.props.setupCopies > 1 ? district.name + ", количество: " + this.props.setupCopies : district?.name}
                 tabIndex={this.props.turnHistory ? 0 : undefined}
                 aria-describedby={this.props.turnHistory && this.state.hint ? "history-" + card : undefined}
                 onFocus={this.props.turnHistory ? event => {
                     const rect = event.currentTarget.getBoundingClientRect();
                     this.showHintAt(rect.left, rect.bottom);
                 } : undefined}
                 onBlur={this.props.turnHistory ? this.hideHint : undefined}
                 onKeyDown={this.props.turnHistory ? event => {
                     if (event.key === "Escape") this.hideHint();
                     if (this.hintElement && ["ArrowUp", "ArrowDown"].includes(event.key)) {
                         event.preventDefault();
                         this.hintElement.scrollBy(0, event.key === "ArrowDown" ? 48 : -48);
                     }
                 } : undefined}
                 title={this.props.inHand ? game.getHandBuildHint(this.props.id, handBuild) : undefined}
                 onMouseMove={!this.props.inHand && hints.length ? event => this.moveHint(event) : undefined}
                 onMouseLeave={() => this.leaveHint()}
                 onPointerDown={(e) => {this.hideHint(); if (card !== "0_1") game.handleCardPress(e);}}
                 onClick={(e) => game.handleCardClick(e, this.props.onClick)}>
                {customFace ? <DistrictFace district={district} inHand={this.props.inHand}/> : null}
                {this.props.incomeSource && <span key={this.props.incomeSource.turnId} aria-hidden="true"
                    className={"income-source-glow income-color-" + this.props.incomeSource.color}/>}
                {districtGlows}
                {this.renderMirrorTransformation(mirrorAnimation, card.instanceId)}
                {card !== "0_1" ? (<div className="card-zoom-button material-icons"
                                        onPointerDown={(e) => {this.hideHint(); game.handleCardZoomClick(e);}}
                                        onClick={(e) => {e.stopPropagation(); e.preventDefault();}}>search</div>) : ""}
                {card !== "0_1" ? (<div className={`card-item-zoomed`}
                                        style={{backgroundImage: backgroundImageZoomed}}>
                    {customFace ? <DistrictFace district={district} inHand={this.props.inHand}/> : null}
                    {this.renderMirrorTransformation(mirrorAnimation, card.instanceId)}
                    {districtGlows}
                    {markers}
                    {originalCard !== card && <OriginalCharacterToken card={originalCard}/>}
                </div>) : ""}
                {markers}
                {decorationCount ? <div className="decoration-coin" style={{top: `${20 * card.cost}px`}}>
                    {decorationCount > 1 ? <span className="decoration-count">{decorationCount}</span> : ""}
                </div> : ""}
                {card === "9_3" && isToken ? <div className={cs("tax-counter", {empty: !data.tax})}>
                    <div className="tax-counter-coin"/>
                    <div className="tax-counter-value">{data.tax || 0}</div>
                </div> : ""}
                {activeAssignment ? <div className="district-secret-token" title="Тайное назначение действует на следующий раунд">Цель выбрана</div> : null}
                {card.exposition ? <div className="exposition-count">
                    <i className="material-icons">content_copy</i> {card.exposition.length}
                </div> : ""}
                {!this.props.inHand && this.state.hint && hints.length ? ReactDOM.createPortal(
                    <div role="tooltip" className={cs("card-cursor-tooltip", {"role-history-tooltip": this.props.turnHistory})}
                        id={this.props.turnHistory ? "history-" + card : undefined}
                        onMouseEnter={() => clearTimeout(this.hintTimer)}
                        onMouseMove={event => event.stopPropagation()}
                        onPointerDown={event => event.stopPropagation()}
                        onClick={event => event.stopPropagation()}
                        ref={element => this.hintElement = element} style={this.state.hint}>
                        {this.props.turnHistory ? <CitadelsRoleHistory.Details role={card} history={this.props.turnHistory} round={data.roundNumber}/>
                            : hints.filter(Boolean).map((hint, index) => <div key={index}>{hint}</div>)}
                    </div>, document.body) : null}
                {originalCard !== card && !this.props.portrait && <OriginalCharacterToken card={originalCard}/>}
            </div>
        );
    }
}

class TimerDisplay extends React.Component {
    constructor() {
        super();
        this.state = {now: Date.now()};
    }

    componentDidMount() {
        this.interval = setInterval(() => this.setState({now: Date.now()}), 1000);
    }

    componentWillUnmount() {
        clearInterval(this.interval);
    }

    render() {
        const
            data = this.props.data,
            timer = data.timer;
        if (!timer || !timer.endsAt)
            return null;
        const
            serverOffset = (data.serverTime || this.state.now) - (data.serverReceivedAt || this.state.now),
            remainingMs = Math.max(0, timer.endsAt - (this.state.now + serverOffset)),
            totalSeconds = Math.ceil(remainingMs / 1000),
            minutes = Math.floor(totalSeconds / 60),
            seconds = totalSeconds % 60,
            value = `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
        return <div className={cs("timer-display", {
            "timer-warning": remainingMs <= 10000
        })}>{value}</div>;
    }
}

function districtEffectColor(type) {
    if (["architects_workshop", "masons_guild", "museum", "flea_market"].includes(type)) return "resource-special";
    return ["park", "forgery", "den_of_thieves"].includes(type) ? "resource-cards" : "resource-gold";
}

class PayoutLayer extends React.Component {
    componentDidMount() {
        this.fitAmounts();
        this.resize = new ResizeObserver(() => {
            if (this.layer && this.layer.clientWidth !== this.width) this.fitAmounts();
        });
        this.resize.observe(this.layer);
    }

    componentWillUnmount() {
        this.resize.disconnect();
    }

    getSnapshotBeforeUpdate() {
        return new Map(Array.from(this.layer.children, row =>
            [row, {bounds: row.firstElementChild.getBoundingClientRect(), text: row.textContent}]));
    }

    componentDidUpdate(_props, _state, previous) {
        const rows = Array.from(this.layer.children);
        if (rows.length === previous.size && rows.every(row => previous.get(row)?.text === row.textContent)) return;
        this.fitAmounts();
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        for (const row of rows) {
            const before = previous.get(row)?.bounds;
            if (!before) continue;
            const position = row.firstElementChild;
            position.getAnimations?.().forEach(animation => animation.cancel());
            const after = position.getBoundingClientRect();
            const dx = before.left - after.left + (before.width - after.width) / 2;
            const scale = after.width ? before.width / after.width : 1;
            if (!reduced && before.width && (Math.abs(dx) > .5 || Math.abs(scale - 1) > .01))
                position.animate?.([{transform: `translateX(${dx}px) scale(${scale})`}, {transform: "none"}], {duration: 160, easing: "ease-out"});
        }
    }

    fitAmounts() {
        const layer = this.layer, rows = Array.from(layer.children);
        this.width = layer.clientWidth;
        layer.style.removeProperty("--payout-font-size");
        if (!rows.length || !this.width) return;
        // Measure the full labels, including their icons, before fitting them on one centerline.
        const naturalWidth = rows.reduce((sum, row) => sum + row.getBoundingClientRect().width, 0);
        const available = Math.max(1, this.width - (rows.length - 1) * parseFloat(getComputedStyle(layer).columnGap));
        if (naturalWidth > available) {
            const baseSize = parseFloat(getComputedStyle(rows[0].querySelector(".income-amount")).fontSize);
            layer.style.setProperty("--payout-font-size", (baseSize * available / naturalWidth) + "px");
        }
    }

    render() {
        return <div className="payout-layer" ref={node => this.layer = node}>{this.props.children}</div>;
    }
}

function PayoutAmount({income, source = "district", order = income.order}) {
    const cards = {count: income.cards, label: "Карт", icon: "card"}, gold = {count: income.gold, label: "Золота", icon: "coin"};
    const resources = (income.district || income.role === "5_3" ? [gold, cards] : [cards, gold]).concat({count: income.points, label: "Особых очков"})
        .filter(resource => resource.count).map(resource => ({...resource, amount: (resource.count > 0 ? "+" : "−") + Math.abs(resource.count)}));
    if (income.exchanged) resources.push({amount: String(income.exchanged), label: "Заменено карт", icon: "card-exchange"});

    let effectClass = "income-color-" + income.color;
    if (source !== "district") effectClass = income.gold ? "resource-gold" : "resource-cards";
    if (["6_1", "6_2", "6_4"].includes(income.role)) effectClass = "resource-trade";
    if (Number.isInteger(income.fromSlot)) effectClass = "income-color-5";
    if (income.district && !income.exchanged) effectClass = income.district === "architects_workshop" ? "resource-gold" : districtEffectColor(income.district);
    if (income.points && !income.gold && !income.cards) effectClass = "resource-special";
    const spyGain = income.role === "2_3";
    const glow = (!income.district || income.exchanged) && source !== "district" && source !== "token" && !spyGain;
    return <div style={{order}} className={cs("income-flight", effectClass, {"resource-payout": glow, "ability-payout": source === "ability" || spyGain,
        "receipt-payout": source === "receipt", "tax-payout": source === "token"})}>
        <span className="payout-position">
            <span className="income-amount" role="img" aria-label={resources.map(({label, amount}) => label + " " + amount).join(", ")}>
                {resources.map(({label, amount, icon}) => <span key={label} className="income-resource">
                    {amount}{icon ? <img src={`/citadels/icons/${icon}.svg`} width={icon === "card" ? 203 : 170} height={icon === "card" ? 269 : 170} alt=""/> : <small>оч.</small>}
                </span>)}
            </span>
        </span>
        {glow && <span className="resource-payout-glow" aria-hidden="true"/>}
    </div>;
}

class PlayerSlot extends React.Component {
    render() {
        const
            data = this.props.data,
            slot = this.props.slot,
            game = this.props.game,
            player = data.playerSlots[slot],
            districts = game.getDisplayedDistricts(slot),
            portraits = data.finishingRound || data,
            ownRoles = data.finishingRound ? (data.finishingRound.viewerSlot === slot && data.finishingRound.ownRoles) : data.player?.character,
            character = player === data.userId && ownRoles ? ownRoles : portraits.playerCharacter[slot],
            magicianAction = data.player && data.player.action === 'magician-action' && data.phase === 2,
            theaterAction = data.player && data.player.action === 'theater-action' && data.phase === 1.5 && data.playerChosen === null,
            wizardAction = data.player && data.player.action === 'wizard-player-action' && data.phase === 2,
            emperorAction = data.player && ['emperor-action', 'emperor-nores-action'].includes(data.player.action) && data.phase === 2 && data.playerChosen === null,
            abbatAction = data.player && data.player.action === 'abbat-action' && data.phase === 2,
            cardinalActionPlayer = data.player && data.userAction === 'cardinal-action-player' && data.phase === 2,
            spyAction = data.player && data.player.action === 'spy-action' && data.phase === 2,
            maxMoney = Math.max(...Object.values(data.playerGold)),
            isBigMoney = data.playerGold[slot] === maxMoney && data.playerGold[data.userSlot] !== maxMoney,
            playerChosen = data.playerChosen === slot || data.puppeteerTarget?.slot === slot,
            swapMark = (portraits.puppeteerMarks || []).find(mark => mark.slot === slot),
            income = data.incomeEffect?.slot === slot ? data.incomeEffect : null,
            resource = data.resourceEffect?.slot === slot ? data.resourceEffect : null,
            ability = data.abilityEffect?.slot === slot ? data.abilityEffect : null,
            receipts = (data.receiptEffects || []).filter(receipt => receipt.slot === slot),
            payment = data.emperorPayment,
            pendingAmount = payment?.slot === slot ? -1 : payment?.targetSlot === slot ? 1 : 0,
            portraitReceipts = receipts.filter(receipt => receipt.gold || receipt.cards || receipt.points || receipt.exchanged),
            previousRoles = [...new Set(receipts.filter(receipt => receipt.role === "2_3" || receipt.gold || receipt.cards || receipt.points || receipt.exchanged)
                .filter(receipt => receipt.character ? !character?.includes(receipt.character) : !character?.length)
                .map(receipt => receipt.character || "0_1"))],
            score = data.playerScore[slot],
            isMyTurn = slot === data.currentPlayer,
            canSeatBot = data.phase > 0 && player === null && data.userId === data.hostId &&
                Array.isArray(data.playerCharacter[slot]),
            showRemoval = data.userId === data.hostId && CitadelsSetup.canShowSlotRemoval(data, slot),
            removalBlock = showRemoval && CitadelsSetup.getSlotRemovalBlock(data, slot),
            winnerPlayers = data.winnerPlayers || [],
            isWinner = slot === data.winnerPlayer || winnerPlayers.includes(slot);
        return (
            <div className={cs(`player-slot`, `player-slot-${slot}`, {
                "my-turn": isMyTurn,
                "winner": isWinner,
                "player-chosen": playerChosen,
                "puppeteer-selected": data.puppeteerTarget?.slot === slot,
                "puppeteer-swapped": !!swapMark,
                "hasCrown": data.king === slot,
                "seer-return": slot === data.seerReturnSlot,
                "target": slot === data.targetSlot
            })}>
                <div className="profile">
                    <div className="profile-bg"/>
                    <div className={cs("profile-head", {"cit-vacant-seat": canSeatBot})}>
                        <div className={cs("citadels-profile-name", {"with-slot-removal": showRemoval})} data-citadels-name-slot={slot}>
                            {player === null && isMyTurn && data.phase > 0 && data.userId === data.hostId ?
                                <button type="button" className="skip-empty-turn" title="Скип хода" aria-label="Скип хода"
                                        onClick={() => game.socket.emit("skip-empty-turn", slot, data.stateRevision)}>
                                    <i className="material-icons" aria-hidden="true">block</i>
                                </button> : null}
                            <Player id={player} data={data} slot={slot}
                                    game={game}
                                    handlePlayerJoin={(slot) => game.handlePlayerJoin(slot)}/>
                            {showRemoval && <span className="citadels-slot-removal" tabIndex={removalBlock ? 0 : undefined}
                                aria-label={removalBlock ? "Удалить слот" : undefined}
                                aria-describedby={removalBlock ? "slot-removal-reason-" + slot : undefined}>
                                <button type="button" title="Удалить слот" aria-label="Удалить слот" disabled={!!removalBlock} onClick={() => {
                                    const revision = data.stateRevision;
                                    popup.confirm({content: "Удалить слот " + (slot + 1) + "? Город и рука уйдут в сброс. Вернуть слот в эту партию будет нельзя.",
                                        default_btns: {ok: "Удалить", cancel: "Отмена"}},
                                        evt => evt.proceed && game.socket.emit("remove-empty-slot", slot, revision));
                                }}><svg className="citadels-sweep-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none"
                                    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                                    <g className="citadels-sweep-broom">
                                        <path d="m18 3-7 9M9 10l5 4-2 3-5-4z"/>
                                        <path d="m7 13 5 4-2 5-8-6z" fill="currentColor" fillOpacity=".25"/>
                                        <path d="m7 16-2 2m4 0-2 2"/>
                                    </g>
                                    <path className="citadels-sweep-dust" d="M16 18h5m-6 3h3"/>
                                </svg></button>
                                {removalBlock && <span role="tooltip" className="citadels-slot-removal-reason"
                                    id={"slot-removal-reason-" + slot}>{removalBlock}</span>}
                            </span>}
                        </div>
                        {canSeatBot && <button type="button" className="cit-seat-bot" aria-label="Посадить бота"
                                onClick={() => game.socket.emit("add-bot", slot, data.stateRevision)}>
                            Посадить бота <BotIcon/>
                        </button>}
                        {data.timer && data.timer.ownerSlot === slot ? <TimerDisplay data={data}/> : null}
                    </div>
                    <div className="characters-list">
                        {[...(character || []), ...previousRoles].map((card, id) => (
                            <div className={cs("character-container", {"payout-previous-role": id >= (character?.length || 0)})}
                                 data-character={card || undefined} key={card || "hidden-" + id}>
                                <Card card={card || "0_1"} type="character" game={game} portrait/>
                                {card === "1_2" && portraits.witchedstate === 1 && <OriginalCharacterToken card={card}/>}
                                <PayoutLayer>
                                    {income && income.character === card && <PayoutAmount key={"income-" + income.turnId} income={income} order={game.payouts.get("incomeEffect")?.order}/>}
                                    {resource && resource.character === card && <PayoutAmount key={"resource-" + resource.turnId} income={resource} source="resource" order={game.payouts.get("resourceEffect")?.order}/>}
                                    {ability && ability.character === card && <PayoutAmount key={"ability-" + ability.turnId} income={ability} source="ability" order={game.payouts.get("abilityEffect")?.order}/>}
                                    {portraitReceipts.filter(receipt => receipt.character ? receipt.character === card :
                                        character?.length ? id === 0 : card === "0_1").map(receipt =>
                                        <PayoutAmount key={receipt.id} income={receipt} source="receipt"/>)}
                                </PayoutLayer>
                            </div>
                        ))}
                        {magicianAction && slot != data.userSlot ?
                            <button onClick={() => game.handleMagician(slot, [])}>Обменяться картами</button>
                            : null}
                        {theaterAction && slot != data.userSlot ?
                            <button onClick={() => game.handleTheater(slot, [])}>Обменяться персонажем</button>
                            : null}
                        {game.isPuppeteerTarget(slot) ?
                            <button onClick={() => game.handlePuppeteerTarget(slot)}>
                                {playerChosen ? "Снять выбор" : data.puppeteerTarget ? "Выбрать вторым" : "Выбрать для обмена"}
                            </button> : null}
                        {!data.userAction && game.canPredictPuppeteerRole(slot) ?
                            <button onClick={() => game.handlePuppeteerPrediction(slot)}>Предсказать</button> : null}
                        {wizardAction && slot != data.userSlot && data.playerHand[slot] ?
                            <button onClick={() => game.handleWizard(slot)}>Отобрать карту</button>
                            : null}
                        {data.player && data.player.action === "shaman-target" && data.phase === 2
                            && data.currentPlayer === data.userSlot && slot !== data.userSlot && data.playerHand[slot] > 0 ?
                            <button onClick={() => game.socket.emit("shaman-target", slot, data.turnId)}>Посмотреть руку</button>
                            : null}
                        {emperorAction && slot != data.userSlot && slot != data.king ?
                            <button onClick={() => game.handleEmperor(slot, null)}>Отдать корону</button>
                            : null}
                        {abbatAction && slot != data.userSlot && isBigMoney ?
                            <button onClick={() => game.handleAbbat(slot)}>Забрать монету</button>
                            : null}
                        {spyAction && slot != data.userSlot && data.playerHand[slot] ?
                            <button onClick={() => game.handleSpy(slot)}>Посмотреть карты</button>
                            : null}
                        {cardinalActionPlayer && slot != data.userSlot && game.isCardinalActionAvailable(data.buildTarget, slot) ?
                            <button onClick={() => game.handleCardinalActionPlayer(slot)}>Выбрать покупателя</button>
                            : null}
                    </div>
                    {swapMark?.predicted && <span className={cs("puppeteer-prediction", {revealed: !!swapMark.guess})}
                        role="img" aria-label={swapMark.guess ? "Предсказание Кукловода — " + CitadelsSetup.characterNames[swapMark.guess] : "Закрытое предсказание Кукловода"}>
                        <img src="/citadels/character-tokens/1_4.jpg" alt=""/>
                        {swapMark.guess && <img className="prediction-face" src={`/citadels/character-tokens/${swapMark.guess}.jpg`} alt=""/>}
                    </span>}
                    {data.playerCharacter[slot] ?
                        <div className='resources'>
                            <div className="rs-block gold">
                                <div className="resource-count">{Math.max(0, (data.playerGold[slot] || 0) + (payment?.payment === "coin" ? pendingAmount : 0))}</div>
                            </div>
                            <div className="rs-block hand">
                                <div className="resource-count">{Math.max(0, (data.playerHand[slot] || 0) + (payment?.payment === "card" ? pendingAmount : 0))}</div>
                            </div>
                            {data.king == slot ?
                                <div className="profile-crown"><img src="/citadels/icons/crown.svg" alt=""/></div>
                                : null}
                        </div>
                        : null}

                </div>
                {data.phase > 0 && player != null &&
                    <CitadelsEmoteUI.Seat key={player} user={player} slot={slot} own={player === data.userId}/>}
                <div className='districts'>
                    <div className="districts-bg"/>
                    <div className='cards-list' style={{"--city-card-gaps": Math.max(1, (districts || []).length - 1)}}>
                        {districts && districts.map((card, id) => (
                            <Card key={card.instanceId || id} id={id} card={card} type="card" game={game} slot={slot} play={true}
                                  incomeSource={income?.sources.includes(card.instanceId) ? income : null}
                                  districtEffects={receipts.filter(receipt => receipt.district && receipt.district !== "den_of_thieves"
                                      && (receipt.sourceId === card.instanceId || receipt.sources?.includes(card.instanceId)))}
                                  onClick={card.scoreOnly ? undefined : () => game.handleClickBuilding(slot, id)}/>
                        ))}
                    </div>
                    {score != null ?
                        <div className="score-block">
                            <div className="score"><span>Очки: {score}</span><CityScoreHelp data={data} slot={slot}/></div>
                        </div>
                        : null}
                </div>
            </div>
        )
    }
}

class SetupHelp extends React.Component {
    constructor(props) {
        super(props);
        this.state = {open: false, left: 8, top: 8};
        this.close = () => this.setState({open: false});
    }
    componentDidMount() {
        window.addEventListener("resize", this.close);
        window.addEventListener("scroll", this.close, true);
    }
    componentWillUnmount() {
        window.removeEventListener("resize", this.close);
        window.removeEventListener("scroll", this.close, true);
    }
    show() {
        this.setState({open: true}, () => {
            if (!this.button || !this.tip) return;
            const anchor = this.button.getBoundingClientRect();
            const tip = this.tip.getBoundingClientRect();
            const width = document.documentElement.clientWidth, height = window.innerHeight;
            const left = Math.max(8, Math.min(anchor.right - tip.width, width - tip.width - 8));
            const below = anchor.bottom + 8;
            const top = Math.max(8, Math.min(below + tip.height <= height - 8 ? below : anchor.top - tip.height - 8, height - tip.height - 8));
            this.setState({left, top});
        });
    }
    render() {
        return <span className="setup-help-anchor" onMouseEnter={() => this.show()} onMouseLeave={this.close}>
            <button type="button" ref={button => this.button = button}
                    aria-label="Совет по расширенным настройкам" aria-describedby="advanced-settings-help"
                    onFocus={() => this.show()} onBlur={this.close}
                    onKeyDown={event => {if (event.key === "Escape") this.close();}}
                    onClick={() => this.show()}>ⓘ</button>
            {this.state.open ? ReactDOM.createPortal(
                <span id="advanced-settings-help" role="tooltip" className="setup-help-tooltip"
                      ref={tip => this.tip = tip} style={{left: this.state.left, top: this.state.top}}>
                    Если у вас мало опыта, оставьте настройки по умолчанию
                </span>, document.body) : null}
        </span>;
    }
}

class CityScoreHelp extends SetupHelp {
    render() {
        const {data, slot} = this.props;
        const details = CitadelsSetup.getPlayerScoreDetails(data, slot);
        if (!details) return null;
        const tooltipId = "city-score-" + slot;
        const cityLimit = data.citySize || CitadelsSetup.getCitySize(data.playerSlots.filter(id => id !== null).length, data.gameSetup && data.gameSetup.rules);
        const bonusIcons = {all_colors: "palette", first_city: "flag", completed_city: "flag"};
        const cityBonuses = details.bonuses.filter(bonus => bonusIcons[bonus.id]);
        const otherBonuses = details.bonuses.filter(bonus => !bonusIcons[bonus.id]);
        return <span className="setup-help-anchor city-score-help" onMouseEnter={() => this.show()} onMouseLeave={this.close}>
            <button type="button" ref={button => this.button = button} aria-label="Пояснение очков города"
                aria-describedby={this.state.open ? tooltipId : undefined} onFocus={() => this.show()} onBlur={this.close}
                onKeyDown={event => {if (event.key === "Escape") this.close();}} onClick={() => this.show()}>
                <i className="material-icons" aria-hidden="true">info_outline</i>
            </button>
            {this.state.open ? ReactDOM.createPortal(
                <div id={tooltipId} role="tooltip" className="setup-help-tooltip city-score-tooltip" ref={tip => this.tip = tip}
                    style={{left: this.state.left, top: this.state.top}}>
                    <div className="city-score-row">
                        <i className="material-icons" aria-hidden="true">location_city</i>
                        <span>Число кварталов: <strong>{details.citySize}/{cityLimit}</strong></span>
                    </div>
                    <div className="city-score-nominal">Номинальная стоимость построек: <strong>{details.nominal}</strong></div>
                    <div className="city-score-bonuses">
                        <div className="city-score-bonuses-title">Бонусы{details.bonuses.length ? "" : ": нет"}</div>
                        {cityBonuses.map(bonus => <div className="city-score-row" key={bonus.id}>
                            <i className="material-icons" aria-hidden="true">{bonusIcons[bonus.id]}</i>
                            <span>{bonus.label} <strong>+{bonus.points}</strong></span>
                        </div>)}
                        {otherBonuses.length ? <div className="city-score-district-bonuses">
                            {otherBonuses.map(bonus => bonus.label + "\u00a0+" + bonus.points).join(", ")}
                        </div> : null}
                    </div>
                </div>, document.body) : null}
        </span>;
    }
}

function BasicDeckTabs({id, panelId, group, summary, standard, onSelect}) {
    const groups = CitadelsSetup.groups.filter(item => item.type !== 0);
    function moveFocus(event, index) {
        const next = {
            ArrowRight: (index + 1) % groups.length,
            ArrowLeft: (index + groups.length - 1) % groups.length,
            Home: 0, End: groups.length - 1
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        event.currentTarget.parentElement.children[next].focus();
        onSelect(groups[next].type);
    }
    return <div className="basic-deck-tabs" role="tablist" aria-label="Типы базовых кварталов">
        {groups.map((item, index) =>
            <button key={item.type} id={id + "-tab-" + item.type} type="button" role="tab"
                    className={"basic-deck-tab district-kind-" + item.type}
                    aria-selected={group === item.type} aria-controls={panelId}
                    tabIndex={group === item.type ? 0 : -1}
                    onClick={() => onSelect(item.type)} onKeyDown={event => moveFocus(event, index)}>
                {item.name} {standard ? <SetupValue value={summary?.byType[item.type]} standard={standard.byType[item.type]}>{summary ? summary.byType[item.type] : "—"}</SetupValue> : <span>{summary ? summary.byType[item.type] : "—"}</span>}
            </button>)}
    </div>;
}

function SetupValue({value, standard, children}) {
    return <span className={setupValueClass(value, standard)}>{children ?? value}</span>;
}

function SetupDeckTotals({summary}) {
    const defaults = CitadelsSetup.getDefaultSetup();
    const standard = CitadelsSetup.getDeckSummary(defaults.districts.basic, defaults.districts.unique);
    return <div><strong>Всего кварталов: <SetupValue value={summary.total} standard={standard.total}/></strong>
        <div className="basic-deck-breakdown">Базовых: <SetupValue value={summary.basic} standard={standard.basic}/>
            {" · Особых: "}<SetupValue value={summary.unique} standard={standard.unique}/></div>
    </div>;
}

function SetupNumberInput({id, value, label, min = 0, max = Number.MAX_SAFE_INTEGER, disabled, invalid, onChange}) {
    let input;
    const step = direction => {
        if (direction < 0) input.stepDown();
        else input.stepUp();
        onChange(input.value);
    };
    return <span className="setup-number-counter">
        <button type="button" aria-label={"Уменьшить: " + label} aria-controls={id}
                disabled={disabled || (value !== "" && value <= min)} onClick={() => step(-1)}>−</button>
        <input ref={element => input = element} id={id} type="number" min={min} max={max}
               step="1" inputMode="numeric" value={value} disabled={disabled} aria-invalid={invalid}
               onChange={event => onChange(event.target.value)}/>
        <button type="button" aria-label={"Увеличить: " + label} aria-controls={id}
                disabled={disabled || (value !== "" && value >= max)} onClick={() => step(1)}>+</button>
    </span>;
}

class CreateGamePanel extends React.Component {
    constructor(props) {
        super(props);
        this.draftStore = CitadelsSetup.createDraftStore(() => window.sessionStorage, props.data.userId);
        this.backgroundStore = CitadelsSetup.createBackgroundStore(() => window.sessionStorage, props.data.userId);
        const draft = props.data.phase === 0 && props.data.userId === props.data.hostId
            ? this.draftStore.read(props.game && props.game.roomId) : null;
        const saved = draft ? draft.setup
            : getInitialEditorSetup(props.data.playerSlots.filter(slot => slot !== null).length);
        this.state = {
            backgroundId: props.data.phase === 0 && props.data.userId === props.data.hostId
                ? this.backgroundStore.read(props.game && props.game.roomId) : "standard",
            basicCounts: CitadelsSetup.normalizeBasicCounts(saved.districts.basic),
            starting: CitadelsSetup.normalizeStarting(saved.starting),
            rules: CitadelsSetup.normalizeRules(saved.rules),
            preserveCharacters: !!draft && draft.preserveCharacters,
            creatorMode: !!(draft && draft.creatorMode),
            advancedOpen: false,
            basicGroup: 4
        };
        this.state.charactersSelected = new Set(saved.characters);
        this.state.uniqueCounts = saved.districts.unique;
        this.state.timerSettings = CitadelsSetup.normalizeTimerSettings(saved.timer);
        this.state.presetSelected = saved.metadata && saved.metadata.presetId || null;
        this.state.setupMetadata = saved.metadata;
        this.playerCount = props.data.playerSlots.filter(slot => slot !== null).length;
        if (draft)
            this.draftFingerprint = JSON.stringify([draft.setup, draft.preserveCharacters, !!draft.creatorMode]);
    }

    componentDidMount() {
        this.previousBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        this.saveSetupDraft();
    }

    componentDidUpdate() {
        this.saveSetupDraft();
    }

    canEditSetup() {
        const {data} = this.props;
        return !this.unmounted && data.phase === 0 && data.userId === data.hostId;
    }

    saveSetupDraft() {
        if (!this.canEditSetup())
            return;
        let setup;
        try { setup = this.getSetup(); } catch (error) { return; }
        const fingerprint = JSON.stringify([setup, this.state.preserveCharacters, this.state.creatorMode]);
        if (fingerprint === this.draftFingerprint)
            return;
        if (this.draftStore.write(this.props.game.roomId, {setup, preserveCharacters: this.state.preserveCharacters, creatorMode: this.state.creatorMode}))
            this.draftFingerprint = fingerprint;
    }

    componentWillUnmount() {
        this.saveSetupDraft();
        document.body.style.overflow = this.previousBodyOverflow;
        this.unmounted = true;
        if (this.importReader && this.importReader.readyState === 1)
            this.importReader.abort();
    }

    getSetup() {
        return CitadelsSetup.normalizeSetup({
            format: CitadelsSetup.FORMAT,
            version: CitadelsSetup.VERSION,
            districts: {
                basic: this.state.basicCounts,
                unique: this.state.uniqueCounts
            },
            characters: [...this.state.charactersSelected],
            timer: this.state.timerSettings,
            starting: this.state.starting,
            rules: this.state.rules,
            metadata: Object.assign({}, this.state.setupMetadata, {presetId: this.state.presetSelected || null})
        });
    }

    handleBackgroundChange(backgroundId) {
        if (!this.canEditSetup() || this.props.data.setupPending || this.state.importPending)
            return;
        backgroundId = CitadelsSetup.normalizeBackgroundId(backgroundId);
        this.backgroundStore.write(this.props.game && this.props.game.roomId, backgroundId);
        this.setState({backgroundId});
    }

    getSelectableDistricts() {
        return specialDistrictsByCost();
    }

    getDistrictCopies(district) {
        return district === "stone_bridge" ? this.state.basicCounts.stone_bridge : this.state.uniqueCounts[district] || 0;
    }

    isDistrictSelected(district) {
        return this.getDistrictCopies(district) > 0;
    }

    handleClickDistrict(district) {
        if (district === 'stone_bridge') {
            this.setState({
                basicCounts: Object.assign({}, this.state.basicCounts, {stone_bridge: this.isDistrictSelected(district) ? 0 : 1}),
                presetSelected: null
            });
            return;
        }
        if (!this.state.creatorMode && this.playerCount < 4 && ['theater', 'conspirators_house'].includes(district)
            && !this.isDistrictSelected(district)) return;
        const uniqueCounts = {...this.state.uniqueCounts};
        if (uniqueCounts[district]) delete uniqueCounts[district];
        else uniqueCounts[district] = 1;
        this.setState({uniqueCounts, presetSelected: null});
    }

    handleAddDistrictCopy(district, event) {
        event.stopPropagation();
        if (!this.canEditSetup() || this.props.data.setupPending || this.state.importPending
            || ['theater', 'conspirators_house'].includes(district))
            return;
        this.setState(state => {
            const field = district === "stone_bridge" ? "basicCounts" : "uniqueCounts";
            const count = state[field][district] || 0;
            if (count >= CitadelsSetup.MAX_COPIES) return null;
            return {
                [field]: Object.assign({}, state[field], {[district]: count + 1}),
                presetSelected: null
            };
        });
    }

    handleToggleAdvancedSettings() {
        this.setState(state => ({advancedOpen: !state.advancedOpen}));
    }

    handleBasicCountChange(id, value) {
        this.setState({
            basicCounts: Object.assign({}, this.state.basicCounts, {[id]: value === "" ? "" : Number(value)}),
            importMessage: null
        });
    }

    handleExportSetup() {
        if (!this.canEditSetup())
            return;
        try {
            const setup = this.getSetup();
            const errors = this.state.creatorMode ? CitadelsSetup.getCreatorErrors(setup) : [];
            if (errors.length) throw new Error(errors.join(" "));
            const text = CitadelsSetup.serializeSetup(setup);
            const url = URL.createObjectURL(new Blob([text], {type: "application/json;charset=utf-8"}));
            const link = document.createElement("a");
            link.href = url;
            link.download = "citadels-setup.json";
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            this.setState({importError: null, importMessage: "Настройки экспортированы."});
        } catch (error) {
            this.setState({importError: error.message, importMessage: null});
        }
    }

    handleImportSetup(event) {
        if (!this.canEditSetup())
            return;
        const file = event.target.files[0];
        event.target.value = "";
        if (!file)
            return;
        if (file.size > CitadelsSetup.MAX_FILE_SIZE) {
            this.setState({importError: "Файл настроек должен быть не больше 64 КБ.", importMessage: null});
            return;
        }
        const reader = new FileReader();
        this.importReader = reader;
        this.setState({importPending: true, importError: null, importMessage: null});
        reader.onerror = () => {
            if (!this.unmounted)
                this.setState({importPending: false, importError: "Не удалось прочитать файл настроек."});
        };
        reader.onload = () => {
            if (!this.canEditSetup())
                return;
            try {
                const setup = CitadelsSetup.parseSetup(reader.result);
                const presetId = setup.metadata && setup.metadata.presetId;
                const preset = Object.prototype.hasOwnProperty.call(this.presets, presetId) ? this.presets[presetId] : null;
                const matchesPreset = preset
                    && JSON.stringify(preset.characters) === JSON.stringify(setup.characters)
                    && preset.quarters.length === Object.keys(setup.districts.unique).length
                    && preset.quarters.every(id => setup.districts.unique[id] === 1);
                this.setState({
                    basicCounts: setup.districts.basic,
                    uniqueCounts: setup.districts.unique,
                    charactersSelected: new Set(setup.characters),
                    timerSettings: setup.timer,
                    starting: setup.starting,
                    rules: setup.rules,
                    preserveCharacters: true,
                    setupMetadata: setup.metadata,
                    presetSelected: matchesPreset ? presetId : null,
                    importPending: false,
                    importError: null,
                    importMessage: "Настройки импортированы."
                });
            } catch (error) {
                this.setState({importPending: false, importError: error.message});
            }
        };
        reader.readAsText(file);
    }

    handleSetupNumberChange(section, key, value) {
        this.setState({[section]: Object.assign({}, this.state[section], {[key]: value === "" ? "" : Number(value)})});
    }

    handleNestedNumberChange(section, field, key, value) {
        const nested = Object.assign({}, this.state[section][field], {[key]: value === "" ? "" : Number(value)});
        this.setState({[section]: Object.assign({}, this.state[section], {[field]: nested})});
    }

    handleResetStartingSettings() {
        if (!this.canEditSetup() || this.state.importPending || this.props.data.setupPending)
            return;
        const defaults = CitadelsSetup.normalizeRules();
        this.setState({
            starting: CitadelsSetup.normalizeStarting(),
            rules: {...defaults, ...Object.fromEntries(["preventRepeatedRandomDiscard", "preventRoyalDiscard",
                "predictableDiscard", "hidePlayerNames"].map(key => [key, this.state.rules[key] ?? false]))}
        });
    }

    handleCreatorModeChange(enabled) {
        this.setState({creatorMode: enabled, preserveCharacters: true});
    }

    renderStartingSettings() {
        const busy = this.state.importPending || this.props.data.setupPending;
        const automatic = this.state.rules.citySize === null;
        const citySize = automatic ? CitadelsSetup.getCitySize(this.playerCount) : this.state.rules.citySize;
        const exactUnique = this.state.starting.exactUnique;
        return <div className="starting-settings">
            <section className="starting-settings-group" aria-labelledby="resources-settings-title">
                <div className="create-game-subtitle" id="resources-settings-title">Ресурсы</div>
                <div className="setup-settings-columns">
                    <div className="setup-settings-column">
                        <div className="setup-settings-column-title">На старте каждому игроку</div>
                        <div className="starting-settings-fields">
                            {[
                                ["handSize", "Карт на старте"],
                                ["minUnique", exactUnique ? "Особых кварталов на старте" : "Минимум особых кварталов"],
                                ["gold", "Стартовое золото"]
                            ].map(([key, label]) => <div className="starting-setting" key={key}>
                                <div className="starting-number">
                                    <label htmlFor={"starting-" + key}>{label}</label>
                                    <SetupNumberInput id={"starting-" + key} label={label}
                                           value={this.state.starting[key]} disabled={busy}
                                           max={key === "minUnique" ? Math.max(0, this.state.starting.handSize - this.state.starting.firstCrownReduction.cards) : undefined}
                                           invalid={!Number.isSafeInteger(this.state.starting[key]) || this.state.starting[key] < 0
                                               || (key === "minUnique" && this.state.starting[key] > this.state.starting.handSize - this.state.starting.firstCrownReduction.cards)}
                                           onChange={value => this.handleSetupNumberChange("starting", key, value)}/>
                                </div>
                                {key === "minUnique" ? <label className="starting-unique-option">
                                    <input type="checkbox" checked={exactUnique} disabled={busy}
                                           onChange={event => this.setState({starting: Object.assign({}, this.state.starting, {exactUnique: event.target.checked})})}/>
                                    Фиксированное число
                                </label> : null}
                            </div>)}
                        </div>
                        <p className="setup-hint">{exactUnique
                            ? "Указанное число особых кварталов. Остальные карты руки — базовые."
                            : "Особых кварталов может выпасть больше указанного минимума."}</p>
                        <label className="starting-balanced-option">
                            <input type="checkbox" checked={this.state.starting.balanced} disabled={busy}
                                onChange={event => this.setState({starting: {...this.state.starting, balanced: event.target.checked}})}/>
                            Равномерное распределение стартовых кварталов
                        </label>
                    </div>
                    <div className="setup-settings-column">
                        <div className="setup-settings-column-title">Первому владельцу короны уменьшить</div>
                        <div className="starting-settings-fields">
                            {[["cards", "Число карт на"], ["gold", "Число золотых на"]].map(([key, label]) =>
                                <div className="starting-number" key={key}>
                                    <label htmlFor={"crown-reduction-" + key}>{label}</label>
                                    <SetupNumberInput id={"crown-reduction-" + key} label={label}
                                           value={this.state.starting.firstCrownReduction[key]} disabled={busy}
                                           max={Math.max(0, key === "cards" ? this.state.starting.handSize - this.state.starting.minUnique : this.state.starting.gold)}
                                           invalid={!Number.isSafeInteger(this.state.starting.firstCrownReduction[key]) || this.state.starting.firstCrownReduction[key] < 0
                                               || (key === "cards" && this.state.starting.firstCrownReduction.cards > this.state.starting.handSize - this.state.starting.minUnique)
                                               || (key === "gold" && this.state.starting.firstCrownReduction.gold > this.state.starting.gold)}
                                           onChange={value => this.handleNestedNumberChange("starting", "firstCrownReduction", key, value)}/>
                                </div>)}
                        </div>
                        <p className="setup-hint">Только в начале партии. Минимум особых сохраняется и для владельца короны.</p>
                    </div>
                </div>
            </section>
            <section className="starting-settings-group" aria-labelledby="city-settings-title">
                <div className="create-game-subtitle" id="city-settings-title">Правила партии</div>
                <div className="setup-settings-columns">
                    <div className="setup-settings-column">
                        <div className="setup-settings-column-title">Размер города и ресурсы за ход</div>
                        <div className="starting-number">
                            <label htmlFor="city-size">Кварталов для завершения города</label>
                            <SetupNumberInput id="city-size" label="Кварталов для завершения города" min={2} max={10}
                                   value={citySize} disabled={busy}
                                   invalid={!Number.isInteger(citySize) || citySize < 2 || citySize > 10}
                                   onChange={value => this.handleSetupNumberChange("rules", "citySize", value)}/>
                        </div>
                        <p className="setup-hint">{automatic ? "Автоматически: 8 для троих, 7 для остальных составов." : "Заданный размер сохраняется при изменении числа игроков."}</p>
                        <div className="starting-settings-fields">
                            {resourceSettings.map(([key, label]) =>
                                <div className="starting-number" key={key}>
                                    <label htmlFor={key}>{label}</label>
                                    <SetupNumberInput id={key} label={label} min={1}
                                        value={this.state.rules[key]} disabled={busy}
                                        invalid={!Number.isSafeInteger(this.state.rules[key]) || this.state.rules[key] < 1}
                                        onChange={value => this.handleSetupNumberChange("rules", key, value)}/>
                                </div>)}
                        </div>
                    </div>
                    <div className="setup-settings-column">
                        <div className="setup-settings-column-title">Бонусные очки</div>
                        <div className="starting-settings-fields">
                            {[["firstCity", "Первому завершившему город"], ["otherCities", "Остальным завершившим город"], ["allColors", "За все пять цветов"]].map(([key, label]) =>
                                <div className="starting-number" key={key}>
                                    <label htmlFor={"bonus-" + key}>{label}</label>
                                    <SetupNumberInput id={"bonus-" + key} label={label}
                                           value={this.state.rules.bonuses[key]} disabled={busy}
                                           invalid={!Number.isSafeInteger(this.state.rules.bonuses[key]) || this.state.rules.bonuses[key] < 0}
                                           onChange={value => this.handleNestedNumberChange("rules", "bonuses", key, value)}/>
                                </div>)}
                        </div>
                    </div>
                </div>
            </section>
            <button type="button" className="starting-settings-reset" disabled={busy}
                    title="Сбросить стартовые ресурсы, уменьшения для первой короны, размер города, ресурсы за ход, бонусы, лимит повторяющихся карт и настройки способностей"
                    onClick={() => this.handleResetStartingSettings()}>По умолчанию</button>
        </div>;
    }

    renderAdvancedSettings(summary, canExport) {
        const busy = this.state.importPending || this.props.data.setupPending;
        return <section className="advanced-settings" aria-labelledby="advanced-settings-title">
            <div className="advanced-settings-heading">
                <span className="advanced-settings-anchor">
                    <button type="button" className="advanced-settings-toggle" aria-expanded={this.state.advancedOpen}
                            aria-controls="advanced-settings-content"
                            onClick={() => this.handleToggleAdvancedSettings()}>
                        <span className="advanced-settings-chevron" aria-hidden="true">{this.state.advancedOpen ? "▾" : "▸"}</span>
                        <span id="advanced-settings-title">Расширенные настройки</span>
                    </button>
                    <SetupHelp/>
                </span>
            </div>
            <div id="advanced-settings-content" hidden={!this.state.advancedOpen}>
                {this.renderBasicDeck(summary)}
                <div className="random-discard-settings">
                    <label className="random-discard-option">
                        <input type="checkbox" disabled={busy} checked={this.state.rules.preventRepeatedRandomDiscard}
                               onChange={event => this.setState({rules: Object.assign({}, this.state.rules, {preventRepeatedRandomDiscard: event.target.checked})})}/>
                        Не сбрасывать одного персонажа случайно два раунда подряд
                    </label>
                    <label className="random-discard-option">
                        <input type="checkbox" disabled={busy} checked={this.state.rules.preventRoyalDiscard}
                            onChange={event => this.setState({rules: {...this.state.rules, preventRoyalDiscard: event.target.checked}})}/>
                        Запретить случайный сброс Короля и Патриция
                    </label>
                    <p className="setup-hint">Оба запрета касаются только случайного сброса. Дом заговорщиков и ручной выбор работают как обычно</p>
                    <label className="random-discard-option">
                        <input type="checkbox" disabled={busy} checked={this.state.rules.predictableDiscard}
                            onChange={event => this.setState({rules: {...this.state.rules, predictableDiscard: event.target.checked}})}/>
                        Предсказуемый сброс сверху вниз
                    </label>
                    <p className="setup-hint">В каждом раунде один персонаж сбрасывается по порядку рангов, начиная с первого. Если есть открытый сброс, персонаж уходит в него</p>
                </div>
                <div className="expansion-settings">
                    <div className="create-game-subtitle">Повторяющиеся карты и способности</div>
                    <label className="city-settings">Дополнительных копий каждого названия
                        <SetupNumberInput id="duplicate-limit" label="Базовый лимит повторяющихся карт" value={this.state.rules.duplicateLimit}
                            disabled={busy} invalid={!Number.isSafeInteger(this.state.rules.duplicateLimit) || this.state.rules.duplicateLimit < 0}
                            onChange={value => this.handleSetupNumberChange("rules", "duplicateLimit", value)}/>
                    </label>
                    <p className="setup-hint">При X = 1 можно иметь две копии каждого названия. Каменоломня и Волшебник сохраняют исключения строительства.</p>
                    <label><input type="checkbox" checked={this.state.rules.diplomatCompleteCity} disabled={busy}
                        onChange={event => this.setState({rules: Object.assign({}, this.state.rules, {diplomatCompleteCity: event.target.checked})})}/>
                        Дипломат может обмениваться с завершённым городом соперника</label>
                    <label><input type="checkbox" checked={this.state.rules.magistrateOverLimit} disabled={busy}
                        onChange={event => this.setState({rules: Object.assign({}, this.state.rules, {magistrateOverLimit: event.target.checked})})}/>
                        Магистрат может конфисковывать сверх лимита повторяющихся карт</label>
                    <label><input type="checkbox" checked={this.state.rules.banditShareOnMagicianExchange} disabled={busy}
                        onChange={event => this.setState({rules: {...this.state.rules, banditShareOnMagicianExchange: event.target.checked}})}/>
                        Второй жетон Разбойницы применяется при обмене карт Магом</label>
                </div>
                {this.renderStartingSettings()}
            </div>
            <div className="basic-deck-total" role="status" aria-live="polite">
                {summary ? <div><strong>Всего кварталов: {summary.total}</strong>
                    <div className="basic-deck-breakdown">Базовых: {summary.basic} · Особых: {summary.unique}</div>
                </div> : "Проверьте количества базовых кварталов"}
            </div>
            {this.state.importError ? <div className="setup-error" role="alert">{this.state.importError}</div> : null}
            {this.state.importMessage ? <div className="setup-message" role="status">{this.state.importMessage}</div> : null}
            <div className="setup-file-actions">
                <button type="button" disabled={busy} onClick={() => this.importInput.click()}>Импорт JSON</button>
                <button type="button" disabled={!canExport || busy} onClick={() => this.handleExportSetup()}>Экспорт JSON</button>
                <input ref={input => this.importInput = input} type="file" accept=".json,application/json"
                       hidden onChange={event => this.handleImportSetup(event)}/>
            </div>
            <label className="creator-mode"><input type="checkbox" checked={this.state.creatorMode} disabled={busy}
                onChange={event => this.handleCreatorModeChange(event.target.checked)}/> Режим творца</label>
            {this.state.creatorMode ? <p className="setup-hint">Пак для будущей партии на 2–8 игроков. Запуск запрещён, пока режим включён.</p> : null}
        </section>;
    }

    renderBasicDeck(summary) {
        const group = this.state.basicGroup;
        const busy = this.state.importPending || this.props.data.setupPending;
        return <div className="deck-settings">
            <div className="create-game-subtitle">Базовая колода</div>
            <div id="basic-deck-builder">
                <BasicDeckTabs id="deck" panelId="basic-deck-cards" group={group} summary={summary}
                               onSelect={type => this.setState({basicGroup: type})}/>
                <div id="basic-deck-cards" className="basic-deck-cards" role="tabpanel"
                     aria-labelledby={"deck-tab-" + group}>
                    {sortDistrictIds(CitadelsSetup.basicIds.filter(id => CitadelsSetup.districts[id].type === group)).map(id => {
                        const card = CitadelsSetup.districts[id], count = this.state.basicCounts[id];
                        const invalid = !Number.isInteger(count) || count < 0 || count > CitadelsSetup.MAX_COPIES;
                        return <div key={id} className={cs("basic-deck-card", {excluded: count === 0})}>
                            <div className="basic-deck-card-image">
                                <Card card={{type: id}} type="card" game={this.props.game} isSetupPreview={true}/>
                            </div>
                            <label htmlFor={"deck-count-" + id}>{card.name}</label>
                            <div className="basic-deck-cost" aria-label={"Стоимость: " + card.cost}>{card.cost}</div>
                            <div className="basic-deck-counter">
                                <button type="button" disabled={busy || count <= 0}
                                        aria-label={"Уменьшить количество: " + card.name}
                                        onClick={() => this.handleBasicCountChange(id, Math.max(0, (Number(count) || 0) - 1))}>−</button>
                                <input id={"deck-count-" + id} type="number" min="0" max={CitadelsSetup.MAX_COPIES}
                                       step="1" inputMode="numeric" value={count} disabled={busy}
                                       aria-label={"Количество: " + card.name} aria-invalid={invalid}
                                       onChange={event => this.handleBasicCountChange(id, event.target.value)}/>
                                <button type="button" disabled={busy || count >= CitadelsSetup.MAX_COPIES}
                                        aria-label={"Увеличить количество: " + card.name}
                                        onClick={() => this.handleBasicCountChange(id, Math.min(CitadelsSetup.MAX_COPIES, (Number(count) || 0) + 1))}>+</button>
                            </div>
                        </div>;
                    })}
                </div>
                <button type="button" className="basic-deck-reset" disabled={busy}
                        onClick={() => this.setState({basicCounts: Object.assign(CitadelsSetup.getDefaultBasicCounts(), {stone_bridge: this.state.basicCounts.stone_bridge})})}>
                    По умолчанию
                </button>
            </div>
        </div>;
    }

    handleClickCharacter(set, type) {
        const
            card = `${type}_${set}`,
            currentCharacters = this.state.charactersSelected,
            alreadyHas = currentCharacters.has(card);
        let unsetSelectedPreset;
        if (!this.state.charactersAvailable.has(card) && !(type === 9 && alreadyHas))
            return;
        if (type === 9 && (this.state.creatorMode || ![3, 8].includes(this.playerCount) || !alreadyHas)) {
            unsetSelectedPreset = true;
            if (!alreadyHas) {
                CitadelsSetup.characterVariants.forEach(variant => currentCharacters.delete("9_" + variant));
                currentCharacters.add(card);
            } else {
                currentCharacters.delete(card);
            }
        } else if (type !== 9) {
            unsetSelectedPreset = this.replaceCharacter(type - 1, card);
        }
        if (unsetSelectedPreset && this.state.presetSelected) {
            if (!((type === 9 && alreadyHas)
                || (type === 9 && !alreadyHas && this.presets[this.state.presetSelected].characters[8] === card)
                || (type === 9 && this.presets[this.state.presetSelected].characters.includes("9_2") && this.playerCount < 5)
                || (type === 4 && this.presets[this.state.presetSelected].characters.includes("4_2") && this.playerCount < 3)))
                this.state.presetSelected = null;
        }
        this.setState(this.state);
    }

    replaceCharacter(position, character) {
        const characters = [...this.state.charactersSelected];
        if (characters[position] !== character) {
            characters[position] = character;
            this.state.charactersSelected = new Set(characters);
            return true;
        }
    }

    getTimerPresets() {
        return CitadelsSetup.timerPresets;
    }

    getTimerSettings(data) {
        if (!this.state.timerSettings)
            this.state.timerSettings = CitadelsSetup.normalizeTimerSettings(data.timerSettings);
        return this.state.timerSettings;
    }

    handleClickTimerPreset(preset) {
        const presetSettings = this.getTimerPresets()[preset];
        this.state.timerSettings = {
            enabled: true,
            preset,
            characterDurationMs: presetSettings.characterDurationMs,
            mainDurationMs: presetSettings.mainDurationMs,
            responseDurationMs: presetSettings.responseDurationMs
        };
        this.setState(this.state);
    }

    handleTimerEnabledChange(evt) {
        this.state.timerSettings.enabled = evt.target.checked;
        this.setState(this.state);
    }

    handleTimerDurationChange(kind, value) {
        let duration = Number(value);
        if (kind === "characterDurationMs" && duration > 0 && duration < 30000)
            duration = 30000;
        if (kind === "mainDurationMs" && duration > 0 && duration < 30000)
            duration = 30000;
        if (kind === "responseDurationMs" && duration > 0 && duration < 10000)
            duration = 10000;
        this.state.timerSettings[kind] = duration;
        this.state.timerSettings.preset = "custom";
        this.state.timerSettings.enabled = !!(this.state.timerSettings.characterDurationMs || this.state.timerSettings.mainDurationMs || this.state.timerSettings.responseDurationMs);
        this.setState(this.state);
    }

    formatTimerDuration(durationMs) {
        if (!durationMs)
            return "off";
        const seconds = Math.floor(durationMs / 1000);
        return seconds >= 60 && seconds % 60 === 0 ? `${seconds / 60} мин.` : `${seconds} сек.`;
    }

    getPresets() {
        return {
            basic: {
                name: "Базовая",
                desc: "Базовый набор кварталов и персонажей. Лучше всего подходит для знакомства с игрой.",
                characters: [
                    "1_1",
                    "2_1",
                    "3_1",
                    "4_1",
                    "5_1",
                    "6_1",
                    "7_1",
                    "8_1"
                ],
                quarters: [
                    "dragon_gate",
                    "factory",
                    "haunted_quarter",
                    "imperial_treasury",
                    "keep",
                    "laboratory",
                    "library",
                    "map_room",
                    "quarry",
                    "den_of_thieves",
                    "well_of_wishes"
                ]
            },
            aristocrats: {
                name: "Амбициозные аристократы",
                desc: "Вы сможете сосредоточиться на строительстве кварталов (или попытках получить их другими путями). У вас будет много возможностей построить несколько кварталов за ход.",
                characters: [
                    "1_3",
                    "2_1",
                    "3_2",
                    "4_3",
                    "5_1",
                    "6_3",
                    "7_1",
                    "8_3",
                    "9_2"
                ],
                quarters: [
                    "capitol",
                    "factory",
                    "framework",
                    "great_wall",
                    "haunted_quarter",
                    "keep",
                    "necropolis",
                    "park",
                    "poor_house",
                    "quarry",
                    "school_of_magic",
                    "stable",
                    "memorial",
                    "den_of_thieves"
                ]
            },
            agents: {
                name: "Хитроумные агенты",
                desc: "В основе этой комбинации лежит прямое противостояние игроков. В партии с таким составом вас ждёт немало любопытных ситуаций.",
                characters: [
                    "1_2",
                    "2_2",
                    "3_1",
                    "4_2",
                    "5_2",
                    "6_2",
                    "7_1",
                    "8_1",
                    "9_3"
                ],
                quarters: [
                    "arsenal",
                    "basilica",
                    "dragon_gate",
                    "gold_mine",
                    "keep",
                    "monument",
                    "museum",
                    "necropolis",
                    "park",
                    "poor_house",
                    "quarry",
                    "secret_vault",
                    "forgery",
                    "theater"
                ]
            },
            emissary: {
                name: "Видные эмиссары",
                desc: "Эта комбинация менее агрессивна, чем предыдущая. У вас будет немало способов защитить свои владения и несколько альтернативных путей получить ресурсы.",
                characters: [
                    "1_2",
                    "2_3",
                    "3_3",
                    "4_2",
                    "5_1",
                    "6_1",
                    "7_3",
                    "8_2",
                    "9_1"
                ],
                quarters: [
                    "factory",
                    "framework",
                    "great_wall",
                    "haunted_quarter",
                    "ivory_tower",
                    "keep",
                    "library",
                    "museum",
                    "observatory",
                    "park",
                    "poor_house",
                    "quarry",
                    "school_of_magic",
                    "forgery"
                ]
            },
            dignitaries: {
                name: "Коварные сановники",
                desc: "Блеф, интриги, попытки раскусить соперников и предугадать их тактику — вот ключевые особенности этой комбинации.",
                characters: [
                    "1_3",
                    "2_2",
                    "3_2",
                    "4_1",
                    "5_2",
                    "6_2",
                    "7_2",
                    "8_3",
                    "9_2"
                ],
                quarters: [
                    "dragon_gate",
                    "factory",
                    "framework",
                    "haunted_quarter",
                    "laboratory",
                    "necropolis",
                    "park",
                    "poor_house",
                    "secret_vault",
                    "forgery",
                    "stable",
                    "theater",
                    "den_of_thieves",
                    "well_of_wishes"
                ]
            },
            messengers: {
                name: "Неуступчивые посланники",
                desc: "Вы сможете проверить, как взаимодействуют друг с другом различные карты персонажей и кварталов на пределе своих возможностей.",
                characters: [
                    "1_1",
                    "2_3",
                    "3_3",
                    "4_1",
                    "5_3",
                    "6_3",
                    "7_3",
                    "8_2",
                    "9_1"
                ],
                quarters: [
                    "basilica",
                    "capitol",
                    "haunted_quarter",
                    "imperial_treasury",
                    "laboratory",
                    "library",
                    "map_room",
                    "observatory",
                    "school_of_magic",
                    "secret_vault",
                    "forgery",
                    "stable",
                    "memorial",
                    "well_of_wishes"
                ]
            },
            nobles: {
                name: "Порочные дворяне",
                desc: "Вас ждёт беспощадное противостояние, полное интриг и жёсткой агрессии. В общем, не для слабонервных…",
                characters: [
                    "1_1",
                    "2_1",
                    "3_1",
                    "4_3",
                    "5_3",
                    "6_1",
                    "7_2",
                    "8_1",
                    "9_3"
                ],
                quarters: [
                    "arsenal",
                    "basilica",
                    "dragon_gate",
                    "gold_mine",
                    "imperial_treasury",
                    "ivory_tower",
                    "laboratory",
                    "map_room",
                    "monument",
                    "museum",
                    "school_of_magic",
                    "memorial",
                    "den_of_thieves",
                    "well_of_wishes"
                ]
            }
        };
    }

    handleClickChangePreset(preset) {
        this.changePreset(preset);
        this.setState(this.state);
    }

    handleClickSelectAllDistricts() {
        this.state.presetSelected = null;
        this.state.uniqueCounts = {...CitadelsSetup.normalizeUniqueDistricts(this.game.getUniqueDistricts()), ...this.state.uniqueCounts};
        this.state.basicCounts = Object.assign({}, this.state.basicCounts, {stone_bridge: this.state.basicCounts.stone_bridge || 1});
        this.setState(this.state);
    }

    changePreset(preset, refresh) {
        this.state.preserveCharacters = false;
        if (this.state.presetSelected === preset && !refresh)
            this.state.presetSelected = null;
        else
            this.state.presetSelected = preset;
        this.state.charactersSelected = new Set(this.presets[preset].characters);
        this.state.uniqueCounts = CitadelsSetup.normalizeUniqueDistricts(this.presets[preset].quarters);
        if (!refresh) this.state.basicCounts = Object.assign({}, this.state.basicCounts, {stone_bridge: 0});
    }

    render() {
        const
            data = this.props.data,
            game = this.props.game,
            playerCount = data.playerSlots.filter(slot => slot !== null).length,
            botCount = data.botIds?.length || 0;

        this.game = game;

        if (!this.presets)
            this.presets = this.getPresets();
        if (!this.timerPresets)
            this.timerPresets = this.getTimerPresets();
        const timerSettings = this.getTimerSettings(data);

        if (this.state.presetSelected === undefined || (data.phase !== 0 && this.wasNotStarted)) {
            if (data.presetSelected)
                this.state.presetSelected = data.presetSelected;
            else
                this.state.presetSelected = "basic";
        }
        this.wasNotStarted = data.phase === 0;

        if (this.state.presetSelected && !Object.prototype.hasOwnProperty.call(this.presets, this.state.presetSelected))
            this.state.presetSelected = null;

        if (this.playerCount !== playerCount && this.state.presetSelected && !this.state.preserveCharacters)
            this.changePreset(this.state.presetSelected, true);

        this.playerCount = playerCount;

        this.state.charactersAvailable = new Set(CitadelsSetup.characterVariants.flatMap(variant =>
            Array.from({length: 9}, (_, index) => (index + 1) + "_" + variant)
        ).filter(id => this.state.creatorMode || playerCount >= (CitadelsSetup.characterRequirements[id]?.players || 0)));

        if (!this.state.charactersSelected)
            this.state.charactersSelected = new Set([
                "1_1", "2_1", "3_1", "4_1", "5_1", "6_1", "7_1", "8_1"
            ]);
        else if (!this.state.preserveCharacters && !this.state.creatorMode)
            [...this.state.charactersSelected].forEach((character) => {
                if (!this.state.charactersAvailable.has(character)) {
                    const rank = Number(character.split("_")[0]);
                    if (rank < 9)
                        this.replaceCharacter(rank - 1, rank + "_1");
                    else
                        this.state.charactersSelected.delete(character);
                }
            });

        if (!this.state.preserveCharacters && !this.state.creatorMode && [3, 8].includes(playerCount)
            && !CitadelsSetup.characterVariants.some(variant => this.state.charactersSelected.has("9_" + variant)))
            this.state.charactersSelected.add("9_1");

        let setup, summary, setupErrors = [], creatorErrors = [];
        try {
            setup = this.getSetup();
            summary = CitadelsSetup.getDeckSummary(setup.districts.basic, setup.districts.unique);
            creatorErrors = CitadelsSetup.getCreatorErrors(setup);
            setupErrors = this.state.creatorMode ? creatorErrors : CitadelsSetup.getStartErrors(setup, playerCount);
        } catch (error) {
            setupErrors = [error.message];
        }
        const setupBusy = this.state.importPending || data.setupPending;

        return <div className={cs("create-game-panel", {noPresetSelected: !this.state.presetSelected})}>
            <div className="create-game-panel-modal" role="dialog" aria-modal="true" aria-labelledby="create-game-title">
                <div className="create-game-header">
                    <div className="create-game-title" id="create-game-title">Настройки игры</div>
                    <div className="create-game-player-count">
                        <span>Игроков: {playerCount - botCount}</span>
                        <span className="cit-bot-count">
                            <span aria-live="polite">Ботов: {botCount}</span>
                            <button type="button" title="Добавить бота" aria-label="Добавить бота"
                                    disabled={setupBusy || playerCount >= data.playerSlots.length}
                                    onClick={() => game.socket.emit("add-bot")}>+</button>
                            <button type="button" title="Убрать бота" aria-label="Убрать бота"
                                    disabled={setupBusy || !botCount}
                                    onClick={() => game.socket.emit("remove-bot")}>−</button>
                        </span>
                    </div>
                </div>
                <div className="characters-panel">
                    <div className="create-game-subtitle">Комбинации</div>
                    <div className="presets-list">
                        {Object.keys(this.presets).map((preset) =>
                            <div className={cs("preset-item", {selected: this.state.presetSelected === preset})}
                                 onClick={() => this.handleClickChangePreset(preset)}>
                                {this.presets[preset].name}
                            </div>)}
                    </div>
                    <div className="preset-description">
                        {
                            this.state.presetSelected
                                ? this.presets[this.state.presetSelected].desc
                                : "Ваша собственная комбинация"
                        }
                    </div>
                    <div className="create-game-subtitle">Персонажи</div>
                    <div className="characters-set">
                        {CitadelsSetup.characterVariants.map(variant =>
                            <div className="characters-row" key={variant}>
                                {Array(9).fill(null).map((_, type) => {
                                        const card = `${type + 1}_${variant}`;
                                        return <div key={card} data-character={card}
                                            className={cs("character-slot", {
                                                incompatible: this.state.charactersSelected.has(card) && !this.state.charactersAvailable.has(card),
                                                available: this.state.charactersAvailable.has(card),
                                                selected: this.state.charactersSelected.has(card)
                                            })}>
                                            <Card card={card} type="character"
                                                  game={game} isSetupPreview={true}
                                                  onClick={() => this.handleClickCharacter(variant, type + 1)}/>
                                        </div>;
                                    }
                                )}
                            </div>)}

                    </div>
                    <div className="create-game-subtitle">Уникальные кварталы
                        <span onClick={() => this.handleClickSelectAllDistricts()}
                              className="add-all-districts">(Добавить все)</span>
                    </div>
                    <div className="district-set">
                        {this.getSelectableDistricts().map((district) => (
                            <div key={district} data-district={district} className={cs("district-slot", {
                                selected: this.isDistrictSelected(district),
                                incompatible: !this.state.creatorMode && playerCount < 4 && ["theater", "conspirators_house"].includes(district) && this.isDistrictSelected(district)
                            })}>
                                <Card card={{type: district}} type="card" isSetupPreview={true} setupCopies={this.getDistrictCopies(district)}
                                      game={game}
                                      onClick={() => this.handleClickDistrict(district)}/>
                                {this.state.advancedOpen ? <div className="setup-district-copies">
                                    <span className="setup-district-count">{this.getDistrictCopies(district)}</span>
                                    {!["theater", "conspirators_house"].includes(district) ? <button type="button" className="setup-district-add"
                                            aria-label={"Добавить копию: " + CitadelsSetup.districts[district].name}
                                            disabled={setupBusy || this.getDistrictCopies(district) >= CitadelsSetup.MAX_COPIES}
                                            onClick={event => this.handleAddDistrictCopy(district, event)}>+</button> : null}
                                </div> : null}
                            </div>
                        ))}
                    </div>
                    {this.renderAdvancedSettings(summary, !!setup && (!this.state.creatorMode || !creatorErrors.length))}
                    <div className="timer-settings">
                        <div className="create-game-subtitle">Таймер</div>
                        <label className="timer-enabled">
                            <input type="checkbox"
                                   checked={timerSettings.enabled}
                                   onChange={(evt) => this.handleTimerEnabledChange(evt)}/>
                            Включить
                        </label>
                        <div className="timer-presets-list">
                            {Object.keys(this.timerPresets).map((preset) =>
                                <div className={cs("timer-preset-item", {selected: timerSettings.preset === preset})}
                                     onClick={() => this.handleClickTimerPreset(preset)}>
                                    {this.timerPresets[preset].name}
                                </div>)}
                        </div>
                        <div className="timer-slider-row">Выбор персонажа:</div>
                        <div className="timer-slider-row">
                            <div className="timer-slider-label">{this.formatTimerDuration(timerSettings.characterDurationMs)}</div>
                            <input type="range"
                                   min="0"
                                   max={CitadelsSetup.timerLimits.characterDurationMs.max}
                                   step="1"
                                   value={timerSettings.characterDurationMs}
                                   onChange={(evt) => this.handleTimerDurationChange("characterDurationMs", evt.target.value)}/>
                        </div>
                        <div className="timer-slider-row">Основной ход: </div>
                        <div className="timer-slider-row">
                            <div className="timer-slider-label">{this.formatTimerDuration(timerSettings.mainDurationMs)}</div>
                            <input type="range"
                                   min="0"
                                   max={CitadelsSetup.timerLimits.mainDurationMs.max}
                                   step="1"
                                   value={timerSettings.mainDurationMs}
                                   onChange={(evt) => this.handleTimerDurationChange("mainDurationMs", evt.target.value)}/>
                        </div>
                        <div className="timer-slider-row">Ответное действие:</div>
                        <div className="timer-slider-row">
                            <div className="timer-slider-label">{this.formatTimerDuration(timerSettings.responseDurationMs)}</div>
                            <input type="range"
                                   min="0"
                                   max={CitadelsSetup.timerLimits.responseDurationMs.max}
                                   step="1"
                                   value={timerSettings.responseDurationMs}
                                   onChange={(evt) => this.handleTimerDurationChange("responseDurationMs", evt.target.value)}/>
                        </div>
                    </div>
                    <label className="random-discard-option cit-hide-names-option">
                        <input type="checkbox" checked={this.state.rules.hidePlayerNames} disabled={setupBusy}
                            onChange={event => this.setState({rules: {...this.state.rules, hidePlayerNames: event.target.checked}})}/>
                        Скрыть ники игроков
                    </label>
                    <fieldset className="background-settings" disabled={setupBusy}>
                        <legend className="create-game-subtitle">Фон партии</legend>
                        <div className="background-options">
                            {Object.entries(CitadelsSetup.backgrounds).map(([id, background]) =>
                                <label key={id} className={cs("background-option", {selected: this.state.backgroundId === id})}>
                                    <span className="background-preview">
                                        <img src={background.thumbnail} alt="" width="240" height="140" loading="lazy" decoding="async"/>
                                        <input type="radio" name="party-background" value={id} aria-label={background.name}
                                            checked={this.state.backgroundId === id}
                                            onChange={() => this.handleBackgroundChange(id)}/>
                                    </span>
                                </label>)}
                        </div>
                    </fieldset>
                </div>
                <div className="setup-footer">
                {setupErrors.length ? <div className="setup-error" role="alert">
                    {setupErrors.map(error => <div key={error}>{error}</div>)}
                </div> : null}
                {data.setupError ? <div className="setup-error" role="alert">{data.setupError}</div> : null}
                <div className="create-game-buttons">
                    <button
                        onClick={() => game.handleClickCloseCreateGame()}>Отмена</button>
                    <button disabled={this.state.creatorMode || !!setupErrors.length || setupBusy}
                        className={cs({inactive: this.state.creatorMode || !!setupErrors.length || setupBusy})}
                        onClick={() => !this.state.creatorMode && !setupErrors.length && !setupBusy && game.handleClickCreateGame(
                            setup.characters, setup.districts.unique, this.state.presetSelected, setup.timer, setup.districts.basic,
                            {starting: setup.starting, rules: setup.rules, backgroundId: this.state.backgroundId})}>
                        {data.setupPending ? "Создание…" : "Создать"}
                    </button>
                </div>
                </div>
            </div>
        </div>;
    }
}

function SetupDistrictStack({id, count, game}) {
    const card = CitadelsSetup.districts[id];
    const visible = Math.min(count, 10);
    const art = card.image || "/citadels/cards/" + id + ".jpg";
    return <div className="setup-district-stack" role="group" aria-label={card.name + ", количество: " + count}>
        {Array.from({length: visible - 1}, (_, i) =>
            <span key={i} aria-hidden="true" className="setup-stack-copy" style={{backgroundImage: "url(" + art + ")"}}/>)}
        <div className="setup-stack-front">
            <Card card={{type: id}} type="card" game={game} isSetupPreview={true}/>
            {count > visible ? <span aria-hidden="true" className="setup-stack-count setup-stack-comparison">×<SetupValue value={count} standard={card.quantity || 0}/></span> : null}
        </div>
    </div>;
}

function SetupYesNo({value, standard = false}) {
    return <span className={"setup-yes-no " + setupValueClass(Number(!!value), Number(standard))}>
        {value ? <span aria-hidden="true">✓ </span> : null}{value ? "Да" : "Нет"}
    </span>;
}

class SetupViewer extends React.Component {
    constructor(props) {
        super(props);
        this.state = {advancedOpen: true, basicGroup: 4};
    }
    componentDidMount() {
        this.previousBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
    }
    componentWillUnmount() {
        document.body.style.overflow = this.previousBodyOverflow;
    }
    getPlayerCount() {
        const {data} = this.props;
        return Object.keys(data.playerCharacter || {}).length || data.playerSlots.filter(user => user !== null).length;
    }
    render() {
        const {data, game} = this.props;
        const setup = data.gameSetup;
        const players = this.getPlayerCount();
        const defaults = CitadelsSetup.getDefaultSetup(players);
        const citySize = data.citySize || (setup && CitadelsSetup.getCitySize(players, setup.rules));
        const summary = setup && CitadelsSetup.getDeckSummary(setup.districts.basic, setup.districts.unique);
        const resources = setup && CitadelsSetup.getStartingResources(setup.starting, true);
        const bridgeCount = setup ? setup.districts.basic.stone_bridge : 0;
        const specialCards = setup ? specialDistrictsByCost(setup.districts) : [];
        const group = this.state.basicGroup;
        const basicCards = setup ? sortDistrictIds(CitadelsSetup.basicIds.filter(id =>
            CitadelsSetup.districts[id].type === group && setup.districts.basic[id] > 0)) : [];
        const entry = (label, value) => <div className="setup-view-entry" key={label}><dt>{label}</dt><dd>{value}</dd></div>;
        const number = (value, standard, children) => <SetupValue value={value} standard={standard}>{children}</SetupValue>;
        return <div className="create-game-panel setup-viewer">
            <div className="create-game-panel-modal" role="dialog" aria-modal="true" aria-labelledby="setup-view-title">
                <div className="create-game-header">
                    <div className="create-game-title" id="setup-view-title">Настройки партии</div>
                    <div className="create-game-player-count">Игроков: {players} · Только просмотр</div>
                </div>
                <div className="characters-panel">
                    {!setup ? <p>{data.phase === 0
                        ? "Настройки будут доступны после начала партии."
                        : "Настройки этой партии не сохранены в старом формате. Партия продолжает действовать по своим правилам."}</p> : <>
                        <div className="create-game-subtitle">Особые кварталы</div>
                        <div className="setup-view-cards">
                            {specialCards.map(id => <Card key={id} card={{type: id}} type="card" game={game} isSetupPreview={true}
                                setupCopies={id === "stone_bridge" ? bridgeCount : setup.districts.unique[id]}
                                setupStandardCopies={defaults.districts.unique[id] || 0}/>)}
                            {!specialCards.length ? <p>Не выбраны</p> : null}
                        </div>
                        <section className="advanced-settings">
                            <div className="advanced-settings-heading">
                                <button type="button" className="advanced-settings-toggle"
                                        aria-expanded={this.state.advancedOpen} aria-controls="setup-view-advanced"
                                        onClick={() => this.setState({advancedOpen: !this.state.advancedOpen})}>
                                    <span className="advanced-settings-chevron" aria-hidden="true">{this.state.advancedOpen ? "▾" : "▸"}</span>
                                    Расширенные настройки
                                </button>
                            </div>
                            <div id="setup-view-advanced" hidden={!this.state.advancedOpen}>
                                <div className="create-game-subtitle">Базовая колода</div>
                                <BasicDeckTabs id="setup-view-deck" panelId="setup-view-deck-cards" group={group} summary={summary}
                                               standard={CitadelsSetup.getDeckSummary(defaults.districts.basic, defaults.districts.unique)}
                                               onSelect={type => this.setState({basicGroup: type})}/>
                                <div id="setup-view-deck-cards" className="setup-view-stacks" role="tabpanel"
                                     aria-labelledby={"setup-view-deck-tab-" + group}>
                                    {basicCards.map(id => <SetupDistrictStack key={id} id={id} count={setup.districts.basic[id]} game={game}/>)}
                                    {!basicCards.length ? <p>В колоде нет кварталов этого типа.</p> : null}
                                </div>
                                <div className="create-game-subtitle">Стартовые ресурсы</div>
                                <dl className="setup-view-values">
                                    {entry("Карт каждому", number(setup.starting.handSize, defaults.starting.handSize))}
                                    {entry(setup.starting.exactUnique ? "Особых в стартовой руке" : "Минимум особых", number(setup.starting.minUnique, defaults.starting.minUnique))}
                                    {entry("Фиксированное число особых", <SetupYesNo value={setup.starting.exactUnique}/>)}
                                    {entry("Равномерное распределение стартовых кварталов", <SetupYesNo value={setup.starting.balanced}/>)}
                                    {entry("Золота каждому", number(setup.starting.gold, defaults.starting.gold))}
                                    {entry("Уменьшение ресурсов первой короны (карты / золото)",
                                        <>{number(setup.starting.firstCrownReduction.cards, 0)} / {number(setup.starting.firstCrownReduction.gold, 0)}</>)}
                                    {entry("Первая корона: карты / золото", <>{number(resources.handSize, defaults.starting.handSize)} / {number(resources.gold, defaults.starting.gold)}</>)}
                                </dl>
                                <div className="create-game-subtitle">Правила и бонусы</div>
                                <dl className="setup-view-values">
                                    {entry("Размер города", <>{number(citySize, setup.rules.citySize === null ? citySize : CitadelsSetup.getCitySize(players))}{setup.rules.citySize === null ? " (по числу игроков)" : ""}</>)}
                                    {resourceSettings.map(([key, label]) => entry(label, number(setup.rules[key], defaults.rules[key])))}
                                    {entry("Дополнительных копий каждого названия", number(setup.rules.duplicateLimit || 0, 0))}
                                    {entry("Дипломат может обмениваться с завершённым городом", <SetupYesNo value={setup.rules.diplomatCompleteCity}/>)}
                                    {entry("Магистрат может конфисковывать сверх лимита повторок", <SetupYesNo value={setup.rules.magistrateOverLimit}/>)}
                                    {entry("Второй жетон Разбойницы применяется при обмене карт Магом", <SetupYesNo value={setup.rules.banditShareOnMagicianExchange}/>)}
                                    {entry("Первому завершившему", number(setup.rules.bonuses.firstCity, defaults.rules.bonuses.firstCity))}
                                    {entry("Остальным завершившим", number(setup.rules.bonuses.otherCities, defaults.rules.bonuses.otherCities))}
                                    {entry("За все пять цветов", number(setup.rules.bonuses.allColors, defaults.rules.bonuses.allColors))}
                                    {entry("Запрет повторного случайного сброса", <SetupYesNo value={setup.rules.preventRepeatedRandomDiscard}/>)}
                                    {entry("Запрет случайного сброса Короля и Патриция", <SetupYesNo value={setup.rules.preventRoyalDiscard}/>)}
                                    {entry("Предсказуемый сброс сверху вниз", <SetupYesNo value={setup.rules.predictableDiscard}/>)}
                                    {entry("Скрыть ники при старте", <SetupYesNo value={setup.rules.hidePlayerNames}/>)}
                                </dl>
                            </div>
                            <div className="basic-deck-total"><SetupDeckTotals summary={summary}/></div>
                        </section>
                        <div className="create-game-subtitle">Таймер</div>
                        <dl className="setup-view-values">
                            {entry("Таймер включён", <SetupYesNo value={setup.timer.enabled} standard={defaults.timer.enabled}/>)}
                            {entry("Скорость партии", CitadelsSetup.timerPresets[setup.timer.preset]?.name || "Своя")}
                            {[["characterDurationMs", "Выбор персонажа"], ["mainDurationMs", "Основной ход"], ["responseDurationMs", "Ответное действие"]]
                                .map(([key, label]) => entry(label, number(setup.timer[key], defaults.timer[key], setup.timer[key] ? setup.timer[key] / 1000 + " сек." : "Выключен")))}
                        </dl>
                    </>}
                </div>
                <div className="setup-footer"><div className="create-game-buttons">
                    <button onClick={() => game.handleClickCloseCreateGame()}>Закрыть</button>
                </div></div>
            </div>
        </div>;
    }
}

function ShortRules() {
    return <div className="short-rules panel" role="group" tabIndex="0" aria-label="Памятка партии">
        <i className="material-icons" aria-hidden="true">list_alt</i>
        <img src="/citadels/short-rules-expanded.png" alt="Памятка: ход, типы кварталов, подсчёт очков и настройки партии"/>
    </div>;
}

class DistrictPileCounters extends SetupHelp {
    show() {
        this.setState({open: true}, () => {
            if (!this.button || !this.tip) return;
            const anchor = this.button.getBoundingClientRect(), tip = this.tip.getBoundingClientRect();
            const width = document.documentElement.clientWidth, height = window.innerHeight;
            const beside = anchor.left >= tip.width + 16;
            const left = Math.max(8, Math.min(beside ? anchor.left - tip.width - 8 : anchor.right - tip.width, width - tip.width - 8));
            const top = Math.max(8, Math.min(beside ? anchor.top : anchor.bottom + 8, height - tip.height - 8));
            this.setState({left, top});
        });
    }
    render() {
        const {data} = this.props;
        const deck = data.districtDeckCount == null ? "—" : data.districtDeckCount;
        const discard = data.districtDiscardCount == null ? "—" : data.districtDiscardCount;
        return <div className="district-pile-counts" onMouseEnter={() => this.show()} onMouseLeave={this.close}>
            <button type="button" ref={button => this.button = button} aria-label={"В колоде: " + deck + ". В сбросе: " + discard}
                    aria-expanded={this.state.open} aria-describedby={this.state.open ? "district-pile-help" : undefined}
                    onFocus={() => this.show()} onBlur={this.close} onClick={() => this.show()}
                    onKeyDown={event => {if (event.key === "Escape") this.close();}}>
                <span><strong data-pile="deck">{deck}</strong><i className="material-icons" aria-hidden="true">style</i></span>
                <span><strong data-pile="discard">{discard}</strong><i className="material-icons" aria-hidden="true">layers_clear</i></span>
            </button>
            {this.state.open ? ReactDOM.createPortal(
                <div id="district-pile-help" role="tooltip" className="setup-help-tooltip district-pile-tooltip"
                     ref={tip => this.tip = tip} style={{left: this.state.left, top: this.state.top}}>
                    <div><strong>В колоде:</strong> {deck}</div><div><strong>В сбросе:</strong> {discard}</div>
                    <p>Когда колода заканчивается, сброс перемешивается и становится новой колодой.</p>
                    <p>Карты в руках, городах и на выборе в эти счётчики не входят.</p>
                </div>, document.body) : null}
        </div>;
    }
}

function CharacterChoice({game, prompt, roles, onChoose, selected}) {
    return <div className="choose-character">
        <p className="status-text">{prompt}</p>
        <div className="cards-list">
            {roles.map(role => <Card key={role} card={role} type="character" game={game} selected={role === selected}
                onClick={() => onChoose(role)}/>)}
        </div>
    </div>;
}

function DistrictActions({game, data}) {
    if (!game.canUseDistrictActions()) return null;
    const city = data.playerDistricts[data.userSlot] || [];
    const gold = data.playerGold[data.userSlot] || 0;
    const hand = data.player.hand || [];
    const sourceTypes = ["framework", "museum", "laboratory", "arsenal", "forgery", "architects_workshop", "conspirators_house", "divination_tower", "judicial_chamber", "flea_market", "catacombs"];
    return <>{city.map((card, sourceIndex) => {
        if (!sourceTypes.includes(card.type) || (card.type === "judicial_chamber" && card.judicialUsed)) return null;
        const used = data.turnId != null && card.actionsUsed && card.actionsUsed[card.type] === data.turnId;
        let unavailable = used;
        if (["museum", "laboratory", "framework", "architects_workshop"].includes(card.type) && !hand.length) unavailable = true;
        if (card.type === "framework" && !game.canUseFramework(sourceIndex)) unavailable = true;
        if (["forgery", "architects_workshop"].includes(card.type) && gold < 2) unavailable = true;
        if (card.type === "divination_tower" && !data.districtDeckCount) unavailable = true;
        if (card.type === "catacombs" && !CitadelsSetup.getCatacombsGold(card)) unavailable = true;
        if (card.type === "conspirators_house" && Object.keys(data.playerCharacter).length < 4) unavailable = true;
        if (unavailable) return null;
        const emptyFleaMarket = card.type === "flea_market" && !hand.length;
        const price = ["forgery", "architects_workshop"].includes(card.type) ? " · 2 золота" : "";
        return <button key={sourceIndex} disabled={emptyFleaMarket}
            title={emptyFleaMarket ? "Для обмена нужна хотя бы одна карта в руке" : undefined}
            onClick={() => game.handleDistrictAction(card.type, sourceIndex)}>
            {card.type === "museum" ? "Исп. Музей" : card.type === "flea_market" ? "Исп. Барахолку" : CitadelsSetup.districts[card.type].name}{city.filter(item => item.type === card.type).length > 1 ? " (" + (city.slice(0, sourceIndex + 1).filter(item => item.type === card.type).length) + ")" : ""}{price}
            {emptyFleaMarket ? " · нет карт в руке" : ""}
        </button>;
    })}</>;
}

class Game extends React.Component {

    componentDidMount() {
        this.gameName = "citadels";
        const initArgs = CommonRoom.roomInit(this);
        this.botHost = window.CitadelsBotHost?.(this.socket, this.userId, () =>
            popup.alert({content: "Не удалось рассчитать ход бота. Повторяем попытку. Если проблема останется, обновите страницу."}));
        this.historyKey = "citadels:history:v1:" + encodeURIComponent(this.userId);
        if (localStorage[this.historyKey] === "true") this.setState({historyEnabled: true});
        this.initSounds();
        if (window.CitadelsSlotRemoval) this.slotRemoval = new window.CitadelsSlotRemoval();
        if (typeof Image !== "undefined") {
            this.mirrorArt = new Image();
            this.mirrorArt.src = "/citadels/cards/mirror_hall.jpg";
        }
        this.socket.on("game-setup", (gameSetup) => {
            this.cityAnimations?.clear();
            this.slotRemoval?.clear();
            this.lastCityRevision = null;
            this.clearMirrorAnimations();
            this.seenMirrorBuilds.clear();
            this.clearPayouts();
            this.setState({gameSetup, finishingRound: null, mirrorAnimations: {}, incomeEffect: null, resourceEffect: null, abilityEffect: null, receiptEffects: [], emperorPayment: null});
        });
        this.socket.on("state", (state) => {
            this.botHost?.state(state);
            // Clicks from the previous render must already see any city removed by this update.
            this.latestPlayerDistricts = state.playerDistricts;
            const opened = window.commonRoom?.state?.profileOpened;
            if (state.namesHidden && opened && !state.authUsers?.[opened])
                window.commonRoom.toggleShowProfile(opened);
            CommonRoom.processCommonRoom(state, this.state, {
                maxPlayers: 8,
                largeImageKey: "citadels",
                details: "Citadels"
            }, this);
            const freshEffects = state.stateRevision > (this.lastCityRevision ?? -1);
            const newCityAction = freshEffects && state.cityAction;
            const roleEffects = freshEffects ? state.roleEffects || [] : [];
            const resumingAfterReveal = state.turnId === this.state.turnId && roleEffects.some(effect => effect.type === "roses");
            if (this.state.currentPlayer !== this.state.userSlot && state.currentPlayer === this.state.userSlot && !resumingAfterReveal)
                this.playSound("chime");
            const roundEnded = this.state.inited && this.state.phase >= 2 &&
                ((state.phase === 1 && state.roundNumber > this.state.roundNumber) ||
                 (state.phase === 0 && state.gameEndReason === "completed"));
            const finishEffects = roundEnded || !!this.state.finishingRound;
            const canAnimate = window.CitadelsCityAnimations && window.Element?.prototype.animate;
            const emperorPayment = canAnimate && roleEffects.find(e => e.type === "emperor-crown" && e.payment);
            const nextState = Object.assign({}, this.state, {
                userId: this.userId,
                userSlot: state.playerSlots.indexOf(this.userId),
                serverReceivedAt: Date.now(),
                sound: null
            }, state);
            if (nextState.userSlot !== this.state.userSlot || nextState.userSlot < 0)
                nextState.player = null;
            delete nextState.districtIncome;
            delete nextState.resourceGain;
            delete nextState.abilityGain;
            nextState.incomeEffect = this.receivePayout(state, state.districtIncome, "incomeEffect", finishEffects);
            nextState.resourceEffect = this.receivePayout(state, state.resourceGain, "resourceEffect", finishEffects);
            nextState.abilityEffect = this.receivePayout(state, state.abilityGain, "abilityEffect", finishEffects);
            delete nextState.payoutReceipts;
            const newReceipts = state.stateRevision > this.lastReceiptRevision ? state.payoutReceipts || [] : [];
            let releasePayment;
            if (emperorPayment) nextState.emperorPayment = emperorPayment;
            if (newReceipts.length) {
                this.lastReceiptRevision = state.stateRevision;
                newReceipts.forEach((receipt, index) => {
                    const held = emperorPayment && receipt.role === "4_2" && receipt.slot === emperorPayment.slot;
                    const release = this.queueReceipt({...receipt, id: `receipt-${state.stateRevision}-${index}`}, state.stateRevision, held);
                    if (held) releasePayment = release;
                });
                nextState.receiptEffects = this.visibleReceipts();
            }
            delete nextState.mirrorBuild;
            nextState.mirrorAnimations = this.receiveMirrorBuild(state, finishEffects);
            delete nextState.cityAction;
            delete nextState.roleEffects;
            let playCityAction;
            const cityCue = newCityAction && {destroy: "warlord-destroy", arsenal: "arsenal", confiscate: "confiscate",
                restore: "restorer-exchange", exchange: "diplomat-exchange", seize: "marshal-seize"}[newCityAction.type];
            const soundAtImpact = cityCue === "arsenal" || cityCue === "warlord-destroy";
            const roleCues = roleEffects.map(({type}) => type === "roses" ? "blackmail-reveal" :
                ["bandit-place", "puppeteer-swap", "shaman-look"].includes(type) ? type : null).filter(Boolean);
            const removedChests = newReceipts.filter(receipt => receipt.district === "old_chest");
            const transfers = newReceipts.filter(receipt => Number.isInteger(receipt.fromSlot));
            if (newCityAction || roleEffects.length) this.lastCityRevision = state.stateRevision;
            if ((newCityAction || roleEffects.length || removedChests.length || transfers.length) && canAnimate) {
                this.cityAnimations = this.cityAnimations || new window.CitadelsCityAnimations(this.releaseFinishedRound);
                const playRoles = roleEffects.length ? window.prepareCitadelsRoleEffects(this.cityAnimations, roleEffects, nextState.userSlot,
                    () => { if (state.sound) this.playSound(state.sound); },
                    () => {
                        releasePayment?.();
                        this.setState(previous => ({receiptEffects: this.visibleReceipts(),
                            emperorPayment: previous.emperorPayment === emperorPayment ? null : previous.emperorPayment}));
                    }) : null;
                const playMoves = this.cityAnimations.prepare(newCityAction || null, nextState.userSlot, this.sounds[cityCue || "all8"]?.duration,
                    soundAtImpact ? () => this.playSound(cityCue) : undefined, removedChests);
                playCityAction = revealPlayback => {
                    playMoves();
                    transfers.forEach(receipt => this.cityAnimations.transfer(receipt));
                    playRoles?.(revealPlayback);
                };
            }
            if (state.phase !== 0 || nextState.userId !== nextState.hostId) {
                nextState.showCreateGamePanel = false;
                nextState.setupPending = false;
                nextState.setupError = null;
            }
            this.resetLocalActionIfStale(nextState);
            const backgroundId = CitadelsSetup.normalizeBackgroundId(state.backgroundId);
            if (this.backgroundId !== backgroundId && document.body) {
                document.body.style.backgroundImage = 'url("' + CitadelsSetup.backgrounds[backgroundId].image + '")';
                this.backgroundId = backgroundId;
            }
            if (roundEnded) this.finishPredictionFlips();
            if (roundEnded && (this.hasTableAnimations() || playCityAction)) {
                nextState.finishingRound = {
                    playerCharacter: this.state.playerCharacter, viewerSlot: this.state.userSlot,
                    ownRoles: this.state.player?.character?.length ? this.state.player.character : null,
                    witched: this.state.witched, witchedstate: this.state.witchedstate, puppeteerMarks: this.state.puppeteerMarks
                };
            }
            const playRemoval = this.slotRemoval?.prepare(this.state, nextState);
            this.setState(nextState, () => {
                playRemoval?.();
                if (cityCue && !(soundAtImpact && playCityAction)) this.playSound(cityCue);
                let revealPlayback;
                for (const cue of roleCues) {
                    const playback = this.playSound(cue);
                    if (cue === "blackmail-reveal") revealPlayback = playback;
                }
                if (state.sound && state.sound !== cityCue && !(cityCue && state.sound === "all8") && !roleCues.includes(state.sound) && !emperorPayment
                    && (!(state.cityAction || state.roleEffects?.length) || freshEffects)) this.playSound(state.sound);
                playCityAction?.(revealPlayback);
                this.releaseFinishedRound();
            });
        });
        this.socket.on("setup-error", (message) => {
            this.setState({setupPending: false, setupError: message});
        });
        this.socket.on("player-state", (player) => {
            const nextState = Object.assign({}, this.state, {
                player: this.state.userSlot >= 0 && Array.isArray(player.hand) ? player : null
            });
            this.resetLocalActionIfStale(nextState);
            this.setState(nextState);
        });
        this.socket.on("prompt-delete-prev-room", (roomList) => {
            if (localStorage.acceptDelete =
                prompt(`Limit for hosting rooms per IP was reached: ${roomList.join(", ")}. Delete one of rooms?`, roomList[0]))
                location.reload();
        });
        this.socket.on("ping", (id) => {
            this.socket.emit("pong", id);
        });
        this.socket.on("message", (text) => {
            popup.alert({content: text});
        })
        window.socket.on("disconnect", (event) => {
            this.botHost?.stop();
            this.cityAnimations?.clear();
            this.slotRemoval?.clear();
            this.clearPayouts();
            this.clearMirrorAnimations();
            this.setState({
                mirrorAnimations: {},
                inited: false,
                finishingRound: null,
                emperorPayment: null,
                incomeEffect: null,
                resourceEffect: null,
                abilityEffect: null,
                receiptEffects: [],
                disconnected: true,
                disconnectReason: event.reason
            });
        });
        document.title = `Citadels - ${initArgs.roomId}`;
        this.socket.emit("init", initArgs);
    }

    hasTableAnimations() {
        return !!this.pendingPredictionFlips || this.cityAnimations?.active.size > 0 || this.receiptQueues.size > 0 || this.mirrorAnimationTimers.size > 0
            || Array.from(this.payouts.values()).some(payout => payout.timer != null);
    }

    finishPredictionFlips() {
        const tokens = document.querySelectorAll?.(".puppeteer-prediction.revealed") || [];
        const flips = Array.from(tokens).flatMap(token => token.getAnimations?.() || []);
        if (!flips.length) return;
        const pending = Promise.allSettled(flips.map(flip => flip.finished));
        this.pendingPredictionFlips = pending;
        pending.then(() => {
            if (this.pendingPredictionFlips !== pending) return;
            this.pendingPredictionFlips = null;
            this.releaseFinishedRound();
        });
    }

    releaseFinishedRound() {
        if (this.state.finishingRound && !this.hasTableAnimations()) this.setState({finishingRound: null});
    }

    receiveMirrorBuild(state, finishEffects) {
        const active = Object.assign({}, this.state.mirrorAnimations);
        for (const [id, animation] of Object.entries(active)) {
            if ((!finishEffects && (state.phase === 0 || state.winnerPlayer != null))
                || !(state.playerDistricts && state.playerDistricts[animation.slot] || []).some(card => card.instanceId === id)) {
                clearTimeout(this.mirrorAnimationTimers.get(id));
                this.mirrorAnimationTimers.delete(id);
                delete active[id];
            }
        }
        const event = state.mirrorBuild;
        if (!event || typeof event.instanceId !== "string" || this.seenMirrorBuilds.has(event.instanceId)) return active;
        this.seenMirrorBuilds.add(event.instanceId);
        if (state.phase === 0 || state.winnerPlayer != null
            || !(state.playerDistricts && state.playerDistricts[event.slot] || []).some(card => card.instanceId === event.instanceId)
            || (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) return active;
        active[event.instanceId] = {slot: event.slot, startedAt: Date.now()};
        // Fallback for hidden tabs, removed surfaces and interrupted CSS animations.
        this.mirrorAnimationTimers.set(event.instanceId, setTimeout(() => this.finishMirrorAnimation(event.instanceId), 2700));
        return active;
    }

    finishMirrorAnimation(instanceId) {
        clearTimeout(this.mirrorAnimationTimers.get(instanceId));
        this.mirrorAnimationTimers.delete(instanceId);
        this.setState(previous => {
            const mirrorAnimations = Object.assign({}, previous.mirrorAnimations);
            delete mirrorAnimations[instanceId];
            return {mirrorAnimations};
        }, this.releaseFinishedRound);
    }

    clearMirrorAnimations() {
        for (const timer of this.mirrorAnimationTimers.values()) clearTimeout(timer);
        this.mirrorAnimationTimers.clear();
    }

    receivePayout(state, event, field, finishEffects) {
        const previous = this.payouts.get(field);
        if (previous) {
            if (((state.phase >= 2 || finishEffects) && previous.turnId === state.turnId) || (finishEffects && !event && previous.timer != null))
                return this.state[field];
            clearTimeout(previous.timer);
            this.payouts.delete(field);
        }
        if ((!finishEffects && state.phase < 2) || !event || event.turnId !== state.turnId) return null;
        const payout = {turnId: state.turnId, order: ++this.payoutSequence};
        payout.timer = setTimeout(() => {
            payout.timer = null;
            this.setState({[field]: null}, this.releaseFinishedRound);
        }, this.payoutLifetime);
        this.payouts.set(field, payout);
        return event;
    }

    visibleReceipts() {
        return Array.from(this.receiptQueues.values(), queue => queue.items[0]).filter(receipt => !receipt.held);
    }

    queueReceipt(receipt, revision, held = false) {
        // All end-of-turn sources of the same resource light up with one total on the portrait.
        const endBonus = ["poor_house", "artisans_court", "park"].includes(receipt.district);
        let key = receipt.district || ["2_3", "2_4"].includes(receipt.role) || Number.isInteger(receipt.fromSlot) ? receipt.id : receipt.slot + "/" + receipt.character;
        if (endBonus) key = [revision, receipt.slot, receipt.gold ? "gold" : "cards"].join("/");
        const existing = this.receiptQueues.get(key);
        if (existing && endBonus) {
            const total = existing.items[0];
            total.sources.push(receipt.sourceId);
            total.gold += receipt.gold;
            total.cards += receipt.cards;
            return;
        }
        if (held) receipt.held = true;
        if (endBonus) receipt.sources = [receipt.sourceId];
        const queue = existing || {items: []};
        queue.items.push(receipt);
        this.receiptQueues.set(key, queue);
        const start = () => {
            if (queue.items[0].held) return;
            queue.items[0].order = ++this.payoutSequence;
            queue.timer = setTimeout(() => {
                queue.items.shift();
                if (queue.items.length) start();
                else this.receiptQueues.delete(key);
                this.setState({receiptEffects: this.visibleReceipts()}, this.releaseFinishedRound);
            }, this.payoutLifetime);
        };
        if (!existing) start();
        if (held) return () => {
            if (!receipt.held || this.receiptQueues.get(key) !== queue) return;
            delete receipt.held;
            if (queue.items[0] === receipt) start();
        };
    }

    clearPayouts() {
        this.pendingPredictionFlips = null;
        for (const {timer} of this.payouts.values()) clearTimeout(timer);
        this.payouts.clear();
        for (const queue of this.receiptQueues.values()) clearTimeout(queue.timer);
        this.receiptQueues.clear();
        this.payoutSequence = 0;
        this.lastReceiptRevision = -1;
    }

    componentWillUnmount() {
        this.botHost?.stop();
        this.cityAnimations?.clear();
        this.slotRemoval?.clear();
        this.clearPayouts();
        this.clearMirrorAnimations();
        this.handleBodyRelease();
    }

    resetLocalActionIfStale(state) {
        const
            hasLocalSelection = state.userAction || state.cardChosen.length || state.puppeteerTarget || state.playerChosen != null || state.buildTarget != null,
            player = state.player || {},
            isCurrentPlayer = state.currentPlayer === state.userSlot,
            resetLocalSelection = () => {
                state.puppeteerTarget = null;
                state.userAction = null;
                state.cardChosen = [];
                state.playerChosen = null;
                state.buildTarget = null;
                state.districtSource = null;
                state.mirrorTarget = null;
                state.mirrorReplacement = null;
                state.fleaMarketContext = null;
            };
        if (!hasLocalSelection)
            return;
        const chosenSlots = [state.playerChosen, state.mirrorTarget?.[0]];
        if (player.action === "diplomat-action" && state.cardChosen.length === 2
            && !this.hasDiplomatDistrict(state.cardChosen[0], state.cardChosen[1], state.playerDistricts))
            return resetLocalSelection();
        if (state.playerCharacter && chosenSlots.some(slot => Number.isInteger(slot) && !state.playerCharacter[slot]))
            return resetLocalSelection();
        if (state.puppeteerTarget) {
            const {slot, user} = state.puppeteerTarget;
            const allowed = state.userAction === "puppeteer-guess" ? this.canPredictPuppeteerRole(slot, state) : this.isPuppeteerTarget(slot, state);
            if (!allowed || state.turnId !== this.state.turnId || state.playerSlots[slot] !== user) return resetLocalSelection();
        }
        if (state.userAction === "mixed-income" && (state.turnId !== state.mixedIncomeTurn || !state.incomeAction || !this.canSplitIncome(state)))
            return resetLocalSelection();
        if (state.userAction === "restore" && (state.restoreRevision !== state.stateRevision
            || player.action !== "restorer-action" || !this.canUseDistrictActions(state)))
            return resetLocalSelection();
        if (state.mirrorReplacement && (state.mirrorReplacement.revision !== state.stateRevision
            || !this.canUseDistrictActions(state) || state.turnId !== this.state.turnId
            || (state.mirrorReplacement.action === "restore" && player.action !== "restorer-action")
            || JSON.stringify(player.hand) !== JSON.stringify(this.state.player?.hand)))
            return resetLocalSelection();
        if (state.userAction === "flea_market" && !this.isFleaMarketContextCurrent(state))
            return resetLocalSelection();
        if (state.mirrorTarget && this.state.player && state.player
            && JSON.stringify(this.state.player.hand) !== JSON.stringify(state.player.hand))
            return resetLocalSelection();
        if (!state.player || !isCurrentPlayer || state.phase === 0 || state.winnerPlayer != null)
            return resetLocalSelection();
        if (state.userAction) {
            const actionByUserAction = {
                magician: "magician-action",
                emperor: "emperor-action",
                spy: "spy-action",
                "cardinal-action-player": "cardinal-action",
                "cardinal-action-cards": "cardinal-action"
            };
            if (actionByUserAction[state.userAction] && player.action !== actionByUserAction[state.userAction])
                return resetLocalSelection();
            if (!actionByUserAction[state.userAction] && state.phase !== 2)
                return resetLocalSelection();
        } else if (state.cardChosen.length && !["magistrate-action", "blackmailer-action", "diplomat-action"].includes(player.action)) {
            return resetLocalSelection();
        }
    }

    constructor() {
        super();
        this.seenMirrorBuilds = new Set();
        this.onShowEmote = () => this.playSound("emote");
        this.releaseFinishedRound = this.releaseFinishedRound.bind(this);
        this.payouts = new Map();
        this.receiptQueues = new Map();
        this.payoutSequence = 0;
        this.payoutLifetime = 1920; // Allow the 1872 ms CSS animation its last paint before unmounting.
        this.lastReceiptRevision = -1;
        this.mirrorAnimationTimers = new Map();
        this.state = {
            mirrorAnimations: {},
            inited: false,
            userAction: null,
            cardChosen: [],
            puppeteerTarget: null,
            playerChosen: null,
            historyEnabled: false,
            soundsMuted: localStorage.citadelsSoundsMuted === "true"
        };
    }

    initSounds() {
        this.sounds = {};
        if (typeof Audio !== "undefined") {
            for (const cue of ["all8", "arsenal", "confiscate", "restorer-exchange", "diplomat-exchange", "marshal-seize",
                "warlord-destroy", "bandit-place", "blackmail-reveal", "puppeteer-swap", "shaman-look", "emote"]) this.getSound(cue);
        }
    }

    getSound(name) {
        if (!this.sounds[name]) {
            this.sounds[name] = new Audio(`/citadels/sounds/${name}.mp3`);
            // The reveal recording is 15.5 dB louder (RMS) than threat.mp3 before applying the requested 20%.
            const revealVolume = 0.8 * 0.2 * 10 ** (-15.5 / 20);
            this.sounds[name].volume = ({confiscate: 0.56, emote: 0.2, "blackmail-reveal": revealVolume})[name] ?? 0.8;
        }
        return this.sounds[name];
    }

    playSound(name) {
        if (!name || this.state.soundsMuted)
            return;
        const sound = this.getSound(name);
        sound.currentTime = 0;
        return sound.play()?.then(() => sound, () => null);
    }

    handleToggleHistory() {
        const historyEnabled = !this.state.historyEnabled;
        this.setState({historyEnabled});
        try {
            localStorage[this.historyKey] = String(historyEnabled);
        } catch (_) { /* Keep the session preference if storage is read-only */ }
    }

    handleToggleSounds() {
        const soundsMuted = !this.state.soundsMuted;
        localStorage.citadelsSoundsMuted = soundsMuted ? "true" : "false";
        if (soundsMuted && this.sounds)
            Object.values(this.sounds).forEach(sound => sound.pause());
        this.setState({soundsMuted});
    }

    handleSpectatorsClick() {
        this.socket.emit("spectators-join");
    }

    handlePlayerJoin(seat) {
        this.socket.emit("players-join", seat);
    }

    handleActionCharacter(char) {
        this.state.player.action === 'choose' ?
            this.socket.emit("take-character", char) :
            this.socket.emit("discard-character", char);
    }

    handleTakeResource(res) {
        this.socket.emit('take-resources', res)
    }

    handleTakeCard(card, player = this.state.player, turnId = this.state.turnId) {
        const action = player.action;
        if (["district-peek", "spy-cards"].includes(action)) return;
        if (["shaman-card", "shaman-return", "shaman-keep"].includes(action))
            return this.socket.emit(action, card, turnId);
        const event = {
            "wizard-card-action": "wizard-choose-card", "scholar-response": "scholar-response"
        }[action] || "take-card";
        this.socket.emit(event, card);
    }

    getCardChoicePrompt(player) {
        switch (player.action) {
            case "district-peek": return "Башня прорицателя: верхние карты по порядку (только просмотр)";
            case "spy-cards": return "Просмотр карт";
            case "shaman-card": return "Выберите карту из руки соперника";
            case "shaman-return": return "Выберите карту для соперника";
            case "shaman-keep": return "Выберите карту для себя";
            default: return "Выберите карту";
        }
    }

    handleCloseDistrictPeek() {
        this.socket.emit("district-peek-close");
    }

    canSplitIncome(state = this.state) {
        return CitadelsSetup.canSplitIncome(state.playerDistricts[state.userSlot] || [], state.currentCharacter);
    }

    handleTakeIncome(turnId = this.state.turnId, points = false) {
        if (points || !this.canSplitIncome()) return this.socket.emit('take-income', turnId);
        this.setUserAction("mixed-income", {mixedIncomeTurn: turnId});
    }

    handleMixedIncome(cards) {
        this.socket.emit('mixed-income', cards, this.state.mixedIncomeTurn);
        this.handleStopUserAction();
    }

    toggleCardChoose(card) {
        const
            array = this.state.cardChosen,
            cardInd = array.indexOf(card);
        if (~cardInd)
            array.splice(cardInd, 1);
        else
            array.push(card);
        this.setState(this.state);
    }

    handleClickHandCard(cardInd, forGold) {
        if (this.state.userAction === "restore") {
            if (!this.canUseDistrictActions() || this.state.restoreRevision !== this.state.stateRevision)
                return this.handleStopUserAction();
            if (this.getRestorationReason(this.state.districtSource, cardInd)) return;
            if (this.state.player.hand[cardInd]?.type === "mirror_hall") return this.chooseReplacementCopy(cardInd);
            this.socket.emit("restore-district", this.state.districtSource, cardInd, this.state.stateRevision);
            this.handleStopUserAction();
            return;
        }
        if (this.state.userAction === "flea_market") {
            if (!this.isFleaMarketContextCurrent()) return this.handleStopUserAction();
            if (!Number.isInteger(cardInd) || !this.state.player.hand[cardInd]) return;
            this.socket.emit("flea-market-action", cardInd, this.state.districtSource);
            this.handleStopUserAction();
            return;
        }
        if (this.state.userAction === "mirror_hall" && this.state.buildTarget === cardInd)
            return this.handleStopUserAction();
        if (["cardinal-action-player", "mirror_hall", "conspirators_house", "mixed-income", "puppeteer-guess"].includes(this.state.userAction))
            return;
        if (this.state.userAction === "magician")
            this.toggleCardChoose(cardInd);
        else if (this.state.userAction === "framework") {
            if (this.isHandBuildTargetBlocked(cardInd)) return;
            if (this.state.player.hand[cardInd]?.type === "mirror_hall") return this.chooseReplacementCopy(cardInd);
            this.socket.emit('framework-action', cardInd, this.state.districtSource);
            this.handleStopUserAction();
        } else if (this.state.userAction === "museum") {
            this.socket.emit('museum-action', cardInd, this.state.districtSource);
            this.handleStopUserAction();
        } else if (this.state.userAction === "laboratory") {
            this.socket.emit('laboratory-action', cardInd, this.state.districtSource);
            this.handleStopUserAction();
        } else if (this.state.userAction === "den_of_thieves" && !forGold) {
            if (cardInd !== this.state.buildTarget)
                this.toggleCardChoose(cardInd);
        } else if (this.state.userAction === "cardinal-action-cards") {
            if (cardInd !== this.state.buildTarget)
                this.toggleCardChoose(cardInd);
        } else if (this.state.userAction === "necropolis" && !forGold) {
        } else if (this.state.player.action === "seer-return") {
            this.socket.emit("seer-return", cardInd);
        } else {
            if (this.state.buildingBan) return popup.alert({content: "Строительство запрещено Судейской палатой"});
            if (this.isHandBuildTargetBlocked(cardInd)) return;
            const cardType = this.state.player.hand[cardInd].type;
            if (!forGold && cardType === "mirror_hall")
                this.setUserAction("mirror_hall", {buildTarget: cardInd});
            else if (!forGold && cardType === "necropolis" && this.state.playerDistricts[this.state.userSlot].length && (this.state.buildDistricts > 0 || this.state.player.hand[cardInd].wizard))
                this.setUserAction("necropolis", {buildTarget: cardInd});
            else if (!forGold && cardType === "den_of_thieves" && this.state.player.hand.length > 1 && (this.state.buildDistricts > 0 || this.state.player.hand[cardInd].wizard))
                this.setUserAction("den_of_thieves", {buildTarget: cardInd});
            else if (this.state.currentCharacter === "5_3" && this.state.buildDistricts && Object.keys(this.state.playerCharacter).some((player) => this.isCardinalActionAvailable(cardInd, player)))
                this.setUserAction("cardinal-action-player", {buildTarget: cardInd});
            else
                this.socket.emit('build', cardInd);
        }
    }

    canBuildDistrictType(type, removeIndex) {
        const data = this.state, city = data.playerDistricts[data.userSlot] || [];
        return CitadelsSetup.canAddDistrict(city, type, this.getGameRules(), {
            removeIndex, ignoreLimit: CitadelsSetup.countDistricts(city, "quarry") > 0 || data.currentCharacter === "3_2"
        });
    }

    chooseReplacementCopy(cardInd) {
        const {districtSource, userAction, stateRevision} = this.state;
        this.setUserAction("mirror_hall", {buildTarget: cardInd, districtSource,
            mirrorReplacement: {action: userAction, revision: stateRevision}});
    }

    canBuildMirrorItself() {
        const data = this.state, mirror = data.player.hand[data.buildTarget];
        if (data.mirrorReplacement?.action === "restore")
            return !!mirror && !this.getRestorationReason(data.districtSource, data.buildTarget, mirror);
        if (data.mirrorReplacement?.action === "framework")
            return !!mirror && !this.getHandBuildStatus(data.buildTarget, {mirrorSelfOnly: true}).reason;
        return mirror && this.canBuildDistrictType("mirror_hall")
            && !CitadelsSetup.getCharacterBuildRestriction(data.currentCharacter, mirror, data.player.shamanForbiddenKind);
    }

    isHandBuildTargetBlocked(index) {
        const data = this.state, card = data.player && data.player.hand && data.player.hand[index];
        if (!card || data.phase !== 2 || data.currentPlayer !== data.userSlot || data.player.action === "seer-return") return false;
        if (data.userAction === "mixed-income") return true;
        if (data.userAction === "restore") return !!this.getRestorationReason(data.districtSource, index);
        if (data.userAction && data.userAction !== "framework") return false;
        if (data.userAction === "framework" && card.type === "mirror_hall") return !!this.getHandBuildStatus(index).reason;
        if (CitadelsSetup.getCharacterBuildRestriction(data.currentCharacter, card, data.player.shamanForbiddenKind)) {
            if (card.type !== "mirror_hall") return true;
            return !!this.getHandBuildStatus(index).reason;
        }
        return !data.userAction && !["mirror_hall", "necropolis"].includes(card.type) && !this.canBuildDistrictType(card.type);
    }

    canCopyMirrorTarget(slot, index) {
        return this.getMirrorTargetStatus(slot, index).available;
    }

    getMirrorTargetStatus(slot, index) {
        const data = this.state, card = data.playerDistricts[slot] && data.playerDistricts[slot][index];
        let reason;
        if (!card) reason = "Нет постройки";
        else if (slot === data.userSlot) reason = "Можно копировать только чужой квартал";
        else if (card.type === "theater") reason = "Зеркальный чертог не может копировать Театр";
        if (reason) return {available: false, reason};
        if (data.mirrorReplacement?.action === "restore") {
            reason = this.getRestorationReason(data.districtSource, data.buildTarget, card);
            return {available: !reason, cost: 0, reason};
        }
        const status = this.getHandBuildStatus(data.buildTarget, {mirrorTarget: [slot, index]});
        return Object.assign({}, status, {available: !status.reason});
    }

    handleBuildMirror(targetSlot, targetCardIndex) {
        if (this.state.userAction !== "mirror_hall") return;
        const {mirrorReplacement, districtSource, buildTarget, stateRevision} = this.state;
        if (mirrorReplacement && (mirrorReplacement.revision !== stateRevision || !this.canUseDistrictActions()))
            return this.handleStopUserAction();
        if (targetSlot === undefined && !this.canBuildMirrorItself()) return;
        if (targetSlot !== undefined && !this.canCopyMirrorTarget(targetSlot, targetCardIndex)) return;
        if (mirrorReplacement) {
            const target = targetSlot === undefined ? [] : [targetSlot, targetCardIndex];
            if (mirrorReplacement.action === "restore")
                this.socket.emit("restore-district", districtSource, buildTarget, stateRevision, ...target);
            else this.socket.emit("framework-action", buildTarget, districtSource, stateRevision, ...target);
            return this.handleStopUserAction();
        }
        if (this.state.currentCharacter === "5_3" && Object.keys(this.state.playerCharacter || {}).some(slot => this.isCardinalActionAvailable(this.state.buildTarget, slot))) {
            this.setUserAction("cardinal-action-player", {buildTarget: this.state.buildTarget,
                mirrorTarget: targetSlot === undefined ? null : [targetSlot, targetCardIndex]});
            return;
        }
        if (targetSlot === undefined)
            this.socket.emit("build-mirror", this.state.buildTarget);
        else
            this.socket.emit("build-mirror", this.state.buildTarget, targetSlot, targetCardIndex);
        this.handleStopUserAction();
    }

    getGameRules() {
        return CitadelsSetup.normalizeRules(this.state.gameSetup ? this.state.gameSetup.rules : undefined);
    }

    getCardValue(card) {
        return card.cost + (card.decoration === true ? 1 : card.decoration || 0);
    }

    hasDiplomatDistrict(slot, index, cities = this.latestPlayerDistricts || this.state.playerDistricts) {
        const shown = this.state.playerDistricts?.[slot]?.[index], current = cities?.[slot]?.[index];
        return !!shown && !!current && shown.type === current.type && shown.instanceId === current.instanceId;
    }

    getDiplomatTarget(slot, index) {
        const data = this.state, rules = this.getGameRules(), ownCity = data.playerDistricts[data.userSlot] || [];
        if (!this.hasDiplomatDistrict(slot, index)) return {available: false, reason: "Нет постройки"};
        const selected = data.cardChosen;
        const pair = selected.length === 2 && (slot === data.userSlot) !== (selected[0] === data.userSlot);
        const ownIndex = slot === data.userSlot ? index : pair ? selected[1] : null;
        const opponent = slot !== data.userSlot ? slot : pair ? selected[0] : null;
        const opponentIndex = slot !== data.userSlot ? index : pair ? selected[1] : null;
        const opponentCity = data.playerDistricts[opponent] || [], ownCard = ownCity[ownIndex], opponentCard = opponentCity[opponentIndex];
        const citySize = data.citySize || CitadelsSetup.getCitySize((data.playerSlots || []).filter(player => player !== null).length, rules);
        const cost = pair && ownCard && opponentCard ? Math.max(0, this.getCardValue(opponentCard) + CitadelsSetup.getGreatWallCount(opponentCity) - this.getCardValue(ownCard)) : null;
        let reason = CitadelsSetup.getRankEightProtection(data, opponent) || CitadelsSetup.getKeepProtection(opponentCity, opponentIndex)
            || CitadelsSetup.getKeepProtection(ownCity, ownIndex);
        if (reason) return {cost, available: false, reason};
        if (opponent !== null && !rules.diplomatCompleteCity && CitadelsSetup.getCityDistrictCount(opponentCity) >= citySize) reason = "Обмен с завершённым городом запрещён настройками";
        else if (pair && ownCard && opponentCard && (!CitadelsSetup.canAddDistrict(ownCity, opponentCard.type, rules, {removeIndex: ownIndex})
            || !CitadelsSetup.canAddDistrict(opponentCity, ownCard.type, rules, {removeIndex: opponentIndex}))) reason = "Обмен превысит лимит повторяющихся карт";
        else if (cost !== null && (data.playerGold && data.playerGold[data.userSlot] || 0) < cost) reason = "Недостаточно золота: нужно " + cost;
        const details = cost !== null ? null
            : selected.length ? "Выберите вторую сторону обмена" : "Выберите первую сторону обмена";
        return {cost, available: !reason, reason, details};
    }

    getRankEightTarget(slot, index) {
        const data = this.state, action = data.player && data.player.action;
        if (data.userAction || data.phase !== 2 || data.currentPlayer !== data.userSlot) return null;
        const rankEightAction = ["warlord-action", "marshal-action", "diplomat-action", "strategist-action"].includes(action);
        if (!rankEightAction) return null;
        if (action === "diplomat-action") return this.getDiplomatTarget(slot, index);
        const city = data.playerDistricts[slot] || [], card = city[index];
        if (!card) return {available: false, reason: "Нет постройки"};
        if (action === "strategist-action") {
            if (!this.canUseDistrictActions()) return {available: false, reason: "Действия с постройками недоступны"};
            const target = CitadelsSetup.getStrategistTarget(city, index, data.playerGold[data.userSlot], data.citySize,
                CitadelsSetup.getRankEightProtection(data, slot));
            return {...target, available: !target.reason, details: card.buildDiscount > 0 ? "Сохранится скидка на строительство " + card.buildDiscount : null};
        }
        const cost = this.getCardValue(card) + CitadelsSetup.getGreatWallCount(city) - (action === "warlord-action" ? 1 : 0);
        const citySize = data.citySize || CitadelsSetup.getCitySize((data.playerSlots || []).filter(player => player !== null).length, this.getGameRules());
        let reason = CitadelsSetup.getRankEightProtection(data, slot) || CitadelsSetup.getKeepProtection(city, index);
        if (reason) return {cost, available: false, reason};
        if (CitadelsSetup.getCityDistrictCount(city) >= citySize) reason = "Город завершён";
        else if (action === "marshal-action" && slot === data.userSlot) reason = "Выберите чужую постройку";
        else if (action === "marshal-action" && this.getCardValue(card) > 3) reason = "Стоимость захватываемой постройки больше 3";
        else if (action === "marshal-action" && !CitadelsSetup.canAddDistrict(data.playerDistricts[data.userSlot] || [], card.type, this.getGameRules())) reason = "Превышен лимит повторяющихся карт";
        else if ((data.playerGold && data.playerGold[data.userSlot] || 0) < cost) reason = "Недостаточно золота: нужно " + cost;
        return {cost, available: !reason, reason};
    }

    getForeignMirrorDistricts() {
        return Object.entries(this.state.playerDistricts)
            .filter(([slot]) => Number(slot) !== this.state.userSlot)
            .flatMap(([, city]) => city.filter(card => card.type !== "theater"));
    }

    getRestorationReason(index, handIndex, selectedBuilding) {
        const data = this.state;
        const incoming = data.player.hand[handIndex], rules = this.getGameRules();
        const reasonFor = building => CitadelsSetup.getRestorationReason(data.playerDistricts[data.userSlot], index, incoming,
            rules, data.buildingBan, data.player.shamanForbiddenKind, building);
        const reason = reasonFor(selectedBuilding || incoming);
        if (reason && !selectedBuilding && incoming?.type === "mirror_hall"
            && this.getForeignMirrorDistricts().some(building => !reasonFor(building))) return null;
        return reason;
    }

    getRestorerTarget(slot, index) {
        const data = this.state;
        if (data.userAction || data.phase !== 2 || data.currentPlayer !== data.userSlot || (!data.player || data.player.action !== "restorer-action")) return null;
        let reason;
        if (slot !== data.userSlot) reason = "Выберите постройку в своём городе";
        else if (!this.canUseDistrictActions()) reason = "Действия с постройками недоступны";
        else if (data.buildingBan) reason = "Строительство запрещено Судейской палатой";
        else if (!data.player.hand.some((_, handIndex) => !this.getRestorationReason(index, handIndex)))
            reason = "В руке нет подходящей замены";
        return {available: !reason, reason, details: reason ? null : "Нажмите, чтобы выбрать замену из руки"};
    }

    getHandBuildStatus(index, options = {}) {
        const data = this.state, card = data.player && data.player.hand[index];
        if (!card) return {cost: 0, reason: null};
        const baseCost = this.getBuildCost(index), city = data.playerDistricts[data.userSlot] || [];
        const frameworkIndex = options.goldOnly ? undefined : options.frameworkIndex !== undefined ? options.frameworkIndex
            : data.userAction === "framework" || data.mirrorReplacement?.action === "framework" ? data.districtSource : undefined;
        const selectedNecropolis = !options.goldOnly && data.userAction === "necropolis" && data.buildTarget === index;
        const selectedDen = !options.goldOnly && data.userAction === "den_of_thieves" && data.buildTarget === index;
        const paymentCards = new Set((data.cardChosen || []).filter(cardIndex => Number.isInteger(cardIndex) && cardIndex !== index && data.player.hand[cardIndex])).size;
        const cost = frameworkIndex !== undefined || selectedNecropolis ? 0 : selectedDen ? Math.max(0, baseCost - paymentCards) : baseCost;
        let reason = null;
        if (data.phase !== 2) reason = "Строительство доступно только в основной ход";
        else if (data.currentPlayer !== data.userSlot) reason = "Сейчас ход другого игрока";
        else if (data.buildingBan) reason = "Строительство запрещено Судейской палатой";
        else if (!this.canUseDistrictActions()) reason = "Сначала завершите обязательное действие";
        else if (data.buildDistricts === -1) reason = "Этот персонаж не может строить кварталы";
        if (reason) return {cost, reason};

        const candidates = [];
        const addCandidate = (building, price, removeIndex) => candidates.push({building, price, removeIndex});
        const mirrorDistricts = card.type === "mirror_hall" && !options.goldOnly && !options.mirrorSelfOnly && !options.mirrorTarget
            ? this.getForeignMirrorDistricts() : [];
        const addFrameworkCandidates = removeIndex => {
            addCandidate(card, 0, removeIndex);
            for (const building of mirrorDistricts) addCandidate(building, 0, removeIndex);
        };
        if (options.mirrorTarget) {
            const [slot, targetIndex] = options.mirrorTarget;
            const building = (data.playerDistricts[slot] || [])[targetIndex];
            if (building && (frameworkIndex === undefined || city[frameworkIndex]?.type === "framework")) addCandidate(building, cost, frameworkIndex);
        } else if (frameworkIndex !== undefined) {
            if (city[frameworkIndex]?.type === "framework") addFrameworkCandidates(frameworkIndex);
        } else if (selectedNecropolis) {
            city.forEach((_, removeIndex) => addCandidate(card, 0, removeIndex));
        } else if (selectedDen) {
            addCandidate(card, cost);
        } else {
            addCandidate(card, baseCost);
            if (!options.goldOnly) {
                for (const building of mirrorDistricts) addCandidate(building, baseCost);
                if (card.type === "den_of_thieves") addCandidate(card, Math.max(0, baseCost - (data.player.hand.length - 1)));
                city.forEach((building, removeIndex) => {
                    if (building.type === "framework") addFrameworkCandidates(removeIndex);
                    else if (card.type === "necropolis") addCandidate(card, 0, removeIndex);
                });
            }
        }
        const gold = data.playerGold && data.playerGold[data.userSlot] || 0;
        const goldNeeded = baseCost - gold;
        const canFinance = !options.goldOnly && !selectedDen && data.player.action === "cardinal-action"
            && goldNeeded > 0 && goldNeeded < data.player.hand.length
            && Object.keys(data.playerCharacter || {}).some(slot => Number(slot) !== data.userSlot && data.playerGold[slot] >= goldNeeded);
        let closestFailure = -1;
        reason = "Сначала завершите обязательное действие";
        for (const {building, price, removeIndex} of candidates) {
            const failures = [
                CitadelsSetup.getCharacterBuildRestriction(data.currentCharacter, building, data.player.shamanForbiddenKind),
                data.buildDistricts === 0 && building.type !== "stable" && !card.wizard
                    && !CitadelsSetup.hasUnlimitedColorBuild(data.currentCharacter, building) ? "Достигнут лимит строительства в ход" : null,
                building.type === "secret_vault" ? "Тайное убежище нельзя построить" : null,
                !this.canBuildDistrictType(building.type, removeIndex) ? "Превышен лимит повторяющихся кварталов" : null,
                gold < price && !(canFinance && price === baseCost) ? "Недостаточно золота" : null
            ];
            const failure = failures.findIndex(Boolean);
            if (failure === -1) return {cost, reason: null,
                requiresFramework: removeIndex !== undefined && frameworkIndex === undefined && card.type !== "necropolis"};
            // Explain the remaining obstacle of the closest legal construction method.
            if (failure > closestFailure) {
                closestFailure = failure;
                reason = failures[failure];
            }
        }
        return {cost, reason};
    }

    getHandBuildHint(index, status) {
        if (this.state.userAction === "mixed-income") return undefined;
        if (this.state.userAction === "restore") {
            const data = this.state, city = data.playerDistricts[data.userSlot], outgoing = data.districtSource;
            const reason = this.getRestorationReason(outgoing, index);
            if (reason) return reason;
            if (data.player.hand[index]?.type === "mirror_hall") return "Бесплатная замена. Выберите квартал для копирования";
            const after = city.map((card, i) => i === outgoing ? data.player.hand[index] : card);
            return "Бесплатная замена. Размер города " + CitadelsSetup.getCityDistrictCount(city) + " → " + CitadelsSetup.getCityDistrictCount(after);
        }
        if (!this.state.userAction && this.state.player.action === "restorer-action") return "Сначала выберите постройку в своём городе";
        if (this.state.userAction === "flea_market")
            return "Нажмите, чтобы обменять карту Барахолкой";
        const {cost, reason} = status || this.getHandBuildStatus(index);
        return reason || "Стоимость постройки: " + cost;
    }

    getBuildCost(cardInd) {
        const building = this.state.player.hand[cardInd];
        return CitadelsSetup.getBuildCost(this.state.playerDistricts[this.state.userSlot], building);
    }

    isCardinalActionAvailable(cardInd, target) {
        const goldNeeded = this.getBuildCost(cardInd) - this.state.playerGold[this.state.userSlot];
        if (goldNeeded <= 0)
            return false;
        if (goldNeeded > (this.state.player.hand.length - 1))
            return false;
        if (goldNeeded > this.state.playerGold[target])
            return false;
        return true;
    }

    handleCardinalActionPlayer(player) {
        this.setUserAction("cardinal-action-cards", {buildTarget: this.state.buildTarget, playerChosen: player, mirrorTarget: this.state.mirrorTarget});
    }

    handleCardinalActionCards() {
        const goldNeeded = this.getBuildCost(this.state.buildTarget) - this.state.playerGold[this.state.userSlot];
        if (this.state.cardChosen.length === goldNeeded) {
            if (this.state.mirrorTarget)
                this.socket.emit("cardinal-sell", this.state.playerChosen, this.state.buildTarget, this.state.cardChosen, this.state.mirrorTarget[0], this.state.mirrorTarget[1]);
            else
                this.socket.emit("cardinal-sell", this.state.playerChosen, this.state.buildTarget, this.state.cardChosen);
            this.handleStopUserAction();
        }
    }

    isTrueBlackmail(card) {
        const {blackmailed, player, trueBlackmailed} = this.state;
        return trueBlackmailed === card || (blackmailed.includes(card) && player?.trueBlackmailed === card);
    }

    handleBlackmailedResponse(res) {
        this.socket.emit('blackmailed-response', res)
    }

    canClaimMagistrate() {
        const data = this.state, rules = this.getGameRules();
        const targetCity = data.playerDistricts[data.targetSlot] || [];
        const building = targetCity[targetCity.length - 1];
        return rules.magistrateOverLimit || !building || CitadelsSetup.canAddDistrict(data.playerDistricts[data.userSlot] || [], building.type, rules);
    }

    handleTokenOpen(res) {
        if (res === "yes" && this.state.player.action === "magistrate-open" && !this.canClaimMagistrate()) return;
        this.state.player.action === 'magistrate-open' ?
            this.socket.emit('magistrate-open', res) :
            this.socket.emit('blackmailed-open', res)
    }

    handleMagician(slot, cards) {
        this.socket.emit('exchange-hand', slot, cards)
    }

    handleWizard(slot) {
        this.socket.emit('wizard-choose-player', slot)
    }

    handleEmperor(slot, res) {
        if (res === null) {
            if (this.state.player.action === 'emperor-nores-action')
                return this.socket.emit('emperor-crown', slot, 'coin');
            this.setState(Object.assign(this.state, {
                userAction: 'emperor',
                playerChosen: slot
            }));
        } else {
            this.socket.emit('emperor-crown', this.state.playerChosen, res);
            this.handleStopUserAction();
        }
    }

    handleAbbat(slot) {
        this.socket.emit('abbat-steal', slot)
    }

    handleSpy(slot) {
        this.setState(Object.assign(this.state, {
            userAction: 'spy',
            playerChosen: slot
        }));
    }

    handleNavigatorResource(res) {
        this.socket.emit('navigator-resources', res)
    }

    handleSeerAction() {
        this.socket.emit('seer-action');
    }

    handleSpyChooseDistrict(districtType) {
        this.socket.emit('spy-choose-player', this.state.playerChosen, districtType);
        this.handleStopUserAction();
    }

    handleSpyCardsEnd() {
        this.socket.emit('spy-cards-end');
    }

    handleScholar() {
        this.socket.emit('scholar-action')
    }

    handleTheater(slot) {
        this.socket.emit('theater-action', slot)
    }

    canUseDistrictActions(data = this.state) {
        return data.phase === 2 && data.currentPlayer === data.userSlot && !!data.player && data.currentCharacter !== "1_2"
            && !(data.witched === data.currentCharacter && data.witchedstate === 2)
            && !(data.blackmailed || []).includes(data.currentCharacter)
            && !["magistrate-open", "seer-return", "blackmailed-response", "blackmailed-open", "emperor-nores-action"].includes(data.player.action);
    }

    canUseFramework(sourceIndex) {
        const data = this.state, city = data.playerDistricts[data.userSlot] || [];
        const source = city[sourceIndex];
        return this.canUseDistrictActions() && data.winnerPlayer == null && Number.isInteger(sourceIndex)
            && !!source && source.type === "framework"
            && (data.player.hand || []).some((_, index) => !this.getHandBuildStatus(index, {frameworkIndex: sourceIndex}).reason);
    }
    canUseFleaMarket(sourceIndex, data = this.state) {
        const source = data.playerDistricts && data.playerDistricts[data.userSlot] && data.playerDistricts[data.userSlot][sourceIndex];
        return this.canUseDistrictActions(data) && data.winnerPlayer == null && Number.isInteger(sourceIndex)
            && !!source && source.type === "flea_market" && !!(data.player.hand && data.player.hand.length)
            && !(data.turnId != null && source.actionsUsed && source.actionsUsed.flea_market === data.turnId);
    }

    isFleaMarketContextCurrent(data = this.state) {
        const context = data.fleaMarketContext;
        return !!context && this.canUseFleaMarket(data.districtSource, data)
            && context.turnId === data.turnId && context.userSlot === data.userSlot && context.sourceIndex === data.districtSource
            && context.source === JSON.stringify(data.playerDistricts[data.userSlot][data.districtSource])
            && context.hand === JSON.stringify(data.player.hand);
    }

    handleDistrictAction(type, sourceIndex) {
        if (!this.canUseDistrictActions()) return;
        if (type === "framework" && !this.canUseFramework(sourceIndex)) return;
        if (type === "flea_market") {
            if (!this.canUseFleaMarket(sourceIndex)) return;
            this.setUserAction(type, {districtSource: sourceIndex, fleaMarketContext: {
                turnId: this.state.turnId, userSlot: this.state.userSlot, sourceIndex,
                source: JSON.stringify(this.state.playerDistricts[this.state.userSlot][sourceIndex]),
                hand: JSON.stringify(this.state.player.hand)
            }});
            return;
        }
        if (["framework", "museum", "laboratory", "arsenal", "conspirators_house"].includes(type)) {
            this.setUserAction(type, {districtSource: sourceIndex});
        } else {
            const events = {forgery: "forgery-action", architects_workshop: "architects-workshop-action", catacombs: "catacombs-action",
                divination_tower: "divination-tower-action", judicial_chamber: "judicial-chamber-action"};
            if (events[type]) this.socket.emit(events[type], sourceIndex);
        }
    }

    handleConspiratorsTarget(characterId) {
        if (this.state.userAction !== "conspirators_house") return;
        this.socket.emit("conspirators-house-action", this.state.districtSource, characterId);
        this.handleStopUserAction();
    }

    handleForgery(sourceIndex) {
        this.socket.emit('forgery-action', sourceIndex)
    }

    getPuppeteerTargets(data = this.state) {
        if (data.phase !== 2 || data.currentPlayer !== data.userSlot || data.userAction || data.currentCharacter !== "1_4"
            || data.player?.action !== "puppeteer-action" || data.puppeteerMarks?.length) return [];
        const slots = Object.keys(data.playerCharacter).map(Number).filter(slot =>
            slot !== data.userSlot && data.playerCharacter[slot].length === 1);
        return slots.length >= 2 ? slots : [];
    }

    isPuppeteerTarget(slot, data = this.state) {
        return this.getPuppeteerTargets(data).includes(slot);
    }

    handlePuppeteerTarget(slot) {
        const data = this.state, first = data.puppeteerTarget;
        if (!this.isPuppeteerTarget(slot)) return;
        if (!first) {
            this.setState({puppeteerTarget: {slot, user: data.playerSlots[slot]}});
            return;
        }
        if (first.slot !== slot && this.isPuppeteerTarget(first.slot) && data.playerSlots[first.slot] === first.user)
            this.socket.emit("puppeteer-swap", data.turnId, [first.slot, slot]);
        this.setState({puppeteerTarget: null});
    }

    canPredictPuppeteerRole(slot, data = this.state) {
        return data.phase === 2 && data.currentPlayer === data.userSlot && data.currentCharacter === "1_4"
            && data.player?.action === "puppeteer-predict" && data.playerCharacter[slot]?.length === 1
            && data.puppeteerMarks?.some(mark => mark.slot === slot && !mark.predicted);
    }

    handlePuppeteerPrediction(slot) {
        if (this.state.userAction || !this.canPredictPuppeteerRole(slot)) return;
        this.setUserAction("puppeteer-guess", {puppeteerTarget: {slot, user: this.state.playerSlots[slot]}});
    }

    handlePuppeteerGuess(role) {
        const data = this.state, target = data.puppeteerTarget;
        if (data.userAction !== "puppeteer-guess" || !target || !this.canPredictPuppeteerRole(target.slot)
            || data.playerSlots[target.slot] !== target.user || role === "1_4" || !data.characterInGame.includes(role)) return;
        this.socket.emit("puppeteer-guess", data.turnId, target.slot, role);
        this.handleStopUserAction();
    }

    handleActionRank1(char) {
        if (this.state.player.action == 'assassin-action') this.socket.emit("kill-character", char);
        if (this.state.player.action == 'witch-action') this.socket.emit("bewitch-character", char);
        if (this.state.player.action == 'magistrate-action') {
            this.toggleCardChoose(char);
            if (this.state.cardChosen.length == 3) {
                this.socket.emit("magistrate-character", this.state.cardChosen[0], this.state.cardChosen[1], this.state.cardChosen[2]);
                this.handleStopUserAction();
            }
        }
    }

    handleActionRank2(char) {
        if (this.state.player.action == 'thief-action') this.socket.emit("rob-character", char);
        const data = this.state;
        if (data.player.action === "bandit-action" && data.currentCharacter === "2_4" && !data.banditMarks.share
            && data.phase === 2 && data.currentPlayer === data.userSlot && data.banditMarks.tribute !== char
            && CitadelsSetup.canBanditMark(data, char)) {
            this.socket.emit("bandit-mark", data.turnId, "select", char);
        }
        if (data.player.action === "blackmailer-action") {
            this.toggleCardChoose(char);
            if (data.cardChosen.length === 2) {
                this.socket.emit("threat-character", ...data.cardChosen);
                this.handleStopUserAction();
            }
        }
    }

    handleApplyAction(slot, cards) {
        if (this.state.userAction === "den_of_thieves")
            this.socket.emit('build-den-of-thieves', cards, this.state.buildTarget);
        else
            this.socket.emit('exchange-hand', slot, cards);
        this.handleStopUserAction();
    }

    handleClickBuildForGold() {
        const index = this.state.buildTarget;
        const card = this.state.player.hand[index];
        if (!card || !this.canBuildDistrictType(card.type)) return;
        if (this.state.currentCharacter === "5_3" && Object.keys(this.state.playerCharacter || {}).some(slot => this.isCardinalActionAvailable(index, slot))) {
            this.setUserAction("cardinal-action-player", {buildTarget: index});
            return;
        }
        this.socket.emit("build", index);
        this.handleStopUserAction();
    }

    setUserAction(action, params) {
        this.setState(Object.assign(this.state, {
            userAction: action,
            cardChosen: [],
            puppeteerTarget: null,
            playerChosen: null,
            buildTarget: null,
            districtSource: null,
            fleaMarketContext: null,
            mirrorTarget: null,
            mirrorReplacement: null,
        }, params));
    }

    handleStopUserAction() {
        this.setState(Object.assign(this.state, {
            userAction: null,
            cardChosen: [],
            puppeteerTarget: null,
            playerChosen: null,
            buildTarget: null,
            districtSource: null,
            fleaMarketContext: null,
            mirrorTarget: null,
            mirrorReplacement: null
        }));
    }

    handleClickBuilding(slot, card) {
        if (!this.state.player) return;
        if (this.state.userAction === "restore") {
            if (slot === this.state.userSlot && card === this.state.districtSource) this.handleStopUserAction();
            return;
        }
        const diplomat = !this.state.userAction && this.state.player.action === "diplomat-action";
        if (diplomat && this.state.cardChosen.length === 2) {
            const [chosenSlot, chosenCard] = this.state.cardChosen;
            if (!this.hasDiplomatDistrict(chosenSlot, chosenCard) || (chosenSlot === slot && chosenCard === card))
                return this.setState({cardChosen: []});
        }
        const restoration = this.getRestorerTarget(slot, card);
        if (restoration) {
            if (restoration.available) this.setUserAction("restore", {districtSource: card, restoreRevision: this.state.stateRevision});
            return;
        }
        const target = this.getRankEightTarget(slot, card);
        if (target && !target.available) return;
        if (this.state.userAction === "mirror_hall") {
            const target = this.state.playerDistricts[slot] && this.state.playerDistricts[slot][card];
            if (this.canCopyMirrorTarget(slot, card))
                this.handleBuildMirror(slot, card);
            return;
        }
        if (diplomat) {
            if (!target) return;
            const [chosenSlot, chosenCard] = this.state.cardChosen;
            if (chosenSlot == null || (slot === this.state.userSlot) === (chosenSlot === this.state.userSlot))
                return this.setState({cardChosen: [slot, card]});
            if (chosenSlot === this.state.userSlot)
                this.socket.emit('exchange-districts', chosenCard, slot, card);
            else
                this.socket.emit('exchange-districts', card, chosenSlot, chosenCard);
            this.handleStopUserAction();
            return;
        }
        if (this.state.userAction === 'arsenal') {
            this.socket.emit("arsenal-destroy", slot, card, this.state.districtSource);
            this.handleStopUserAction();
            return;
        }
        if (this.state.userAction === "necropolis") {
            this.socket.emit("build-necropolis", card, this.state.buildTarget);
            this.handleStopUserAction();
            return;
        }
        if (target && this.state.player.action === "strategist-action")
            return this.socket.emit("strategist-return", slot, card, this.state.stateRevision);
        if (target && this.state.player.action === 'warlord-action') return this.socket.emit("destroy", slot, card);
        if (this.state.player.action === 'marshal-action') return this.socket.emit("seize-district", slot, card);
        if (this.state.player.action === 'artist-action') return this.socket.emit("beautify", slot, card);
    }

    handleEndTurn() {
        this.socket.emit('end-turn')
    }

    handleClickTogglePause() {
        if (this.state.phase === 0) {
            this.setState({
                ...this.state,
                showCreateGamePanel: true,
                setupError: null,
                setupPending: false
            });
        }
    }

    handleClickShowCards() {
        this.setState({
            ...this.state,
            showCardsPanel: true
        });
    }

    handleClickCreateGame(charactersSelected, districtsSelected, presetSelected, timerSettings, basicCounts, options) {
        this.setState({setupPending: true, setupError: null});
        this.socket.emit("start-game", charactersSelected, districtsSelected, presetSelected, timerSettings, basicCounts, options);
    }

    handleClickCloseCreateGame() {
        this.setState({
            ...this.state,
            showCreateGamePanel: false,
            showCardsPanel: false
        });
    }

    handleClickStop() {
        popup.confirm({content: "Завершить партию без победителя?"}, (evt) => evt.proceed && this.socket.emit("abort-game"));
    }

    handleToggleTeamLockClick() {
        this.socket.emit("toggle-lock");
    }

    handleToggleTimersPause() {
        this.socket.emit("toggle-timers-pause");
    }

    handleClickChangeName() {
        const name = prompt("New name");
        this.socket.emit("change-name", name);
        localStorage.userName = name;
    }

    zoomCard(node) {
        if (this.zoomed) {
            this.zoomed.classList.remove("zoomed");
            this.zoomed = null;
        } else if (node) {
            if (node.closest(".player-slot")) this.slotRemoval?.clear();
            const startedAt = Number(node.dataset.mirrorStart);
            const zoom = node.querySelector(".card-item-zoomed");
            if (startedAt && zoom)
                zoom.style.setProperty("--mirror-delay", -Math.min(2600, Date.now() - startedAt) + "ms");
            node.classList.add("zoomed");
            this.zoomed = node;
        }
    }

    handleCardZoomClick(e) {
        e.stopPropagation();
        e.preventDefault();
        this.startCardPreview(e, e.target.closest(".card-item"), true);
    }

    handleCardClick(e, clickFunc) {
        if (this.suppressCardClick && e.detail !== 0) {
            this.suppressCardClick = false;
            e.preventDefault();
            return;
        }
        if (this.zoomed)
            this.zoomCard();
        else if (clickFunc)
            clickFunc();
    }

    handleCardPress(e) {
        this.startCardPreview(e, e.currentTarget, false);
    }

    startCardPreview(e, node, immediate) {
        if (e.isPrimary === false || e.button !== 0) return;
        this.handleBodyRelease();
        this.suppressCardClick = false;
        if (!node || node.classList.contains("no-zoom")) return;
        const ownHandFan = node.matches(".control-section:has(.choose-card) .hand-section .card-item");
        if (!immediate && window.innerWidth < 750 && !ownHandFan) return;
        e.stopPropagation();
        const press = {node, pointerId: e.pointerId, previewShown: false}, startX = e.clientX, startY = e.clientY;
        this.cardPress = press;
        const release = event => {
            if (event.pointerId === undefined || event.pointerId === press.pointerId) this.handleBodyRelease();
        };
        const visibility = () => {if (document.hidden) this.handleBodyRelease();};
        const cancelPending = () => {if (!press.previewShown) this.handleBodyRelease();};
        const move = event => {
            if (Math.hypot(event.clientX - startX, event.clientY - startY) > 8) cancelPending();
        };
        const listeners = [[window, "pointerup", release], [window, "pointercancel", release],
            [window, "blur", release], [window, "pointermove", move], [window, "scroll", cancelPending],
            [document, "visibilitychange", visibility], [node, "lostpointercapture", release]];
        press.cleanup = () => listeners.forEach(([target, name, handler]) => target.removeEventListener(name, handler, true));
        listeners.forEach(([target, name, handler]) => target.addEventListener(name, handler, true));
        node.setPointerCapture(press.pointerId);
        const show = () => {
            if (this.cardPress !== press || !node.isConnected) return;
            press.previewShown = true;
            this.suppressCardClick = true;
            this.zoomCard(node);
        };
        if (immediate) show();
        else this.holdTimeout = setTimeout(show, 400);
    }

    handleBodyRelease() {
        clearTimeout(this.holdTimeout);
        const press = this.cardPress;
        if (!press) return;
        this.cardPress = null;
        press.cleanup();
        if (this.zoomed) this.zoomCard();
        if (press.node.hasPointerCapture(press.pointerId)) press.node.releasePointerCapture(press.pointerId);
    }

    handleRemovePlayer(id, evt) {
        evt.stopPropagation();
        popup.confirm({content: `Removing ${window.commonRoom.getPlayerName(id)}?`}, (evt) => evt.proceed && this.socket.emit("remove-player", id));
    }

    handleGiveHost(id, evt) {
        evt.stopPropagation();
        popup.confirm({content: `Give host ${window.commonRoom.getPlayerName(id)}?`}, (evt) => evt.proceed && this.socket.emit("give-host", id));
    }

    getDisplayedDistricts(slot) {
        const data = this.state, city = data.playerDistricts[slot] || [];
        if (!CitadelsSetup.getGameEndReason(data)) return city;
        const details = CitadelsSetup.getPlayerScoreDetails(data, slot);
        const bonus = details && details.bonuses.find(item => item.id === "secret_vault");
        const vaultCount = bonus && Number.isSafeInteger(bonus.points / 3) ? Math.max(0, bonus.points / 3) : 0;
        const existing = city.filter(card => card.type === "secret_vault").length;
        // Final score cards are presentation only: they never alter the built city or hand.
        return city.concat(Array.from({length: Math.max(0, vaultCount - existing)}, () => ({
            type: "secret_vault", cost: 0, kind: 9, scoreOnly: true
        })));
    }

    hasDistricts(building) {
        const data = this.state;
        return data.player && data.playerDistricts[data.userSlot] && data.playerDistricts[data.userSlot].some(card => card.type === building) && data.phase === 2
    }

    getUniqueDistricts() {
        return CitadelsSetup.uniqueIds;
    }

    render() {
        const
            data = this.state,
            isHost = data.hostId === data.userId,
            magistrateOpenAction = data.player && data.player.action === 'magistrate-open' && data.phase === 2,
            blackmailedResponseAction = data.player && data.player.action === 'blackmailed-response' && data.phase === 2,
            blackmailedOpenAction = data.player && data.player.action === 'blackmailed-open' && data.phase === 2,
            magicianAction = data.player && data.player.action === 'magician-action' && data.phase === 2,
            emperor = data.player && ['emperor-action', 'emperor-nores-action'].includes(data.player.action) && data.phase === 2,
            emperorAction = data.player && data.userAction === 'emperor' && data.phase === 2,
            mixedIncome = data.player && data.userAction === 'mixed-income' && data.phase === 2,
            seerAction = data.player && data.player.action === 'seer-action' && data.phase === 2,
            seerReturnAction = data.player && data.player.action === 'seer-return' && data.phase === 2,
            spyUserAction = data.player && data.userAction === 'spy' && data.phase === 2,
            cardinalActionCards = data.player && data.userAction === 'cardinal-action-cards' && data.phase === 2,
            navigatorAction = data.player && data.player.action === 'navigator-action' && data.phase === 2,
            theaterAction = data.player && data.player.action === 'theater-action' && data.phase === 1.5,
            necropolisAction = data.player && data.userAction === 'necropolis' && data.phase === 2,
            denOfThievesAction = data.player && data.userAction === 'den_of_thieves' && data.phase === 2;

        if (this.state.disconnected)
            return (<div
                className="kicked">Disconnected{this.state.disconnectReason ? ` (${this.state.disconnectReason})` : ""}</div>);
        else if (this.state.inited) {
            const
                gameEndReason = CitadelsSetup.getGameEndReason(data),
                activeSlots = Object.keys(data.playerCharacter),
                slots = data.phase === 0
                    ? data.playerSlots.map((_, slot) => slot).filter(slot => !data.teamsLocked ||
                        data.playerSlots[slot] !== null || Array.isArray(data.playerCharacter[slot]))
                    : activeSlots.map(Number);
            const predicting = data.userAction === "puppeteer-guess";
            const districtCardsMinimized = data.player && data.currentPlayer === data.userSlot && ((data.phase === 1)
                || data.phase == 3 || data.phase === 2 && (['assassin-action', 'thief-action', 'witch-action', 'blackmailer-action', 'bandit-action', 'magistrate-action'].includes(data.player.action) || predicting)
                && !necropolisAction && !denOfThievesAction);
            let
                userActionText = {
                    "puppeteer-guess": "Предскажите персонажа на слоте",
                    restore: "Выберите карту из руки, которая заменит постройку",
                    magician: "Выберите карты для сброса",
                    arsenal: "Выберите постройку для сноса",
                    framework: "Выберите карту для постройки",
                    museum: "Выберите карту для музея",
                    laboratory: "Выберите карту для сброса Лабораторией",
                    flea_market: "Выберите одну карту из руки для обмена Барахолкой",
                    mirror_hall: "Выберите квартал для копирования",
                    conspirators_house: "Тайно выберите персонажа для сброса в следующем раунде",
                    necropolis: "Вы можете выбрать квартал для разрушения",
                    den_of_thieves: "Вы можете выбрать карты для оплаты",
                    emperor: "Выберите ресурс, за который вы отдадите корону",
                    "mixed-income": "Выберите число карт. Остаток получите золотом.",
                    spy: "Выберите вид квартала",
                    "cardinal-action-player": "Выберите покупателя",
                    "cardinal-action-cards": "Выберите карты для продажи"
                }[data.userAction];
            if (data.userAction === "cardinal-action-cards")
                userActionText = `${userActionText} (${this.getBuildCost(this.state.buildTarget) - this.state.playerGold[this.state.userSlot]})`;
            const incomeValue = data.incomeAction && !magistrateOpenAction
                ? CitadelsSetup.getCharacterIncome(data.playerDistricts[data.userSlot] || [], data.currentCharacter) : 0;
            const moneylender = data.currentCharacter === "6_4";
            const canTakeResource = !data.tookResource && !magistrateOpenAction && !seerReturnAction;
            const city = data.playerDistricts?.[data.userSlot] || [];
            const resourceCards = CitadelsSetup.getResourceCardCount(city, data.gameSetup?.rules);
            return (
                <CitadelsEmoteUI.Provider key={data.userId} viewer={data.userId} roomId={this.roomId} socket={this.socket} onShowEmote={this.onShowEmote}>
                <div
                    className={cs(`game`, {
                        "double-roles": (data.phase > 0 || data.finishingRound) && Object.keys(data.playerCharacter).length <= 3,
                        "game-end": !!gameEndReason,
                        "isPlayer": data.playerSlots.includes(data.userId) && data.phase !== 0 && data.winnerPlayer == null
                    })}
                    onMouseUp={(evt) => this.handleBodyRelease(evt)}>
                    <CommonRoom state={this.state} app={this}/>
                    {data.phase !== 0 || gameEndReason ?
                        <div className={cs("character-section", `characters-count-${data.characterInGame.length}`)}>
                            <div className="cards-list">
                                {data.characterInGame.map((card, id) => {
                                    const
                                        banditMark = data.banditMarks?.tribute === card ? "tribute" : data.banditMarks?.share === card ? "share" : null,
                                        turnHistory = data.historyEnabled ? data.roleHistory?.[card] : undefined,
                                        discard = data.characterFace.includes(card),
                                        skippedRound = data.skippedRoles?.[card],
                                        magistrated = data.magistrated.includes(card),
                                        blackmailed = data.blackmailed.includes(card),
                                        robbed = card === data.robbed,
                                        assassined = card === data.assassined,
                                        witched = card === data.witched,
                                        trueBlackmailed = this.isTrueBlackmail(card),
                                        trueMagistrated = data.trueMagistrated === card || (data.player && data.player.trueMagistrated === card && data.magistrated.includes(card));
                                    return <div key={card} data-role-token={card}
                                        title={trueBlackmailed ? "Настоящий шантаж" : undefined} className={cs("token-slot", {discard})}>
                                        <div className={cs("status", {
                                            "two-icons": (magistrated || trueMagistrated) && (robbed || blackmailed || trueBlackmailed),
                                            "with-bandit": (magistrated || trueMagistrated) && !!banditMark,
                                            magistrated, blackmailed, robbed, assassined, witched
                                        })}>
                                            {assassined ?
                                                <ReactInlineSVG.default src="/citadels/icons/assassinated.svg"
                                                                        className="assassined-icon"/>
                                                : null}
                                            {robbed ?
                                                <ReactInlineSVG.default src="/citadels/icons/robbed.svg"
                                                                        className="robbed-icon"/>
                                                : null}
                                            {witched ?
                                                <ReactInlineSVG.default src="/citadels/icons/witched.svg"
                                                                        className="witched-icon"/>
                                                : null}
                                            {!trueBlackmailed && blackmailed ?
                                                <ReactInlineSVG.default src="/citadels/icons/blackmailed.svg"
                                                                        className="blackmailed-icon"/>
                                                : null}
                                            {trueBlackmailed ?
                                                <ReactInlineSVG.default src="/citadels/icons/blackmailed-true.svg"
                                                                        className="true-blackmailed-icon"/>
                                                : null}
                                            {!trueMagistrated && magistrated ?
                                                <ReactInlineSVG.default src="/citadels/icons/scroll-close.svg"
                                                                        className="magistrated-icon"/>
                                                : null}
                                            {trueMagistrated ?
                                                <ReactInlineSVG.default src="/citadels/icons/scroll-open.svg"
                                                                        className='true-magistrated-icon'/>
                                                : null}
                                        </div>
                                        <Card key={id} card={card} type="character" game={this}
                                              isToken={true} turnHistory={turnHistory}/>
                                        {data.historyEnabled && <CitadelsRoleHistory.TurnMarks role={card} round={data.roundNumber}
                                            historyRound={turnHistory?.round} skippedRound={discard ? null : skippedRound}/>}
                                        {card === "9_3" && <div className="payout-layer token-payout-layer">
                                            {data.receiptEffects?.filter(receipt => receipt.slot === null && receipt.character === card)
                                                .map(receipt => <PayoutAmount key={receipt.id} income={receipt} source="token"/>)}
                                        </div>}
                                        {banditMark && <span role="img"
                                            className={cs("citadels-bandit-mark", "bandit-" + banditMark, {
                                                active: banditMark === "share" && data.banditShareSlot != null
                                            })}
                                            aria-label={banditMark === "tribute" ? "Разбойница: 1 золотой и 1 карта"
                                                : data.banditShareSlot == null ? "Разбойница: половина поступлений после раскрытия"
                                                : "Разбойница: половина поступлений до конца раунда"}/>}
                                    </div>;
                                })}
                            </div>
                            <DistrictPileCounters data={data}/>
                        </div>
                        : null}
                    <div className="players-section">
                        {slots.map((slot) => (<PlayerSlot key={slot} data={data} slot={slot} game={this}/>))}
                    </div>
                    <div className="control-section" style={data.phase === 3 && data.player ? {
                        "--hand-count": data.player.hand?.length || 0,
                        "--choice-count": data.player.choose?.length || 0
                    } : undefined}>
                        {data.player && data.player.hand ?
                            <div className={cs("hand-section", {noAction: !districtCardsMinimized})}>
                                <div className={cs('cards-list', {minimized: districtCardsMinimized})}>
                                    {data.player && data.player.hand && data.player.hand.map((card, id) => (
                                        <Card key={id} card={card} type="card" id={id} inHand={true}
                                              onClick={() => this.handleClickHandCard(id)}
                                              game={this}/>
                                    ))}
                                </div>
                            </div>
                            : null}
                        {data.player && data.currentPlayer === data.userSlot ?
                            <div className="action-section">
                                {data.phase == 1 ?
                                    <div className={
                                        "choose-character character-draft"
                                        + (data.player.action === "discard" ? " discard" : "")
                                    }>
                                        <div
                                            className="status-text">{data.player.action === "discard" ? "Сбросьте" : "Выберите себе"} персонажа
                                        </div>
                                        <div className="cards-list">
                                            {data.player && data.player.choose && data.player.choose.map((card, id) => (
                                                <Card key={id} card={card} type="character" game={this}
                                                      onClick={() => this.handleActionCharacter(id)}/>
                                            ))}
                                        </div>
                                    </div>
                                    : null}
                                {data.phase === 2 && !data.userAction && data.player.action === "puppeteer-action" ?
                                    <CharacterChoice game={this} prompt={!this.getPuppeteerTargets().length ? "Для обмена нужны два соперника с выбранными персонажами" :
                                        data.puppeteerTarget ? "Выберите второго соперника для обмена" : "Выберите двух соперников для обмена"}
                                        roles={[]}/> : null}
                                {data.phase === 2 && !data.userAction && ["assassin-action", "witch-action", "magistrate-action"].includes(data.player.action) ?
                                    <CharacterChoice game={this}
                                        prompt={"Выберите персонажа для " + (data.player.action === "witch-action" ? "колдовства" :
                                            data.player.action === "assassin-action" ? "убийства" : data.cardChosen.length ? "блефа" : "ордера")}
                                        roles={data.characterInGame.filter((id, index) => index > 0 && !data.characterFace.includes(id))}
                                        onChoose={role => this.handleActionRank1(role)}/> : null}
                                {data.phase === 2 && !data.userAction && ["thief-action", "blackmailer-action", "bandit-action"].includes(data.player.action) ?
                                    <CharacterChoice game={this}
                                        selected={data.player.banditDraft}
                                        prompt={data.player.action === "bandit-action"
                                            ? (data.player.banditDraft || data.banditMarks.tribute ? "Второй жетон: половина поступлений (по желанию)" : "Первый жетон: 1 золотой и 1 карта (по желанию)")
                                            : "Выберите персонажа для " + (data.player.action === "thief-action" ? "воровства" : data.cardChosen.length ? "блефа" : "шантажа")}
                                        roles={data.characterInGame.filter(id => CitadelsSetup.canBanditMark(data, id)
                                            && (data.player.action === "bandit-action" ? id !== data.banditMarks.tribute : id !== data.witched))}
                                        onChoose={role => this.handleActionRank2(role)}/> : null}
                                {data.phase == 2 && data.player.action === "seer-return" ?
                                    <div className="status-text" className="choose-character">
                                        <p className="status-text" className="status-text">Выберите карту, чтобы отдать
                                            её {window.commonRoom.getPlayerName(data.playerSlots[data.seerReturnSlot])}</p>
                                    </div>
                                    : null}
                                {data.phase == 1.5 ?
                                    <div className="action-button action-toolbar prompt-toolbar">
                                        <div className="action-prompt"><p className="status-text">Выберите игрока для обмена персонажем</p></div>
                                        {theaterAction ?
                                            <button onClick={() => this.handleTheater(data.userSlot)}>Отказаться от
                                                театра</button> : null}
                                    </div>
                                    : null}
                                {data.phase == 2 && !data.userAction ?
                                    <div className="action-button action-toolbar">
                                        {data.player.action === "bandit-action" && data.player.banditDraft ?
                                            <button onClick={() => this.socket.emit("bandit-mark", data.turnId, "apply", data.player.banditDraft)}>Применить</button> : null}
                                        {canTakeResource ?
                                            <button onClick={() => this.handleTakeResource('coins')}>Получить золото ({CitadelsSetup.getResourceGold(city, data.gameSetup?.rules)})</button> : null}
                                        {canTakeResource ?
                                            <span className="button-or">
                                                или
                                            </span> : null}
                                        {canTakeResource ?
                                            <button onClick={() => this.handleTakeResource('card')}>
                                                {resourceCards === 1 ? "Взять карту" : CitadelsSetup.countDistricts(city, "library")
                                                    ? "Взять все карты (" + resourceCards + ")" : "Выбрать карту из " + resourceCards}
                                            </button> : null}
                                        {magicianAction ?
                                            <button onClick={() => this.setUserAction("magician")}>Сбросить
                                                карты</button> : null}
                                        {blackmailedResponseAction ?
                                            <button onClick={() => this.handleBlackmailedResponse('yes')}>Откупиться от
                                                шантажа</button> : null}
                                        {blackmailedResponseAction ?
                                            <span className="button-or">
                                                или
                                            </span> : null}
                                        {blackmailedResponseAction ?
                                            <button onClick={() => this.handleBlackmailedResponse('no')}>Отказаться от
                                                откупа</button> : null}
                                        {blackmailedOpenAction || (magistrateOpenAction && this.canClaimMagistrate()) ?
                                            <button
                                                onClick={() => this.handleTokenOpen('yes')}>Раскрыть
                                                свой {blackmailedOpenAction ? "шантаж" : "орден"}</button> : null}
                                        {blackmailedOpenAction || (magistrateOpenAction && this.canClaimMagistrate()) ?
                                            <span className="button-or">
                                                или
                                            </span> : null}
                                        {blackmailedOpenAction || magistrateOpenAction ?
                                            <button onClick={() => this.handleTokenOpen('no')}>Оставить
                                                свой {blackmailedOpenAction ? "шантаж" : "орден"} в
                                                тайне</button> : null}
                                        {navigatorAction ?
                                            <button onClick={() => this.handleNavigatorResource('coins')}>Получить 4
                                                монеты</button> : null}
                                        {navigatorAction ?
                                            <span className="button-or">
                                                или
                                            </span> : null}
                                        {navigatorAction ?
                                            <button onClick={() => this.handleNavigatorResource('card')}>Получить
                                                4 карты</button> : null}
                                        {seerAction ?
                                            <button onClick={() => this.handleSeerAction()}>Действие провидицы
                                            </button> : null}
                                        {data.player.action === "collector-search" ? <React.Fragment>
                                            <button onClick={() => this.socket.emit("collector-search", "hand", data.turnId)}>Добрать по типам в руке</button>
                                            <button onClick={() => this.socket.emit("collector-search", "city", data.turnId)}>Добрать по типам в городе</button>
                                            <button onClick={() => this.socket.emit("collector-search", "special", data.turnId)}>Добрать 2 особых квартала</button>
                                        </React.Fragment> : null}
                                        {this.state.player.action === 'scholar-action' ?
                                            <button onClick={() => this.handleScholar()}>Раскопать
                                                карту</button> : null}
                                        {!magistrateOpenAction && !seerReturnAction ? <DistrictActions game={this} data={data}/> : null}
                                        {incomeValue && moneylender ?
                                            <button onClick={() => this.handleTakeIncome(data.turnId, true)}>Получить особые очки ({incomeValue})</button> : null}
                                        {incomeValue && (!moneylender || this.canSplitIncome(data)) ?
                                            <button onClick={() => this.handleTakeIncome(data.turnId)}>{moneylender ? "Золото или карты" : "Получить доход"} ({incomeValue})</button> : null}
                                        {data.tookResource && data.player.action !== "witch-action" && !magistrateOpenAction && !blackmailedResponseAction
                                        && !blackmailedOpenAction && !emperorAction && !emperor && !seerReturnAction ?
                                            <button onClick={() => this.handleEndTurn()}>Конец хода</button> : null}
                                    </div>
                                    : null}

                                {data.phase === 3 ?
                                    <div className="choose-card">
                                        <div className="action-button action-toolbar prompt-toolbar">
                                            <div className="action-prompt"><p className="status-text">{
                                                this.getCardChoicePrompt(data.player)
                                            }</p></div>
                                            {data.player.action === "district-peek" ? <button onClick={() => this.handleCloseDistrictPeek()}>Закрыть просмотр</button> : null}
                                            {data.player.action === "spy-cards" ? <button onClick={() => this.handleSpyCardsEnd()}>Продолжить</button> : null}
                                        </div>
                                        <div className="cards-list minimized">
                                            {data.player && data.player.choose && data.player.choose.map((card, id) => (
                                                <Card key={id} card={card} type="card" game={this} id={id}
                                                      onClick={["district-peek", "spy-cards"].includes(data.player.action) ? undefined : () => this.handleTakeCard(id, data.player, data.turnId)}/>
                                            ))}
                                        </div>
                                    </div>
                                    : null}
                                {data.userAction ?
                                    <div className={data.userAction === "conspirators_house" || predicting ? "conspirators-panel" : undefined}>
                                        <div className={cs("action-button action-toolbar prompt-toolbar", {
                                            "conspirators-actions": data.userAction === "conspirators_house" || predicting,
                                            "puppeteer-guess-actions": predicting
                                        })}>
                                            <div className="action-prompt"><p className="status-text"
                                                data-citadels-name-slot={predicting ? data.puppeteerTarget?.slot : undefined}>{userActionText}</p></div>
                                            <button onClick={() => this.handleStopUserAction()}>Отмена действия</button>

                                            {(magicianAction || denOfThievesAction)
                                                ? <button
                                                    onClick={() => this.handleApplyAction(data.userSlot, data.cardChosen)}>
                                                    {data.userAction === "magician" ? "Применить" : "Построить"}
                                                </button> : null}
                                            {data.userAction === "mirror_hall" && this.canBuildMirrorItself() ? <button onClick={() => this.handleBuildMirror()}>
                                                {data.mirrorReplacement ? "Оставить Чертог без эффекта" : "Построить без эффекта за " + this.getBuildCost(data.buildTarget)}
                                            </button> : null}
                                            {(necropolisAction || denOfThievesAction)
                                                ? <button
                                                    onClick={() => this.handleClickBuildForGold()}>
                                                    Построить за золото
                                                </button> : null}
                                            {(emperorAction) ?
                                                <button onClick={() => this.handleEmperor(null, 'coin')}>Получить
                                                    монету</button> : null}
                                            {(emperorAction) ?
                                                <span className="button-or">
                                                    или
                                                </span> : null}
                                            {(emperorAction) ?
                                                <button onClick={() => this.handleEmperor(null, 'card')}>Получить
                                                    карту</button> : null}
                                            {(mixedIncome && incomeValue) ?
                                                Array.from({length: incomeValue + 1}, (_, cards) =>
                                                    <button key={cards} onClick={() => this.handleMixedIncome(cards)}
                                                        aria-label={`Карт ${cards}, золота ${incomeValue - cards}`}>{cards}к</button>) : null}
                                            {data.userAction === "conspirators_house" || predicting ? <div className="cards-list choose-character conspirators-characters">
                                                {data.characterInGame.filter(character => !predicting || character !== "1_4").map(character =>
                                                    <Card key={character} type="character" card={character} game={this}
                                                        onClick={() => predicting ? this.handlePuppeteerGuess(character) : this.handleConspiratorsTarget(character)}/>)}
                                            </div> : null}
                                            {spyUserAction ?
                                                <button onClick={() => this.handleSpyChooseDistrict(4)}>Дворянский
                                                </button> : null}
                                            {spyUserAction ?
                                                <button onClick={() => this.handleSpyChooseDistrict(5)}>Церковный
                                                </button> : null}
                                            {spyUserAction ?
                                                <button onClick={() => this.handleSpyChooseDistrict(6)}>Торговый
                                                </button> : null}
                                            {spyUserAction ?
                                                <button onClick={() => this.handleSpyChooseDistrict(8)}>Воинский
                                                </button> : null}
                                            {spyUserAction ?
                                                <button onClick={() => this.handleSpyChooseDistrict(9)}>Особый
                                                </button> : null}
                                            {cardinalActionCards ?
                                                <button onClick={() => this.handleCardinalActionCards()}>Применить
                                                </button> : null}
                                        </div>
                                    </div>
                                    : null}
                            </div>
                            : null}
                    </div>
                    <ShortRules data={data}/>
                    <div className={cs("spectators-section", {active: data.spectators.length > 0 || !data.teamsLocked})}>
                        <Spectators game={this} data={data} handleSpectatorsClick={() => this.handleSpectatorsClick()}/>
                    </div>
                    {data.showCreateGamePanel && isHost && data.phase === 0 ?
                        <CreateGamePanel data={data} game={this}/>
                        : ""}
                    {data.showCardsPanel ?
                        <SetupViewer data={data} game={this}/>
                        : ""}
                    <div className="host-controls panel cit-room-tools">
                        <button type="button" className="cit-room-tools-trigger" aria-label="Действия комнаты"
                                aria-controls="cit-room-actions">
                            <i className="settings-hover-button material-icons" aria-hidden="true">settings</i>
                        </button>
                        <div className="side-buttons" id="cit-room-actions">
                            <CitadelsEmoteUI.SettingsButton/>
                            {isHost && data.phase > 0 && <button type="button" className="cit-names-toggle settings-button"
                                title={data.namesHidden ? "Показать ники игроков" : "Скрыть ники игроков"}
                                aria-label={data.namesHidden ? "Показать ники игроков" : "Скрыть ники игроков"}
                                onClick={() => this.socket.emit("set-names-hidden", !data.namesHidden)}>
                                <i className="material-icons" aria-hidden="true">{data.namesHidden ? "visibility" : "visibility_off"}</i>
                            </button>}
                            {this.state.userId === this.state.hostId ?
                                <i onClick={() => this.socket.emit("set-room-mode", false)}
                                   className="material-icons exit settings-button">store</i> : ""}
                            {isHost ? (data.teamsLocked
                                ? (<i onClick={() => this.handleToggleTeamLockClick()}
                                      className="material-icons start-game settings-button">lock_outline</i>)
                                : (<i onClick={() => this.handleToggleTeamLockClick()}
                                      className="material-icons start-game settings-button">lock_open</i>)) : ""}
                            {isHost ? (data.phase === 0
                                ? (<i onClick={() => this.handleClickTogglePause()}
                                      className={`material-icons start-game settings-button`}>play_arrow</i>)
                                : <i onClick={() => this.handleClickStop()}
                                     className="toggle-theme material-icons settings-button">stop</i>) : ""}
                            {isHost && data.phase !== 0 && data.winnerPlayer == null
                                ? (<i onClick={() => this.handleToggleTimersPause()}
                                      className="material-icons settings-button"
                                      title={data.timersPaused ? "Resume timers" : "Pause timers"}>
                                    {data.timersPaused ? "play_arrow" : "pause"}
                                </i>)
                                : ""}
                            {!isHost || data.phase !== 0
                                ? (<i onClick={() => this.handleClickShowCards()}
                                      title="Посмотреть настройки партии" className="material-icons settings-button">amp_stories</i>)
                                : ""}
                            <button type="button" className="cit-history-config settings-button"
                                    aria-label="История и логи ходов" aria-pressed={data.historyEnabled}
                                    title={data.historyEnabled ? "Скрыть историю и логи ходов" : "Показать историю и логи ходов"}
                                    onClick={() => this.handleToggleHistory()}>
                                <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor"
                                     strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d="M3 6v5h5M3 11a9 9 0 1 1 2.6 7.4M12 7v5l3.5 2"/>
                                    {!data.historyEnabled && <path d="M3 3l18 18"/>}
                                </svg>
                            </button>
                            <i onClick={() => this.handleToggleSounds()}
                               className="material-icons settings-button"
                               title={data.soundsMuted ? "Enable sounds" : "Disable sounds"}>
                                {data.soundsMuted ? "volume_off" : "volume_up"}
                            </i>
                            <i onClick={() => this.handleClickChangeName()}
                               className="toggle-theme material-icons settings-button">edit</i>
                        </div>
                    </div>
                </div>
                </CitadelsEmoteUI.Provider>)
        } else return (<div/>);

    }
}

ReactDOM.render(<Game/>, document.getElementById('root'));

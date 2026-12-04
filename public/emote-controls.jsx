window.CitadelsEmoteUI = (() => {
    const {useState, useRef, useEffect, useLayoutEffect, useContext} = React;
    const {labels, maxQuick, isEmote, readPreference, createCooldown} = CitadelsEmotes;
    const Context = React.createContext(null);
    const imagePath = id => "/citadels/emotes/" + id + ".webp";
    const fullImagePath = id => "/citadels/emotes/full/" + id + ".webp";
    const nameOf = id => id === "question" ? labels[id] : labels[id] + " — " + CitadelsSetup.characterNames[id];
    const popupLifetime = 2500, exitMs = 150;
    const columnSize = 4;
    const shortcutOverlays = 'dialog[open], [aria-modal="true"], .room-mode-dialog, .popup_modals.in, .updates-container, .profile-container, .chat.active';
    const storage = () => window.localStorage;

    function usePreference(key, selection) {
        const [value, setValue] = useState(() => readPreference(storage, key, selection));
        useEffect(() => {
            function sync(event) {
                if (event.key === key || event.key === null) setValue(readPreference(storage, key, selection));
            }
            window.addEventListener("storage", sync);
            return () => window.removeEventListener("storage", sync);
        }, [key, selection]);
        function save(next) {
            setValue(next);
            try { storage().setItem(key, JSON.stringify(next)); } catch (_) { /* Still applies for this session. */ }
        }
        return [value, save];
    }

    function Settings({quick, onToggle, onClose}) {
        const ref = useRef(null), closeButton = useRef(null);
        const [help, setHelp] = useState(null);
        useLayoutEffect(() => {
            const dialog = ref.current;
            dialog.showModal();
            closeButton.current.focus({preventScroll: true});
            return () => dialog.close();
        }, []);
        return ReactDOM.createPortal(
            <dialog ref={ref} className="cit-emote-settings" aria-labelledby="cit-emote-settings-title"
                    onCancel={onClose} onClick={event => {
                        if (event.target === ref.current) onClose();
                    }}>
                <div className="cit-emote-sheet">
                    <div className="cit-emote-sheet-head">
                        <h2 id="cit-emote-settings-title">Быстрые эмоты</h2>
                        <button type="button" className="cit-emote-help" aria-label="Как отправить эмот с клавиатуры"
                                aria-describedby={help === "shortcuts" ? "cit-emote-shortcuts" : undefined}
                                onMouseEnter={() => setHelp("shortcuts")} onMouseLeave={() => setHelp(null)}
                                onFocus={() => setHelp("shortcuts")} onBlur={() => setHelp(null)} onClick={() => setHelp("shortcuts")}
                                onKeyDown={event => {
                                    if (help === "shortcuts" && event.key === "Escape") { event.preventDefault(); setHelp(null); }
                                }}>ⓘ</button>
                        {help === "shortcuts" && <span id="cit-emote-shortcuts" role="tooltip" className="cit-emote-shortcut-tip">
                            Нажмите цифру, чтобы отправить эмот. В быстром меню клавиши 1–4 выбирают эмоты в левом столбце,
                            а 5–8 — в правом. В обоих столбцах порядок сверху вниз.
                        </span>}
                        <button type="button" className="cit-emote-count" aria-live="polite"
                                aria-label={'Выбрано ' + quick.length + ' из ' + maxQuick}
                                aria-describedby={help === "limit" ? "cit-emote-limit" : undefined}
                                onMouseEnter={() => setHelp("limit")} onMouseLeave={() => setHelp(null)}
                                onFocus={() => setHelp("limit")} onBlur={() => setHelp(null)} onClick={() => setHelp("limit")}
                                onKeyDown={event => {
                                    if (help === "limit" && event.key === "Escape") { event.preventDefault(); setHelp(null); }
                                }}>{quick.length} / {maxQuick}</button>
                        {help === "limit" && <span id="cit-emote-limit" role="tooltip" className="cit-emote-shortcut-tip cit-emote-limit-tip">
                            Можно выбрать не более {maxQuick} эмотов. Чтобы добавить новые при заполненном лимите,
                            сначала снимите галочки с уже выбранных.
                        </span>}
                        <button type="button" ref={closeButton} className="cit-emote-close" onClick={onClose} aria-label="Закрыть настройки эмотов">
                            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none"
                                 stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                                <path d="m4 4 8 8M12 4l-8 8"/>
                            </svg>
                        </button>
                    </div>
                    <div className="cit-emote-catalog">
                        {Object.keys(labels).map(id => {
                            const selected = quick.includes(id);
                            const full = !selected && quick.length >= maxQuick;
                            return <label key={id} className={cs("cit-emote-option", {selected, full})}
                                          title={full ? "Снимите одну галочку, чтобы добавить эмот" : nameOf(id)}>
                                <input type="checkbox" checked={selected} disabled={full}
                                       aria-label={nameOf(id)} onChange={() => onToggle(id)}/>
                                <img src={imagePath(id)} alt="" draggable="false"/>
                            </label>;
                        })}
                    </div>
                </div>
            </dialog>, document.body);
    }

    function Provider({socket, viewer, roomId, onShowEmote, children}) {
        const prefix = "citadels:emotes:v1:" + encodeURIComponent(viewer) + ":";
        const [quick, saveQuick] = usePreference(prefix + "quick", true);
        const [muted, saveMuted] = usePreference(prefix + "muted", false);
        const [settings, setSettings] = useState(false);
        const [cooling, setCooling] = useState(false);
        const cooldownKey = prefix + "sent:" + encodeURIComponent(roomId);
        const limiter = React.useMemo(() => createCooldown(storage, cooldownKey), [cooldownKey]);
        const timer = useRef(null);
        function refreshCooldown() {
            clearTimeout(timer.current);
            const wait = limiter.remaining(Date.now());
            setCooling(wait > 0);
            if (wait) timer.current = setTimeout(refreshCooldown, wait);
        }
        useLayoutEffect(() => {
            function sync(event) {
                if (event.key === cooldownKey || event.key === null) refreshCooldown();
            }
            refreshCooldown();
            window.addEventListener("storage", sync);
            return () => {
                window.removeEventListener("storage", sync);
                clearTimeout(timer.current);
            };
        }, [limiter]);
        function send(id) {
            if (!quick.includes(id)) return false;
            const accepted = limiter.take(Date.now());
            refreshCooldown();
            if (accepted) socket.emit("send-emote", id);
            return accepted;
        }
        function toggleQuick(id) {
            if (quick.includes(id)) saveQuick(quick.filter(item => item !== id));
            else if (quick.length < maxQuick) saveQuick([...quick, id]);
        }
        function toggleMute(user) {
            saveMuted(muted.includes(user) ? muted.filter(id => id !== user) : [...muted, user]);
        }
        return <Context.Provider value={{socket, quick, muted, cooling, send, onShowEmote, toggleMute, openSettings: () => setSettings(true)}}>
            {children}
            {settings && <Settings quick={quick} onToggle={toggleQuick} onClose={() => setSettings(false)}/>}
        </Context.Provider>;
    }

    function Icon({muted}) {
        return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
                    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20.5 11c0 4.5-3.7 7.7-8.7 7.7-1.2 0-2.4-.2-3.5-.6L3.7 21l.9-5C3.5 14.6 3 13 3 11c0-4.6 3.8-7.7 8.8-7.7s8.7 3.1 8.7 7.7Z"/>
            {muted && <path d="m3 3 18 18" strokeWidth="2.4"/>}
        </svg>;
    }

    function SettingsButton() {
        const {openSettings} = useContext(Context);
        return <button type="button" className="cit-emote-config settings-button" title="Настроить быстрые эмоты"
                       aria-label="Настроить быстрые эмоты" onClick={openSettings}>
            <i className="material-icons" aria-hidden="true">sentiment_very_satisfied</i>
        </button>;
    }

    function Bubble({socket, user, slot}) {
        const {onShowEmote} = useContext(Context);
        const [display, setDisplay] = useState(null);
        useLayoutEffect(() => {
            let visible = false, generation = 0, replace, hide, finish;
            function clear() {
                clearTimeout(replace);
                clearTimeout(hide);
                clearTimeout(finish);
            }
            function show(id) {
                visible = true;
                setDisplay({id, closing: false});
                onShowEmote();
                hide = setTimeout(() => {
                    setDisplay({id, closing: true});
                    finish = setTimeout(() => { visible = false; setDisplay(null); }, exitMs);
                }, popupLifetime - exitMs);
            }
            function receive(event) {
                if (event.slot !== slot || event.user !== user || !isEmote(event.id)) return;
                const current = ++generation;
                const image = new Image();
                image.onload = () => {
                    if (generation !== current) return;
                    clear();
                    if (!visible) return show(event.id);
                    setDisplay(previous => previous && {...previous, closing: true});
                    replace = setTimeout(() => show(event.id), exitMs);
                };
                image.src = fullImagePath(event.id);
            }
            socket.on("emote", receive);
            return () => { generation++; socket.removeListener("emote", receive); clear(); };
        }, [socket, user, slot, onShowEmote]);
        if (!display) return null;
        return <div className={cs("cit-emote-bubble", {leaving: display.closing})} role="status">
            <img src={fullImagePath(display.id)} alt={nameOf(display.id)} draggable="false"/>
        </div>;
    }

    function Picker({anchor, quick, send, onClose, closing}) {
        const panel = useRef(null);
        useLayoutEffect(() => {
            const menu = panel.current, trigger = anchor.current;
            const profile = trigger.closest(".player-slot").querySelector(".profile");
            function position() {
                const cards = profile.querySelectorAll(".character-container");
                const rect = (cards[cards.length - 1] || profile).getBoundingClientRect();
                const width = document.documentElement.clientWidth, height = window.innerHeight;
                const buttonW = menu.firstElementChild.offsetWidth, buttonH = menu.firstElementChild.offsetHeight;
                const margin = 10, step = buttonH + 6;
                if (rect.bottom < 0 || rect.top > height) { onClose(false); return; }
                const rows = Math.min(quick.length, columnSize);
                const centerY = rect.top + rect.height / 2;
                const firstY = Math.max(margin, Math.min(height - margin - (rows - 1) * step - buttonH, centerY - ((rows - 1) * step + buttonH) / 2));
                const lastX = width - margin - buttonW;
                const hasRight = quick.length > columnSize;
                Array.from(menu.children).forEach((button, i) => {
                    const row = i % columnSize, right = i >= columnSize;
                    const arc = rows > 2 && (row === 0 || row === rows - 1) ? -9 : 0;
                    const leftX = Math.max(margin, Math.min(rect.left - buttonW - arc, hasRight ? lastX - buttonW - 14 : lastX));
                    const rightX = Math.min(lastX, Math.max(rect.right + arc, leftX + buttonW + 14));
                    button.style.left = (right ? rightX : leftX) + "px";
                    button.style.top = (firstY + row * step) + "px";
                });
            }
            function outside(event) {
                if (!menu.contains(event.target) && !trigger.contains(event.target)) onClose(false);
            }
            function keys(event) {
                if (event.key === "Escape") {
                    event.preventDefault(); event.stopPropagation(); onClose(true);
                } else if (["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(event.key)) {
                    event.preventDefault();
                    const buttons = Array.from(menu.children), index = buttons.indexOf(document.activeElement);
                    const start = index < columnSize ? 0 : columnSize;
                    const count = Math.min(columnSize, buttons.length - start);
                    const row = index - start;
                    const next = {
                        Home: 0, End: buttons.length - 1,
                        ArrowUp: start + (row + count - 1) % count,
                        ArrowDown: start + (row + 1) % count,
                        ArrowLeft: row,
                        ArrowRight: buttons.length > columnSize ? Math.min(columnSize + row, buttons.length - 1) : index
                    }[event.key];
                    buttons[next].focus({preventScroll:true});
                }
            }
            position();
            menu.firstElementChild?.focus({preventScroll:true});
            window.addEventListener("resize", position);
            window.addEventListener("scroll", position, true);
            document.addEventListener("pointerdown", outside, true);
            document.addEventListener("focusin", outside);
            menu.addEventListener("keydown", keys);
            return () => {
                window.removeEventListener("resize", position);
                window.removeEventListener("scroll", position, true);
                document.removeEventListener("pointerdown", outside, true);
                document.removeEventListener("focusin", outside);
                menu.removeEventListener("keydown", keys);
            };
        }, [quick]);
        return ReactDOM.createPortal(<div ref={panel} className={cs("cit-emote-picker", {leaving: closing})}
                                          inert={closing ? "" : undefined} role="group" aria-label="Быстрые эмоты">
            {quick.map((id, i) => <button type="button" key={id} className={cs("cit-emote-pick", {right: i >= columnSize})}
                                         style={{"--cit-choice-delay": i % columnSize * 30 + "ms"}} title={nameOf(id)} aria-label={nameOf(id)}
                                         aria-keyshortcuts={String(i + 1)}
                                         onClick={() => { onClose(true); send(id); }}>
                <img src={imagePath(id)} alt="" draggable="false"/>
            </button>)}
        </div>, document.body);
    }

    function Seat({user, slot, own}) {
        const {socket, quick, muted, cooling, send, toggleMute, openSettings} = useContext(Context);
        const [picker, setPicker] = useState(null);
        const anchor = useRef(null), closeTimer = useRef(null), isMuted = muted.includes(user);
        useEffect(() => () => clearTimeout(closeTimer.current), []);
        const label = own ? (quick.length ? "Быстрые эмоты" : "Настроить быстрые эмоты") :
            (isMuted ? "Включить эмоты этого игрока" : "Отключить эмоты этого игрока");
        function close(restoreFocus) {
            if (closeTimer.current != null) return;
            setPicker("closing");
            closeTimer.current = setTimeout(() => {
                closeTimer.current = null;
                setPicker(null);
            }, 120);
            if (restoreFocus) anchor.current?.focus({preventScroll:true});
        }
        useLayoutEffect(() => {
            if (!own || !quick.length) return;
            function shortcut(event) {
                if (!/^[1-8]$/.test(event.key) || event.defaultPrevented || event.repeat || event.isComposing ||
                    event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
                if (event.target.isContentEditable || event.target.closest?.("input, textarea, select, [role=textbox]") ||
                    document.querySelector(shortcutOverlays)) return;
                const id = quick[Number(event.key) - 1];
                if (id && send(id)) {
                    event.preventDefault();
                    if (picker === "open") close(true);
                }
            }
            window.addEventListener("keydown", shortcut);
            return () => window.removeEventListener("keydown", shortcut);
        }, [own, quick, send, picker]);
        return <div className="cit-emote-rail">
            <button type="button" ref={anchor} className={cs("cit-emote-trigger", {own, muted:isMuted})}
                    title={own && cooling ? "Эмоты на перезарядке" : label}
                    aria-label={label} aria-expanded={own ? picker === "open" && !!quick.length : undefined} aria-pressed={!own ? isMuted : undefined}
                    disabled={own && cooling && !!quick.length}
                    onClick={() => {
                        if (!own) toggleMute(user);
                        else if (!quick.length) openSettings();
                        else if (picker === "open") close(false);
                        else {
                            clearTimeout(closeTimer.current);
                            closeTimer.current = null;
                            setPicker("open");
                        }
                    }}>
                <Icon muted={isMuted}/>
            </button>
            {own && picker && !!quick.length &&
                <Picker anchor={anchor} quick={quick} send={send} onClose={close} closing={picker === "closing"}/>}
            {!isMuted && <Bubble socket={socket} slot={slot} user={user}/>}
        </div>;
    }
    return {Provider, SettingsButton, Seat};
})();

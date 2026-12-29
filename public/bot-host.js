// Private tasks stay outside React, browser storage and the room's public log
(function (root, createHost) {
    if (typeof module === "object") module.exports = createHost;
    else root.CitadelsBotHost = createHost;
}(globalThis, function createHost(socket, userId, warn, createWorker = () =>
    new Worker("/citadels/bot-worker.mjs", {type: "module", name: "citadels"})) {
    let worker, task, retry, watchdog, revision, failures = 0;
    function reset() {
        clearTimeout(retry);
        clearTimeout(watchdog);
        task = null;
    }
    function stop() {
        reset();
        revision = undefined;
        failures = 0;
        worker?.terminate();
        worker = null;
    }
    function restart() {
        worker?.terminate();
        worker = null;
        clearTimeout(watchdog);
        if (!task) return;
        if (++failures === 2) warn();
        retry = setTimeout(() => run(), Math.min(15000, 500 * 2 ** Math.min(failures - 1, 5)));
    }
    function run(frames) {
        if (!task) return;
        clearTimeout(watchdog);
        try {
            if (!worker) {
                const current = worker = createWorker();
                current.onerror = current.onmessageerror = event => {
                    event.preventDefault?.();
                    if (worker === current) restart();
                };
                current.onmessage = ({data}) => {
                    if (worker !== current || !task || task.id !== data.id) return;
                    if (data.failed) return restart();
                    if (data.recover) return socket.emit("bot-recover", data.id);
                    failures = 0;
                    reset();
                    socket.emit("bot-answer", data.id, data.event, data.args);
                };
            }
            worker.postMessage({task, frames});
            // Reissue a lost job at the same search depth
            watchdog = setTimeout(restart, 60000);
        } catch {
            restart();
        }
    }

    socket.on("bot-task", data => {
        if (revision === undefined || data.view.room.stateRevision !== revision) return;
        reset();
        task = data;
        run();
    });
    socket.on("bot-history", data => {
        if (task && data.id === task.id) run(data.frames);
    });

    return {
        state(room) {
            if (!room.phase || room.hostId !== userId || !room.botIds?.length) return stop();
            if (room.stateRevision !== revision) reset();
            revision = room.stateRevision;
        },
        stop
    };
}));

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../src/background.js", import.meta.url), "utf8");

const createEvent = () => {
    const listeners = [];
    return {
        addListener(listener) {
            listeners.push(listener);
        },
        emit(...args) {
            return listeners.map(listener => listener(...args));
        },
        listeners
    };
};

const createHarness = (tabs, fetchImpl) => {
    const storage = {};
    const traceLogs = [];
    const storageChanged = createEvent();
    const message = createEvent();
    const onUpdated = createEvent();
    const onRemoved = createEvent();
    const onInstalled = createEvent();
    const browser = {
        runtime: {
            onMessage: message,
            onStartup: createEvent(),
            onInstalled
        },
        tabs: {
            query: async () => tabs,
            onUpdated,
            onRemoved
        },
        storage: {
            onChanged: storageChanged,
            local: {
                async get(key) {
                    if (key === null) return structuredClone(storage);
                    return key in storage ? { [key]: structuredClone(storage[key]) } : {};
                },
                async set(values) {
                    const changes = {};
                    for (const [key, newValue] of Object.entries(values)) {
                        changes[key] = {
                            oldValue: storage[key] === undefined ? undefined : structuredClone(storage[key]),
                            newValue: structuredClone(newValue)
                        };
                        storage[key] = structuredClone(newValue);
                    }
                    storageChanged.emit(changes, "local");
                }
            }
        }
    };
    runInNewContext(source, {
        browser,
        fetch: fetchImpl,
        URL,
        console: {
            info: (...args) => traceLogs.push(args),
            error: (...args) => traceLogs.push(args)
        },
        Date,
        Math,
        Map,
        Set
    });

    return {
        storage,
        traceLogs,
        setStorage: values => browser.storage.local.set(values),
        updateTab: (...args) => Promise.all(onUpdated.emit(...args)),
        install: () => onInstalled.emit(),
        sendMessage(payload, tab) {
            return new Promise(resolve => {
                for (const listener of message.listeners) {
                    if (listener(payload, { tab }, resolve) === true) return;
                }
                resolve(undefined);
            });
        }
    };
};

const waitFor = async predicate => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    assert.fail("Timed out waiting for background processing.");
};

const activeState = (tabId, liveMatchId, metadata) => ({
    tabId,
    liveMatchId,
    metadata,
    active: true,
    status: "active",
    sessionId: `session-${tabId}`
});

const snapshotMessage = (liveMatchId, tabId) => ({
    type: "LIVE_MATCH_SNAPSHOT",
    liveMatchId,
    sessionId: `session-${tabId}`,
    capturedAt: new Date().toISOString(),
    requestStartedAt: new Date(Date.now() - 50).toISOString(),
    sourcePath: `/streaming/match-id/${liveMatchId}`,
    snapshot: {
        statsPayload: { header: {}, boxscore: [] },
        pbpPayload: { playByPlay: [] }
    }
});

const scoreMessage = (liveMatchId, score, tabId) => ({
    type: "LIVE_MATCH_SCORE",
    liveMatchId,
    sessionId: `session-${tabId}`,
    localScore: score.local,
    visitorScore: score.visitor,
    observedAt: new Date().toISOString()
});

test("serializes the same match across tabs and keeps other tabs queued when one is canceled", async () => {
    const requests = [];
    const harness = createHarness([
        { id: 1, url: "https://www.basquetcatala.cat/directe/302113" },
        { id: 2, url: "https://www.basquetcatala.cat/estadistica/directe/302113" }
    ], (url, init) => new Promise(resolve => {
        requests.push({ url, body: JSON.parse(init.body), resolve });
    }));
    const key1 = "liveImport:1:302113";
    const key2 = "liveImport:2:302113";
    const previousActivity = Array.from({ length: 15 }, (_, index) => ({
        at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
        message: `previous log ${index}`
    }));
    await harness.setStorage({
        [key1]: activeState(1, "302113", { categoria: "A" }),
        [key2]: {
            ...activeState(2, "302113", { categoria: "B" }),
            activityLog: previousActivity
        }
    });

    const tab1 = { id: 1, url: "https://www.basquetcatala.cat/directe/302113" };
    const tab2 = { id: 2, url: "https://www.basquetcatala.cat/estadistica/directe/302113" };
    assert.equal((await harness.sendMessage(snapshotMessage("302113", 1), tab1)).queued, true);
    await waitFor(() => requests.length === 1);
    assert.equal((await harness.sendMessage(snapshotMessage("302113", 2), tab2)).queued, true);
    await harness.setStorage({
        [key1]: { ...harness.storage[key1], active: false, status: "inactive" }
    });
    assert.equal(requests.length, 1);

    requests[0].resolve({ ok: true, json: async () => ({ ok: true }) });
    await waitFor(() => requests.length === 2);
    assert.equal(requests[0].body.metadata.categoria, "A");
    assert.equal(requests[1].body.metadata.categoria, "B");
    assert.equal(requests[0].url, "https://scrapertosupabase.onrender.com/api/federation/live-import");
    assert.equal(requests[1].url, requests[0].url);
    const apiStartedTrace = harness.traceLogs.find(([message]) =>
        message.includes("API POST started: match=302113")
    );
    assert.ok(apiStartedTrace);
    assert.match(apiStartedTrace[0], /captureToSend=\d+ms/);

    requests[1].resolve({
        ok: true,
        json: async () => ({
            ok: true,
            result: {
                statsDiagnostics: {
                    sourceBoxscorePlayers: 3,
                    normalizedPlayers: 3,
                    numericPlayerStatRecords: 2,
                    normalizedPlayerStatRecords: 6,
                    playerStatsRowsSentToRpc: 2
                }
            }
        })
    });
    await waitFor(() => harness.storage[key2].status === "active");
    const apiCompletedTrace = harness.traceLogs.find(([message]) =>
        message.includes("API POST completed: match=302113")
    );
    assert.ok(apiCompletedTrace);
    assert.match(apiCompletedTrace[0], /duration=\d+ms/);
    assert.equal(harness.storage[key1].active, false);
    assert.equal(harness.storage[key2].active, true);
    assert.ok(harness.storage[key2].activityLog.some(entry => /POST API iniciado/.test(entry.message)));
    assert.ok(harness.storage[key2].activityLog.some(entry => /POST API correcto/.test(entry.message)));
    assert.ok(harness.storage[key2].activityLog.some(entry =>
        /Diagnóstico API: boxscore 3; normalizados 3 jugadores; estadísticas numéricas 2\/6; filas enviadas a RPC 2/.test(entry.message)
    ));
    assert.equal(harness.storage[key2].activityLog.length, 17);
    assert.equal(harness.storage[key2].activityLog[0].message, "previous log 0");
});

test("submits different matches concurrently from separate tabs", async () => {
    const requests = [];
    const harness = createHarness([
        { id: 3, url: "https://www.basquetcatala.cat/directe/3003" },
        { id: 4, url: "https://www.basquetcatala.cat/directe/4004" }
    ], (_url, init) => new Promise(resolve => {
        requests.push({ body: JSON.parse(init.body), resolve });
    }));
    await harness.setStorage({
        "liveImport:3:3003": activeState(3, "3003", { categoria: "A" }),
        "liveImport:4:4004": activeState(4, "4004", { categoria: "B" })
    });

    await harness.sendMessage(snapshotMessage("3003", 3), {
        id: 3,
        url: "https://www.basquetcatala.cat/directe/3003"
    });
    await harness.sendMessage(snapshotMessage("4004", 4), {
        id: 4,
        url: "https://www.basquetcatala.cat/directe/4004"
    });
    await waitFor(() => requests.length === 2);

    assert.deepEqual(requests.map(request => request.body.liveMatchId).sort(), ["3003", "4004"]);
    for (const request of requests) {
        request.resolve({ ok: true, json: async () => ({ ok: true }) });
    }
    await waitFor(() =>
        harness.storage["liveImport:3:3003"].status === "active"
        && harness.storage["liveImport:4:4004"].status === "active"
    );
});

test("queues SSE score updates behind the first full snapshot for the match", async () => {
    const requests = [];
    const tab = { id: 5, url: "https://www.basquetcatala.cat/directe/5050" };
    const harness = createHarness([tab], (url, init) => new Promise(resolve => {
        requests.push({ url, body: JSON.parse(init.body), resolve });
    }));
    await harness.setStorage({
        "liveImport:5:5050": activeState(5, "5050", { categoria: "A" })
    });

    await harness.sendMessage(scoreMessage("5050", { local: 63, visitor: 34 }, 5), tab);
    assert.equal(requests.length, 0);

    await harness.sendMessage(snapshotMessage("5050", 5), tab);
    await waitFor(() => requests.length === 1);
    assert.equal(requests[0].url, "https://scrapertosupabase.onrender.com/api/federation/live-import");
    requests[0].resolve({ ok: true, json: async () => ({ ok: true }) });

    await waitFor(() => requests.length === 2);
    assert.equal(requests[1].url, "https://scrapertosupabase.onrender.com/api/federation/live-score");
    assert.deepEqual(requests[1].body, {
        liveMatchId: "5050",
        localScore: 63,
        visitorScore: 34,
        observedAt: requests[1].body.observedAt,
        sourceUrl: tab.url
    });
    requests[1].resolve({ ok: true, json: async () => ({ ok: true }) });
    await waitFor(() => harness.storage["liveImport:5:5050"].status === "active");
    assert.ok(harness.storage["liveImport:5:5050"].activityLog.some(entry =>
        /^POST API marcador correcto: 63-34 \(\d+ ms\)\.$/.test(entry.message)
    ));
});

test("ignores stale API responses and continues the live queue without changing the last result", async () => {
    const requests = [];
    const tab = { id: 7, url: "https://www.basquetcatala.cat/directe/7070" };
    const harness = createHarness([tab], (url, init) => new Promise(resolve => {
        requests.push({ url, body: JSON.parse(init.body), resolve });
    }));
    const previousResult = { matchId: "persisted-match", score: "57-59" };
    const previousSuccess = "2026-11-29T10:00:00.000Z";
    await harness.setStorage({
        "liveImport:7:7070": {
            ...activeState(7, "7070", { categoria: "A" }),
            lastResult: previousResult,
            lastSuccessfulAt: previousSuccess,
            error: "previous transient error"
        }
    });

    await harness.sendMessage(scoreMessage("7070", { local: 58, visitor: 59 }, 7), tab);
    await harness.sendMessage(snapshotMessage("7070", 7), tab);
    await waitFor(() => requests.length === 1);
    requests[0].resolve({
        ok: false,
        status: 409,
        json: async () => ({
            ok: false,
            code: "stale_live_snapshot",
            error: "The incoming live snapshot score is lower than the persisted score."
        })
    });

    await waitFor(() => requests.length === 2);
    assert.equal(requests[1].url, "https://scrapertosupabase.onrender.com/api/federation/live-score");
    requests[1].resolve({
        ok: false,
        status: 409,
        json: async () => ({
            ok: false,
            code: "stale_live_score",
            error: "The incoming live score is lower than the persisted score."
        })
    });
    await waitFor(() => harness.storage["liveImport:7:7070"].activityLog
        .some(entry => entry.message.includes("actualización de marcador antigua")));

    const state = harness.storage["liveImport:7:7070"];
    assert.equal(state.status, "active");
    assert.equal(state.error, null);
    assert.deepEqual(state.lastResult, previousResult);
    assert.equal(state.lastSuccessfulAt, previousSuccess);
    assert.equal(requests.length, 2);
    assert.ok(state.activityLog.some(entry => entry.message.includes("snapshot antiguo")));
    assert.ok(harness.traceLogs.some(([message]) => message.includes("code=stale_live_snapshot")));
    assert.ok(harness.traceLogs.some(([message]) => message.includes("code=stale_live_score")));
});

test("reports status and content type when the live-score API returns non-JSON", async () => {
    const calls = [];
    const tab = { id: 6, url: "https://www.basquetcatala.cat/directe/6060" };
    const harness = createHarness([tab], async url => {
        calls.push(url);
        if (url.endsWith("/live-import")) {
            return {
                ok: true,
                status: 200,
                headers: { get: () => "application/json" },
                text: async () => JSON.stringify({ ok: true })
            };
        }
        return {
            ok: false,
            status: 404,
            headers: { get: () => "text/html" },
            text: async () => "<!doctype html><title>Not Found</title>"
        };
    });
    await harness.setStorage({
        "liveImport:6:6060": activeState(6, "6060", { categoria: "A" })
    });

    await harness.sendMessage(scoreMessage("6060", { local: 75, visitor: 36 }, 6), tab);
    await harness.sendMessage(snapshotMessage("6060", 6), tab);
    await waitFor(() => harness.storage["liveImport:6:6060"].status === "failed");

    assert.deepEqual(calls, [
        "https://scrapertosupabase.onrender.com/api/federation/live-import",
        "https://scrapertosupabase.onrender.com/api/federation/live-score"
    ]);
    assert.ok(harness.storage["liveImport:6:6060"].activityLog.some(entry =>
        entry.message.includes("HTTP 404 (text/html)")
    ));
    assert.doesNotMatch(harness.storage["liveImport:6:6060"].error, /JSON\.parse/);
});

test("stops only the session whose tab navigates away from its direct match", async () => {
    const harness = createHarness([
        { id: 1, url: "https://www.basquetcatala.cat/directe/1001" },
        { id: 2, url: "https://www.basquetcatala.cat/directe/2002" }
    ], async () => ({ ok: true, json: async () => ({ ok: true }) }));
    const firstKey = "liveImport:1:1001";
    const secondKey = "liveImport:2:2002";
    await harness.setStorage({
        [firstKey]: activeState(1, "1001", { categoria: "A" }),
        [secondKey]: activeState(2, "2002", { categoria: "B" })
    });

    await harness.updateTab(
        1,
        { url: "https://www.basquetcatala.cat/estadistica/partit/finished" },
        { id: 1, url: "https://www.basquetcatala.cat/estadistica/partit/finished" }
    );

    assert.equal(harness.storage[firstKey].active, false);
    assert.equal(harness.storage[secondKey].active, true);
});

test("migrates existing match settings to the tab-specific storage key", async () => {
    const harness = createHarness([
        { id: 8, url: "https://www.basquetcatala.cat/directe/8080" }
    ], async () => ({ ok: true, json: async () => ({ ok: true }) }));
    await harness.setStorage({
        "liveImport:8080": {
            ...activeState(8, "8080", { categoria: "Sènior" }),
            intervalSeconds: 10
        }
    });

    harness.install();
    await waitFor(() => harness.storage["liveImport:8:8080"]?.active === true);

    assert.equal(harness.storage["liveImport:8:8080"].metadata.categoria, "Sènior");
    assert.equal(harness.storage["liveImport:8:8080"].intervalSeconds, 10);
    assert.equal(harness.storage["liveImport:8080"].active, false);
});

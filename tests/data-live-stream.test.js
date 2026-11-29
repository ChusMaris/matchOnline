import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../src/content/data.js", import.meta.url), "utf8");

test("updates the scoreboard from SSE without starting a duplicate snapshot request", () => {
    const listeners = new Map();
    const messages = [];
    const sentMessages = [];
    const renderedScores = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage(message) {
            messages.push(message);
        }
    };
    const document = {
        getElementById() {
            return null;
        },
        createElement() {
            return { remove() {} };
        },
        documentElement: { appendChild() {} }
    };
    const browser = {
        runtime: {
            getURL: path => `moz-extension://test/${path}`,
            sendMessage(message) {
                sentMessages.push(message);
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nimportSettings = { active: true, sessionId: "session-1" };`,
        {
            window,
            browser,
            document,
            console,
            injectScoreboard: (...args) => renderedScores.push(args),
            triggerScoreBlink() {}
        }
    );

    const streamState = {
        teams: [
            { name: "Local", periods: [{ score: 21 }], players: [] },
            { name: "Visitante", periods: [{ score: 17 }], players: [] }
        ]
    };
    const deliver = () => listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "STREAM_EVENT",
            data: JSON.stringify(streamState)
        }
    });

    deliver();
    deliver();

    assert.equal(renderedScores.length, 2);
    assert.deepEqual(renderedScores[0].slice(1, 4), [21, "Visitante", 17]);
    assert.equal(messages.some(message => message.type === "GET_PAYLOADS"), false);
    const scoreUpdates = sentMessages.filter(message => message.type === "LIVE_MATCH_SCORE");
    assert.equal(scoreUpdates.length, 1);
    assert.equal(scoreUpdates[0].sessionId, "session-1");
    assert.equal(scoreUpdates[0].localScore, 21);
    assert.equal(scoreUpdates[0].visitorScore, 17);
});

test("maps player names, points and fouls from a nested SSE payload", () => {
    const listeners = new Map();
    const renderedScores = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage() {
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nimportSettings = { active: false };`,
        {
            window,
            browser,
            console,
            injectScoreboard: (...args) => renderedScores.push(args),
            triggerScoreBlink() {}
        }
    );
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "STREAM_EVENT",
            data: JSON.stringify({
                payload: JSON.stringify({
                    teams: [
                        {
                            name: "Local",
                            periods: [{ score: 42 }],
                            players: [{
                                dorsal: "7",
                                name: "PLAYER LOCAL",
                                accumulated: { pts: 12, fc: 3 }
                            }]
                        },
                        {
                            name: "Visitante",
                            periods: [{ score: 38 }],
                            players: [{
                                dorsal: "9",
                                name: "PLAYER VISITOR",
                                accumulated: { pts: 15, fc: 2 }
                            }]
                        }
                    ]
                })
            })
        }
    });

    assert.deepEqual(
        JSON.parse(JSON.stringify(renderedScores[0].slice(4))),
        [
            [{ dorsal: "7", name: "PLAYER LOCAL", points: 12, fouls: 3 }],
            [{ dorsal: "9", name: "PLAYER VISITOR", points: 15, fouls: 2 }]
        ]
    );
});

test("resolves UUID-only boxscore names, points and fouls from play-by-play", () => {
    const listeners = new Map();
    const renderedScores = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage() {
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nimportSettings = { active: false };`,
        {
            window,
            browser,
            console,
            injectScoreboard: (...args) => renderedScores.push(args),
            triggerScoreBlink() {}
        }
    );
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "PAYLOADS",
            payloads: {
                statsPayload: {
                    header: {
                        localTeam: { uuid: "local-team", name: "Local" },
                        visitorTeam: { uuid: "visitor-team", name: "Visitante" },
                        score: { local: 4, visitor: 3 }
                    },
                    boxscore: [{
                        period: 0,
                        local: { players: [{ uuid: "local-player" }] },
                        visitor: { players: [{ uuid: "visitor-player" }] }
                    }]
                },
                pbpPayload: {
                    playByPlay: [
                        { uuid: "local-player", actorName: "LOCAL PLAYER", dorsal: 7, teamUuid: "local-team", eventTypeCode: "D2", localScore: 2, visitorScore: 0 },
                        { uuid: "local-player", actorName: "LOCAL PLAYER", dorsal: 7, teamUuid: "local-team", eventTypeCode: "D2", localScore: 4, visitorScore: 0 },
                        { uuid: "visitor-player", actorName: "VISITOR PLAYER", dorsal: 9, teamUuid: "visitor-team", eventTypeCode: "D3", localScore: 4, visitorScore: 3 },
                        {
                            eventUuid: "personal-foul",
                            uuid: "local-player",
                            actorName: "LOCAL PLAYER",
                            dorsal: 7,
                            teamUuid: "local-team",
                            eventTypeCode: "P2",
                            eventTypeId: 531,
                            eventSubTypeId: 161,
                            localScore: 4,
                            visitorScore: 3
                        },
                        ...Array.from({ length: 10 }, (_, index) => ({
                            eventUuid: index < 8 ? `missed-ft-${index}` : undefined,
                            uuid: "local-player",
                            actorName: "LOCAL PLAYER",
                            dorsal: 7,
                            teamUuid: "local-team",
                            eventTypeCode: "F1",
                            eventTypeId: 524,
                            eventSubTypeId: 96,
                            localScore: 4,
                            visitorScore: 3
                        }))
                    ]
                }
            }
        }
    });

    assert.deepEqual(
        JSON.parse(JSON.stringify(renderedScores[0].slice(4))),
        [
            [{ uuid: "local-player", dorsal: "7", name: "LOCAL PLAYER", points: 4, fouls: 1 }],
            [{ uuid: "visitor-player", dorsal: "9", name: "VISITOR PLAYER", points: 3, fouls: 0 }]
        ]
    );
});

test("counts P, P1 and P2 as personal fouls but not F1 missed free throws", () => {
    const listeners = new Map();
    const renderedScores = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage() {
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nimportSettings = { active: false };`,
        {
            window,
            browser,
            console,
            injectScoreboard: (...args) => renderedScores.push(args),
            triggerScoreBlink() {}
        }
    );

    const personalFoulCodes = [
        ["P", 159],
        ["P1", 160],
        ["P2", 161]
    ];
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "PAYLOADS",
            payloads: {
                statsPayload: {
                    header: {
                        localTeam: { uuid: "local-team", name: "Local" },
                        visitorTeam: { uuid: "visitor-team", name: "Visitante" },
                        score: { local: 0, visitor: 0 }
                    },
                    boxscore: [{
                        period: 0,
                        local: { players: [{ uuid: "local-player" }] },
                        visitor: { players: [] }
                    }]
                },
                pbpPayload: {
                    playByPlay: [
                        {
                            eventUuid: "missed-ft",
                            uuid: "local-player",
                            actorName: "LOCAL PLAYER",
                            dorsal: "14",
                            teamUuid: "local-team",
                            eventTypeCode: "F1",
                            eventTypeId: 524,
                            eventSubTypeId: 96,
                            localScore: 0,
                            visitorScore: 0
                        },
                        ...personalFoulCodes.map(([eventTypeCode, eventSubTypeId]) => ({
                            eventUuid: `foul-${eventTypeCode}`,
                            uuid: "local-player",
                            actorName: "LOCAL PLAYER",
                            dorsal: "14",
                            teamUuid: "local-team",
                            eventTypeCode,
                            eventTypeId: 531,
                            eventSubTypeId,
                            localScore: 0,
                            visitorScore: 0
                        }))
                    ]
                }
            }
        }
    });

    const localPlayer = renderedScores[0][4][0];
    assert.equal(localPlayer.points, 0);
    assert.equal(localPlayer.fouls, 3);
});

test("keeps the full roster across periods and counts duplicate personal-foul events once", () => {
    const listeners = new Map();
    const renderedScores = [];
    const foulDiagnostics = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage() {
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nimportSettings = { active: false };`,
        {
            window,
            browser,
            console: {
                log() {},
                error() {},
                info(message) {
                    foulDiagnostics.push(String(message));
                }
            },
            injectScoreboard: (...args) => renderedScores.push(args),
            triggerScoreBlink() {}
        }
    );

    const capturedAt = new Date().toISOString();
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "PAYLOADS",
            payloads: {
                statsPayload: {
                    header: {
                        localTeam: { uuid: "local-team", name: "Local" },
                        visitorTeam: { uuid: "visitor-team", name: "Visitante" },
                        score: { local: 2, visitor: 3 }
                    },
                    boxscore: [
                        {
                            period: 0,
                            local: { uuid: "local-team", players: [] },
                            visitor: { uuid: "visitor-team", players: [] }
                        },
                        {
                            period: 1,
                            local: { uuid: "local-team", players: [{ uuid: "local-player" }] },
                            visitor: { uuid: "visitor-team", players: [{ uuid: "visitor-player" }] }
                        },
                        {
                            period: 2,
                            local: {
                                uuid: "local-team",
                                players: [
                                    { uuid: "local-player", accumulated: { pts: 2 } },
                                    { uuid: "local-bench", name: "LOCAL BENCH", dorsal: "8", accumulated: { pts: 0 } }
                                ]
                            },
                            visitor: {
                                uuid: "visitor-team",
                                players: [
                                    { uuid: "visitor-player", accumulated: { pts: 3 } },
                                    { uuid: "visitor-bench", name: "VISITOR BENCH", dorsal: "11", accumulated: { pts: 0 } }
                                ]
                            }
                        }
                    ]
                },
                pbpPayload: {
                    playByPlay: [
                        {
                            eventUuid: "score-local",
                            uuid: "local-player",
                            actorName: "LOCAL PLAYER",
                            dorsal: "7",
                            teamUuid: "local-team",
                            eventTypeCode: "D2",
                            localScore: 2,
                            visitorScore: 0
                        },
                        {
                            eventUuid: "score-visitor",
                            uuid: "visitor-player",
                            actorName: "VISITOR PLAYER",
                            dorsal: "9",
                            teamUuid: "visitor-team",
                            eventTypeCode: "D3",
                            localScore: 2,
                            visitorScore: 3
                        },
                        {
                            eventUuid: "same-foul",
                            uuid: "local-player",
                            actorName: "LOCAL PLAYER",
                            teamUuid: "local-team",
                            eventTypeCode: "P2",
                            eventTypeId: 531,
                            eventSubTypeId: 161,
                            localScore: 2,
                            visitorScore: 3
                        },
                        {
                            eventUuid: "same-foul",
                            uuid: "local-player",
                            actorName: "LOCAL PLAYER",
                            teamUuid: "local-team",
                            eventTypeCode: "P2",
                            eventTypeId: 531,
                            eventSubTypeId: 161,
                            localScore: 2,
                            visitorScore: 3
                        },
                        {
                            eventUuid: "missed-free-throw",
                            uuid: "local-player",
                            actorName: "LOCAL PLAYER",
                            dorsal: "7",
                            teamUuid: "local-team",
                            eventTypeCode: "F1",
                            eventTypeId: 524,
                            eventSubTypeId: 96,
                            localScore: 2,
                            visitorScore: 3
                        },
                        {
                            eventUuid: "late-entry",
                            uuid: "late-player",
                            actorName: "LATE PLAYER",
                            dorsal: "10",
                            teamUuid: "local-team",
                            eventTypeCode: "IN",
                            localScore: 2,
                            visitorScore: 3
                        }
                    ]
                }
            },
            capturedAt
        }
    });

    const initialPlayers = renderedScores[0].slice(4);
    assert.equal(initialPlayers[0].length, 3);
    assert.equal(initialPlayers[1].length, 2);
    assert.equal(initialPlayers[0].map(player => player.name).sort().join("|"), "LATE PLAYER|LOCAL BENCH|LOCAL PLAYER");
    assert.equal(initialPlayers[0].find(player => player.uuid === "local-player").fouls, 1);
    assert.equal(initialPlayers[0].find(player => player.uuid === "late-player").name, "LATE PLAYER");
    assert.ok(foulDiagnostics.some(message =>
        message.includes("1 eventos personales P/P1/P2 únicos; 1 duplicados ignorados")
    ));

    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "STREAM_EVENT",
            receivedAt: new Date(Date.parse(capturedAt) + 1000).toISOString(),
            data: JSON.stringify({
                teams: [
                    {
                        name: "Local",
                        periods: [{ score: 3 }],
                        players: [{ uuid: "local-player", name: "LOCAL PLAYER", dorsal: "7", accumulated: { pts: 3, fc: 1 } }]
                    },
                    { name: "Visitante", periods: [{ score: 3 }], players: [] }
                ]
            })
        }
    });

    const updatedPlayers = renderedScores[1].slice(4);
    assert.equal(updatedPlayers[0].length, 3);
    assert.equal(updatedPlayers[1].length, 2);
    assert.ok(updatedPlayers[0].some(player => player.uuid === "local-bench"));
    assert.ok(updatedPlayers[0].some(player => player.uuid === "late-player"));
    assert.equal(updatedPlayers[0].find(player => player.uuid === "local-player").points, 3);
    assert.ok(updatedPlayers[1].some(player => player.uuid === "visitor-bench"));

    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "PAYLOADS",
            requestStartedAt: new Date(Date.parse(capturedAt) + 2000).toISOString(),
            capturedAt: new Date(Date.parse(capturedAt) + 2100).toISOString(),
            payloads: {
                statsPayload: {
                    header: {
                        localTeam: { uuid: "local-team", name: "Local" },
                        visitorTeam: { uuid: "visitor-team", name: "Visitante" },
                        score: { local: 3, visitor: 3 }
                    },
                    boxscore: [{
                        period: 0,
                        local: {
                            players: [{
                                uuid: "local-player",
                                name: "LOCAL PLAYER",
                                dorsal: "7",
                                accumulated: { pts: 3, fc: 5 }
                            }]
                        },
                        visitor: { players: [] }
                    }]
                },
                pbpPayload: { playByPlay: [] }
            }
        }
    });

    const sourcePlayers = renderedScores[2].slice(4);
    assert.equal(sourcePlayers[0].find(player => player.uuid === "local-player").fouls, 5);
    assert.ok(foulDiagnostics.some(message =>
        message.includes("0 jugadores PBP y 1 del boxscore con 4+ faltas")
    ));
});

test("applies a parsed SSE score without a teams array and rejects an older replay", async () => {
    const listeners = new Map();
    const sentMessages = [];
    const renderedScores = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage(message) {
                sentMessages.push(message);
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            local: {
                async get(key) {
                    return { [key]: { active: true, activityLog: [] } };
                },
                async set() {}
            },
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nsettingsKey = "live-import:1:302113"; importSettings = { active: true, sessionId: "session-1" };`,
        {
            window,
            browser,
            console,
            injectScoreboard: (...args) => renderedScores.push(args),
            triggerScoreBlink() {}
        }
    );
    const deliver = data => listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: { channel: "__matchonline_federation_capture__", ...data }
    });
    deliver({
        type: "PAYLOADS",
        payloads: {
            statsPayload: {
                header: {
                    localTeam: { name: "Local" },
                    visitorTeam: { name: "Visitante" },
                    score: { local: 91, visitor: 69 }
                },
                boxscore: []
            },
            pbpPayload: { playByPlay: [] }
        }
    });
    deliver({
        type: "STREAM_EVENT",
        data: JSON.stringify({ data: { score: { local: 94, visitor: 74 } } }),
        score: "94-74",
        receivedAt: new Date().toISOString()
    });
    deliver({
        type: "STREAM_EVENT",
        data: JSON.stringify({ teams: [
            { periods: [{ score: 88 }] },
            { periods: [{ score: 66 }] }
        ] }),
        score: "88-66",
        receivedAt: "2026-11-19T20:00:00.000Z"
    });
    await new Promise(resolve => setImmediate(resolve));

    const scoreUpdates = sentMessages.filter(message => message.type === "LIVE_MATCH_SCORE");
    assert.equal(scoreUpdates.length, 1);
    assert.deepEqual([scoreUpdates[0].localScore, scoreUpdates[0].visitorScore], [94, 74]);
    assert.deepEqual(renderedScores.at(-1).slice(1, 4), [94, "Visitante", 74]);
});

test("sends a DOM-detected score to the API only when both teams are identified", async () => {
    const listeners = new Map();
    const sentMessages = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage(message) {
                sentMessages.push(message);
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            local: {
                async get(key) {
                    return { [key]: { active: true, activityLog: [] } };
                },
                async set() {}
            },
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nsettingsKey = "live-import:1:302113"; importSettings = { active: true, sessionId: "session-1" };`,
        {
            window,
            browser,
            console,
            injectScoreboard() {},
            triggerScoreBlink() {}
        }
    );
    const deliver = data => listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "DOM_SCORE",
            detectedAt: new Date().toISOString(),
            ...data
        }
    });

    deliver({ localScore: 73, visitorScore: 56, hasTeamContext: false });
    deliver({ localScore: 73, visitorScore: 56, hasTeamContext: true });
    deliver({ localScore: 73, visitorScore: 56, hasTeamContext: true });
    deliver({ localScore: 74, visitorScore: 56, hasTeamContext: false });
    await new Promise(resolve => setImmediate(resolve));

    const scoreUpdates = sentMessages.filter(message => message.type === "LIVE_MATCH_SCORE");
    assert.equal(scoreUpdates.length, 1);
    assert.equal(scoreUpdates[0].localScore, 73);
    assert.equal(scoreUpdates[0].visitorScore, 56);
});

test("keeps a verified live score when a later HTTP snapshot contains an older score", async () => {
    const listeners = new Map();
    const sentMessages = [];
    const renderedScores = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage(message) {
                sentMessages.push(message);
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            local: {
                async get(key) {
                    return { [key]: { active: true, activityLog: [] } };
                },
                async set() {}
            },
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nsettingsKey = "live-import:1:302113"; importSettings = { active: true, sessionId: "session-1" };`,
        {
            window,
            browser,
            console,
            injectScoreboard: (...args) => renderedScores.push(args),
            triggerScoreBlink() {}
        }
    );
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "DOM_SCORE",
            localScore: 73,
            visitorScore: 56,
            hasTeamContext: true,
            detectedAt: "2026-11-19T20:00:00.000Z"
        }
    });
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "PAYLOADS",
            fresh: true,
            requestStartedAt: "2026-11-19T20:00:01.000Z",
            capturedAt: "2026-11-19T20:00:02.000Z",
            payloads: {
                statsPayload: {
                    header: {
                        localTeam: { name: "Local" },
                        visitorTeam: { name: "Visitante" },
                        score: { local: 63, visitor: 55 }
                    },
                    boxscore: []
                },
                pbpPayload: { playByPlay: [] }
            }
        }
    });

    await new Promise(resolve => setImmediate(resolve));
    const snapshotRequest = sentMessages.find(message => message.type === "LIVE_MATCH_SNAPSHOT");
    assert.ok(snapshotRequest);
    assert.deepEqual(
        [snapshotRequest.snapshot.statsPayload.header.score.local, snapshotRequest.snapshot.statsPayload.header.score.visitor],
        [73, 56]
    );
    assert.deepEqual(renderedScores.at(-1).slice(1, 4), [73, "Visitante", 56]);
});

test("submits a complete cached snapshot after SSE and preserves the newer score", async () => {
    const listeners = new Map();
    const sentMessages = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage(message) {
                sentMessages.push(message);
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            local: {
                async get(key) {
                    return { [key]: { active: true, sessionId: "session-1", activityLog: [] } };
                },
                async set() {}
            },
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nsettingsKey = "live-import:1:302113"; importSettings = { active: true, sessionId: "session-1" };`,
        {
            window,
            browser,
            console,
            injectScoreboard() {},
            triggerScoreBlink() {}
        }
    );
    const receivedAt = new Date().toISOString();
    const requestStartedAt = new Date(Date.now() - 2000).toISOString();
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "STREAM_EVENT",
            receivedAt,
            score: "78-63",
            data: JSON.stringify({ score: { local: 78, visitor: 63 } })
        }
    });
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "PAYLOADS",
            fresh: false,
            requestStartedAt,
            capturedAt: new Date(Date.parse(requestStartedAt) + 1000).toISOString(),
            payloads: {
                statsPayload: {
                    header: {
                        localTeam: { name: "Local" },
                        visitorTeam: { name: "Visitante" },
                        score: { local: 77, visitor: 61 }
                    },
                    boxscore: []
                },
                pbpPayload: { playByPlay: [] }
            }
        }
    });

    await new Promise(resolve => setImmediate(resolve));
    const snapshotRequest = sentMessages.find(message => message.type === "LIVE_MATCH_SNAPSHOT");
    assert.ok(snapshotRequest, "a complete cached snapshot should bootstrap the API import");
    assert.deepEqual(
        [
            snapshotRequest.snapshot.statsPayload.header.score.local,
            snapshotRequest.snapshot.statsPayload.header.score.visitor
        ],
        [78, 63]
    );
});

test("enqueues a complete captured snapshot during an active import", async () => {
    const listeners = new Map();
    const sentMessages = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage(message) {
                sentMessages.push(message);
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            local: {
                async get(key) {
                    return { [key]: { active: true, activityLog: [] } };
                },
                async set() {}
            },
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nsettingsKey = "live-import:1:302113"; importSettings = { active: true, sessionId: "session-1" };`,
        {
            window,
            browser,
            console,
            injectScoreboard() {},
            triggerScoreBlink() {}
        }
    );

    const snapshot = {
        statsPayload: {
            header: {
                localTeam: { name: "Local" },
                visitorTeam: { name: "Visitante" },
                score: { local: 52, visitor: 48 }
            },
            boxscore: []
        },
        pbpPayload: { playByPlay: [] }
    };
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "PAYLOADS",
            payloads: snapshot
        }
    });

    await new Promise(resolve => setImmediate(resolve));
    const importRequest = sentMessages.find(message => message.type === "LIVE_MATCH_SNAPSHOT");
    assert.ok(importRequest);
    assert.equal(importRequest.liveMatchId, "302113");
    assert.equal(importRequest.sessionId, "session-1");
    assert.equal(importRequest.snapshot.statsPayload.header.score.local, 52);
});

test("does not let a stale full snapshot overwrite a newer SSE scoreboard", () => {
    const listeners = new Map();
    const renderedScores = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage() {
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nimportSettings = { active: false };`,
        {
            window,
            browser,
            console,
            injectScoreboard: (...args) => renderedScores.push(args),
            triggerScoreBlink() {}
        }
    );

    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "STREAM_EVENT",
            receivedAt: new Date().toISOString(),
            data: JSON.stringify({
                teams: [
                    { name: "Local", periods: [{ score: 21 }], players: [] },
                    { name: "Visitante", periods: [{ score: 17 }], players: [] }
                ]
            })
        }
    });
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "PAYLOADS",
            payloads: {
                statsPayload: {
                    header: {
                        localTeam: { name: "Local" },
                        visitorTeam: { name: "Visitante" },
                        score: { local: 19, visitor: 17 }
                    },
                    boxscore: []
                }
            }
        }
    });

    assert.equal(renderedScores.length, 1);
    assert.deepEqual(renderedScores[0].slice(1, 4), [21, "Visitante", 17]);
});

test("updates from the original DOM score and rejects an older snapshot", () => {
    const listeners = new Map();
    const renderedScores = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage() {
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            onChanged: { addListener() {} }
        }
    };
    runInNewContext(
        `${source}\nimportSettings = { active: false };`,
        {
            window,
            browser,
            console,
            injectScoreboard: (...args) => renderedScores.push(args),
            triggerScoreBlink() {}
        }
    );

    const initialRequestAt = new Date(Date.now() - 1000).toISOString();
    const initialStats = {
        header: {
            localTeam: { name: "Local" },
            visitorTeam: { name: "Visitante" },
            score: { local: 23, visitor: 4 }
        },
        boxscore: []
    };
    const deliver = data => listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            ...data
        }
    });

    deliver({
        type: "PAYLOADS",
        payloads: { statsPayload: initialStats },
        requestStartedAt: initialRequestAt
    });
    deliver({
        type: "DOM_SCORE",
        localScore: 24,
        visitorScore: 4,
        detectedAt: new Date().toISOString()
    });
    deliver({
        type: "PAYLOADS",
        payloads: {
            statsPayload: {
                ...initialStats,
                header: {
                    ...initialStats.header,
                    score: { local: 23, visitor: 4 }
                }
            }
        },
        requestStartedAt: initialRequestAt
    });

    assert.equal(renderedScores.length, 2);
    assert.deepEqual(renderedScores[0].slice(1, 4), [23, "Visitante", 4]);
    assert.deepEqual(renderedScores[1].slice(1, 4), [24, "Visitante", 4]);
});

test("uses a newer original DOM score when the first snapshot arrives late", () => {
    const listeners = new Map();
    const renderedScores = [];
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage() {
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            onChanged: { addListener() {} }
        }
    };
    runInNewContext(
        `${source}\nimportSettings = { active: false };`,
        {
            window,
            browser,
            console,
            injectScoreboard: (...args) => renderedScores.push(args),
            triggerScoreBlink() {}
        }
    );

    const oldRequestAt = new Date(Date.now() - 1000).toISOString();
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "DOM_SCORE",
            localScore: 24,
            visitorScore: 4,
            detectedAt: new Date().toISOString()
        }
    });
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "PAYLOADS",
            requestStartedAt: oldRequestAt,
            payloads: {
                statsPayload: {
                    header: {
                        localTeam: { name: "Local" },
                        visitorTeam: { name: "Visitante" },
                        score: { local: 23, visitor: 4 }
                    },
                    boxscore: []
                }
            }
        }
    });

    assert.equal(renderedScores.length, 1);
    assert.deepEqual(renderedScores[0].slice(1, 4), [24, "Visitante", 4]);
});

test("logs the SSE score while waiting for the page's native refresh", async () => {
    const listeners = new Map();
    const messages = [];
    const previousActivity = Array.from({ length: 12 }, (_, index) => ({
        at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
        message: `previous log ${index}`
    }));
    let storedSettings = { active: true, activityLog: previousActivity };
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage(message) {
            messages.push(message);
        }
    };
    const browser = {
        runtime: {
            sendMessage() {
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            local: {
                async get(key) {
                    return { [key]: storedSettings };
                },
                async set(values) {
                    storedSettings = values["live-import:1:302113"];
                }
            },
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nsettingsKey = "live-import:1:302113"; importSettings = { active: true, sessionId: "session-1" };`,
        {
            window,
            browser,
            console,
            injectScoreboard() {},
            triggerScoreBlink() {}
        }
    );
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "STREAM_EVENT",
            data: JSON.stringify({
                teams: [
                    { name: "Local", periods: [{ score: 21 }], players: [] },
                    { name: "Visitante", periods: [{ score: 17 }], players: [] }
                ]
            })
        }
    });
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "STREAM_HOOK_STATUS",
            observed: true,
            sourceUrl: "https://streaming.optimalwayconsulting.com/streaming/register/fcbq-302113/nonce",
            eventsReceived: 3,
            lastEventAt: new Date().toISOString(),
            lastScore: "21-17"
        }
    });

    await new Promise(resolve => setImmediate(resolve));
    assert.ok(storedSettings.activityLog.some(entry =>
        /Marcador original actualizado \(SSE\): 21-17/.test(entry.message)
    ));
    assert.equal(storedSettings.activityLog.length, 15);
    assert.equal(storedSettings.activityLog[0].message, "previous log 0");
    assert.ok(storedSettings.activityLog.some(entry => /SSE observado:/.test(entry.message)));
    assert.equal(messages.some(message => message.type === "GET_PAYLOADS"), false);
});

test("records original-marker receipt and extension-render timestamps", async () => {
    const listeners = new Map();
    const traceLogs = [];
    let storedSettings = { active: true, activityLog: [] };
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage() {
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            local: {
                async get(key) {
                    return { [key]: storedSettings };
                },
                async set(values) {
                    storedSettings = values["live-import:1:302113"];
                }
            },
            onChanged: { addListener() {} }
        }
    };
    const receivedAt = new Date(Date.now() - 40).toISOString();

    runInNewContext(
        `${source}\nsettingsKey = "live-import:1:302113"; importSettings = { active: true, sessionId: "session-1" };`,
        {
            window,
            browser,
            console: {
                info: (...args) => traceLogs.push(args),
                log() {},
                error() {}
            },
            injectScoreboard() {},
            triggerScoreBlink() {}
        }
    );
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "STREAM_EVENT",
            receivedAt,
            data: JSON.stringify({
                teams: [
                    { name: "Local", periods: [{ score: 32 }], players: [] },
                    { name: "Visitante", periods: [{ score: 32 }], players: [] }
                ]
            })
        }
    });

    await new Promise(resolve => setImmediate(resolve));
    assert.ok(traceLogs.some(([message]) =>
        message.includes("Extension scoreboard updated: 32-32")
    ));
    const originalUpdate = storedSettings.activityLog.find(entry =>
        entry.message.startsWith("Marcador original actualizado (SSE): 32-32")
    );
    const extensionUpdate = storedSettings.activityLog.find(entry =>
        entry.message.startsWith("Marcador de la extensión actualizado (SSE): 32-32")
    );
    assert.equal(originalUpdate.at, receivedAt);
    assert.ok(Date.parse(extensionUpdate.at) >= Date.parse(receivedAt));
});

test("logs when the page starts and completes its native data refresh", async () => {
    const listeners = new Map();
    const sentMessages = [];
    let storedSettings = { active: true, activityLog: [] };
    const window = {
        location: {
            origin: "https://www.basquetcatala.cat",
            pathname: "/estadistica/directe/302113"
        },
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        postMessage() {}
    };
    const browser = {
        runtime: {
            sendMessage(message) {
                sentMessages.push(message);
                return Promise.resolve({ ok: true });
            }
        },
        storage: {
            local: {
                async get(key) {
                    return { [key]: storedSettings };
                },
                async set(values) {
                    storedSettings = values["live-import:1:302113"];
                }
            },
            onChanged: { addListener() {} }
        }
    };

    runInNewContext(
        `${source}\nsettingsKey = "live-import:1:302113"; importSettings = { active: true, sessionId: "session-1" };`,
        {
            window,
            browser,
            console,
            injectScoreboard() {},
            triggerScoreBlink() {}
        }
    );

    const requestStartedAt = new Date().toISOString();
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "PAGE_REFRESH_STARTED",
            sourcePath: "/291286",
            at: requestStartedAt
        }
    });
    listeners.get("message")({
        source: window,
        origin: window.location.origin,
        data: {
            channel: "__matchonline_federation_capture__",
            type: "PAYLOADS",
            payloads: {
                statsPayload: {
                    header: {
                        localTeam: { name: "Local" },
                        visitorTeam: { name: "Visitante" },
                        score: { local: 21, visitor: 17 }
                    },
                    boxscore: [{
                        period: 0,
                        local: {
                            players: [
                                { uuid: "local-1", name: "Local One", dorsal: "1", accumulated: { pts: 4 } },
                                { uuid: "local-2", name: "Local Two", dorsal: "2" }
                            ]
                        },
                        visitor: {
                            players: [
                                { uuid: "visitor-1", name: "Visitor One", dorsal: "3", data: { personal: 1 } }
                            ]
                        }
                    }]
                },
                pbpPayload: { playByPlay: [] }
            },
            fresh: true,
            sourcePath: "/291286",
            requestStartedAt
        }
    });

    await new Promise(resolve => setImmediate(resolve));
    const activityMessages = storedSettings.activityLog.map(entry => entry.message);
    assert.ok(activityMessages.includes("La web inicia actualización: /291286."));
    assert.ok(activityMessages.includes("Datos recibidos de la web: /291286."));
    assert.ok(activityMessages.includes(
        "Snapshot capturado: 1 periodos; 3 jugadores boxscore, 2 con estadísticas numéricas; 0 eventos PBP."
    ));
    const boxscoreStructure = activityMessages.find(message =>
        message.startsWith("Estructura boxscore (claves/tipos, sin valores):")
    );
    assert.ok(boxscoreStructure);
    assert.match(boxscoreStructure, /players\[0\]=\{uuid:string,name:string,dorsal:string,accumulated:object\}/);
    assert.match(boxscoreStructure, /players\[0\]\.accumulated=\{pts:number\}/);
    assert.match(boxscoreStructure, /visitor\.players\[0\]=\{uuid:string,name:string,dorsal:string,data:object\}/);
    assert.equal(boxscoreStructure.includes("Local One"), false);
    assert.equal(sentMessages.some(message => message.type === "LIVE_MATCH_SNAPSHOT"), true);
});

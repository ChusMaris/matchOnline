const PAGE_CAPTURE_CHANNEL = "__matchonline_federation_capture__";

let previousScores = { local: null, visit: null };
let importSettings = null;
let lastSnapshotSignature = null;
let lastStreamSignature = null;
let lastStreamScoreSignature = null;
let streamHookError = null;
let lastStreamUpdateAt = null;
let lastOriginalMarker = null;
let lastScoreboardData = null;
let lastDomScoreSubmittedSignature = null;
let lastBoxscoreStructureSignature = null;
let lastFoulDiagnosticSignature = null;
let captureActivityQueue = Promise.resolve();
const playerMetadataByUuid = new Map();
const playerStatsByUuid = new Map();

function extractMatchId() {
    const match = window.location.pathname.match(/\/(?:estadistica\/)?directe\/(\d+)(?:\/|$)/);
    return match?.[1] ?? null;
}

function getBoxscoreDiagnosticCounts(statsPayload) {
    const players = new Map();
    const isNumeric = value => typeof value === "number"
        ? Number.isFinite(value)
        : typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value));
    const numericStatValues = player => [
        player?.accumulated?.pts,
        player?.accumulated?.t2m,
        player?.accumulated?.t2a,
        player?.accumulated?.t3m,
        player?.accumulated?.t3a,
        player?.accumulated?.ftm,
        player?.accumulated?.fta,
        player?.accumulated?.fgm,
        player?.accumulated?.fga,
        player?.accumulated?.fc,
        player?.computed?.seconds,
        player?.data?.score,
        player?.data?.personal,
        player?.stats?.points,
        player?.stats?.fouls,
        player?.points,
        player?.score,
        player?.fouls,
        player?.personalFouls
    ].some(isNumeric);

    for (const entry of statsPayload.boxscore) {
        for (const side of ["local", "visitor"]) {
            const roster = entry?.[side]?.players;
            if (!Array.isArray(roster)) continue;
            roster.forEach((player, index) => {
                const uuid = typeof player?.uuid === "string" ? player.uuid.trim() : "";
                const name = typeof player?.name === "string" ? player.name.trim() : "";
                const dorsal = player?.dorsal === undefined || player?.dorsal === null
                    ? ""
                    : String(player.dorsal);
                const key = uuid || `${side}:${name}:${dorsal || index}`;
                players.set(key, Boolean(players.get(key) || numericStatValues(player)));
            });
        }
    }

    return {
        players: players.size,
        playersWithNumericStats: [...players.values()].filter(Boolean).length
    };
}

function describeBoxscoreStructure(statsPayload) {
    const firstPeriod = statsPayload.boxscore[0];
    const shapes = [];
    const describe = (path, value) => {
        if (!value || typeof value !== "object" || shapes.length >= 14) return;
        const fields = Object.entries(value).slice(0, 12).map(([key, fieldValue]) => {
            const type = Array.isArray(fieldValue) ? "array" : fieldValue === null ? "null" : typeof fieldValue;
            return `${key}:${type}`;
        });
        shapes.push(`${path}={${fields.join(",")}}`);
    };

    describe("boxscore[0]", firstPeriod);
    const samplePlayers = [];
    for (const side of ["local", "visitor"]) {
        const team = firstPeriod?.[side];
        describe(`boxscore[0].${side}`, team);
        const player = Array.isArray(team?.players) ? team.players[0] : null;
        const playerPath = `boxscore[0].${side}.players[0]`;
        describe(playerPath, player);
        if (player && typeof player === "object") samplePlayers.push([playerPath, player]);
    }

    for (const [playerPath, player] of samplePlayers) {
        for (const [key, value] of Object.entries(player)) {
            if (value && typeof value === "object" && !Array.isArray(value)) {
                describe(`${playerPath}.${key}`, value);
            } else if (Array.isArray(value) && value[0] && typeof value[0] === "object") {
                describe(`${playerPath}.${key}[0]`, value[0]);
            }
        }
    }

    return shapes.join("; ") || "estructura vacía";
}

const liveMatchId = extractMatchId();
let settingsKey = null;
let lastStreamDiagnosticSignature = null;

function enqueueLiveScoreUpdate(localScore, visitorScore, observedAt) {
    if (!importSettings?.active) return;
    browser.runtime.sendMessage({
        type: "LIVE_MATCH_SCORE",
        liveMatchId,
        sessionId: importSettings.sessionId,
        localScore,
        visitorScore,
        observedAt
    }).then(response => {
        if (!response?.ok) {
            throw new Error(response?.error || "No se pudo encolar la actualización del marcador.");
        }
    }).catch(error => {
        const message = error instanceof Error ? error.message : String(error);
        console.error("No se pudo encolar la actualización del marcador en la API.", error);
        void appendCaptureActivity(`Marcador API no encolado: ${message}.`)
            .catch(logError => console.error("No se pudo registrar el error del marcador API.", logError));
    });
}

function parseStreamPayload(value) {
    let payload = value;
    for (let depth = 0; depth < 3 && typeof payload === "string"; depth += 1) {
        try {
            payload = JSON.parse(payload);
        } catch {
            return null;
        }
    }
    return payload;
}

function findStreamValue(root, predicate) {
    const queue = [{ value: root, depth: 0 }];
    const seen = new WeakSet();
    while (queue.length) {
        const { value, depth } = queue.shift();
        if (typeof value === "string") {
            const parsed = parseStreamPayload(value);
            if (parsed !== null && parsed !== value) queue.push({ value: parsed, depth });
            continue;
        }
        if (!value || typeof value !== "object" || seen.has(value)) continue;
        seen.add(value);
        if (predicate(value)) return value;
        if (depth < 6) {
            for (const nested of Object.values(value)) {
                if (nested && (typeof nested === "object" || typeof nested === "string")) {
                    queue.push({ value: nested, depth: depth + 1 });
                }
            }
        }
    }
    return null;
}

function findStreamTeams(root) {
    const teamsContainer = findStreamValue(root, value =>
        Array.isArray(value.teams) && value.teams.length >= 2
    );
    return teamsContainer?.teams ?? null;
}

function findStreamHeader(root) {
    const payload = findStreamValue(root, value =>
        value.header?.localTeam?.name && value.header?.visitorTeam?.name
    );
    return payload?.header ?? null;
}

function numericScore(value) {
    if (typeof value !== "number" && typeof value !== "string") return null;
    if (typeof value === "string" && value.trim() === "") return null;
    const score = Number(value);
    return Number.isSafeInteger(score) && score >= 0 ? score : null;
}

function scorePairFromTeams(teams) {
    if (!Array.isArray(teams) || teams.length < 2) return null;
    const scoreFor = team => {
        if (Array.isArray(team?.periods)) {
            const scores = team.periods.map(period => numericScore(
                typeof period === "object" ? period.score ?? period.points ?? period.pts : period
            )).filter(score => score !== null);
            if (scores.length) return scores.reduce((total, score) => total + score, 0);
        }
        return numericScore(team?.score ?? team?.points ?? team?.pts ?? team?.accumulated?.pts);
    };
    const local = scoreFor(teams[0]);
    const visitor = scoreFor(teams[1]);
    return local === null || visitor === null ? null : { local, visitor };
}

function scorePairFromHeader(header) {
    const local = numericScore(header?.score?.local);
    const visitor = numericScore(header?.score?.visitor);
    return local !== null && visitor !== null
        ? { local, visitor }
        : null;
}

function firstPlayerText(...values) {
    for (const value of values) {
        if (typeof value === "string" && value.trim()) return value.trim();
        if (typeof value === "number" && Number.isFinite(value)) return String(value);
    }
    return "";
}

function firstNumericValue(...values) {
    for (const value of values) {
        if (typeof value !== "number" && typeof value !== "string") continue;
        if (typeof value === "string" && value.trim() === "") continue;
        const numeric = Number(value);
        if (Number.isFinite(numeric) && numeric >= 0) return numeric;
    }
    return null;
}

function playerPointsFromPayload(player) {
    return firstNumericValue(
        player?.accumulated?.pts,
        player?.data?.score,
        player?.stats?.points,
        player?.points,
        player?.score
    );
}

function playerFoulsFromPayload(player) {
    return firstNumericValue(
        player?.accumulated?.fc,
        player?.data?.personal,
        player?.stats?.fouls,
        player?.fouls,
        player?.personalFouls
    );
}

function hasNumericPlayerStats(player) {
    return playerPointsFromPayload(player) !== null
        || playerFoulsFromPayload(player) !== null
        || [
            player?.accumulated?.t2m,
            player?.accumulated?.t2a,
            player?.accumulated?.t3m,
            player?.accumulated?.t3a,
            player?.accumulated?.ftm,
            player?.accumulated?.fta,
            player?.accumulated?.fgm,
            player?.accumulated?.fga,
            player?.computed?.seconds
        ].some(value => firstNumericValue(value) !== null);
}

const PERSONAL_FOUL_EVENT_TYPES = new Map([
    ["P", { eventTypeId: 531, eventSubTypeId: 159 }],
    ["P1", { eventTypeId: 531, eventSubTypeId: 160 }],
    ["P2", { eventTypeId: 531, eventSubTypeId: 161 }]
]);

function isPersonalFoulEvent(event) {
    const definition = PERSONAL_FOUL_EVENT_TYPES.get(event?.eventTypeCode);
    if (!definition) return false;

    return (event?.eventTypeId == null || Number(event.eventTypeId) === definition.eventTypeId)
        && (event?.eventSubTypeId == null
            || Number(event.eventSubTypeId) === definition.eventSubTypeId);
}

function cachePlayerMetadataFromPlayByPlay(statsPayload, pbpPayload) {
    const playByPlay = Array.isArray(pbpPayload?.playByPlay) ? pbpPayload.playByPlay : [];
    playerStatsByUuid.clear();
    const seenEventUuids = new Set();
    let uniquePersonalFoulEvents = 0;
    let duplicatePersonalFoulEvents = 0;
    let previousLocalScore = 0;
    let previousVisitorScore = 0;
    const header = statsPayload?.header ?? {};
    const firstBoxscore = Array.isArray(statsPayload?.boxscore) ? statsPayload.boxscore[0] : null;
    const localTeamUuid = firstPlayerText(header.localTeam?.uuid, firstBoxscore?.local?.uuid);
    const visitorTeamUuid = firstPlayerText(header.visitorTeam?.uuid, firstBoxscore?.visitor?.uuid);

    for (const event of playByPlay) {
        const eventUuid = firstPlayerText(event?.eventUuid, event?.movementUuid, event?.id);
        if (eventUuid && seenEventUuids.has(eventUuid)) {
            if (isPersonalFoulEvent(event)) duplicatePersonalFoulEvents += 1;
            continue;
        }
        if (eventUuid) seenEventUuids.add(eventUuid);
        const isPersonalFoul = isPersonalFoulEvent(event);
        if (isPersonalFoul) uniquePersonalFoulEvents += 1;

        const uuid = firstPlayerText(event?.uuid, event?.playerUuid, event?.player?.uuid);
        const name = firstPlayerText(event?.actorName, event?.playerName, event?.player?.name);
        if (uuid && name) {
            const previous = playerMetadataByUuid.get(uuid) ?? {};
            const dorsal = firstPlayerText(event?.dorsal, event?.player?.dorsal, previous.dorsal);
            playerMetadataByUuid.set(uuid, { name, dorsal });
        }

        const localScore = numericScore(event?.localScore);
        const visitorScore = numericScore(event?.visitorScore);
        const localPoints = localScore === null ? 0 : Math.max(0, localScore - previousLocalScore);
        const visitorPoints = visitorScore === null ? 0 : Math.max(0, visitorScore - previousVisitorScore);
        if (uuid) {
            const eventTeamUuid = firstPlayerText(event?.teamUuid, event?.team?.uuid);
            const isLocal = eventTeamUuid && localTeamUuid
                ? eventTeamUuid === localTeamUuid
                : localPoints > 0 && visitorPoints === 0;
            const isVisitor = eventTeamUuid && visitorTeamUuid
                ? eventTeamUuid === visitorTeamUuid
                : visitorPoints > 0 && localPoints === 0;
            const points = isLocal ? localPoints : isVisitor ? visitorPoints : 0;
            const fouls = isPersonalFoul ? 1 : 0;

            if (points > 0 || fouls > 0) {
                const current = playerStatsByUuid.get(uuid) ?? { points: 0, fouls: 0 };
                playerStatsByUuid.set(uuid, {
                    points: current.points + points,
                    fouls: current.fouls + fouls
                });
            }
        }

        if (localScore !== null && visitorScore !== null) {
            previousLocalScore = localScore;
            previousVisitorScore = visitorScore;
        }
    }

    return {
        uniquePersonalFoulEvents,
        duplicatePersonalFoulEvents,
        playersWithFourOrMoreDerivedFouls: [...playerStatsByUuid.values()]
            .filter(stat => stat.fouls >= 4).length
    };
}

function mapScoreboardPlayer(player, previousPlayer = null) {
    const sourceUuid = firstPlayerText(player?.uuid, player?.playerUuid, player?.player?.uuid);
    const uuid = sourceUuid || previousPlayer?.uuid || "";
    const metadata = uuid ? playerMetadataByUuid.get(uuid) ?? {} : {};
    const derivedStats = uuid ? playerStatsByUuid.get(uuid) ?? {} : {};
    const name = firstPlayerText(
        player?.name,
        player?.playerName,
        player?.fullName,
        player?.player?.name,
        metadata.name,
        previousPlayer?.name
    );
    const dorsal = firstPlayerText(
        player?.dorsal,
        player?.number,
        player?.player?.dorsal,
        metadata.dorsal,
        previousPlayer?.dorsal
    );
    if (uuid && name) playerMetadataByUuid.set(uuid, { name, dorsal });

    return {
        ...(uuid ? { uuid } : {}),
        dorsal,
        name: name || "Desconocido",
        points: playerPointsFromPayload(player) ?? derivedStats.points ?? previousPlayer?.points ?? 0,
        fouls: playerFoulsFromPayload(player) ?? derivedStats.fouls ?? previousPlayer?.fouls ?? 0
    };
}

function rosterPlayerKey(player, fallbackKey) {
    const uuid = firstPlayerText(player?.uuid, player?.playerUuid, player?.player?.uuid);
    if (uuid) return `uuid:${uuid}`;
    const dorsal = firstPlayerText(player?.dorsal, player?.number, player?.player?.dorsal);
    if (dorsal) return `dorsal:${dorsal}`;
    const name = firstPlayerText(player?.name, player?.playerName, player?.fullName, player?.player?.name);
    return name ? `name:${name.toLocaleLowerCase()}` : fallbackKey;
}

function collectBoxscorePlayers(boxscore, side) {
    const playersByKey = new Map();
    for (const [periodIndex, entry] of boxscore.entries()) {
        const roster = entry?.[side]?.players;
        if (!Array.isArray(roster)) continue;

        for (const [playerIndex, player] of roster.entries()) {
            const key = rosterPlayerKey(player, `period:${periodIndex}:player:${playerIndex}`);
            const current = playersByKey.get(key) ?? {
                periodZero: null,
                latest: null,
                latestWithStats: null
            };
            if (Number(entry?.period) === 0) current.periodZero = player;
            current.latest = player;
            if (hasNumericPlayerStats(player)) current.latestWithStats = player;
            playersByKey.set(key, current);
        }
    }

    return [...playersByKey.values()].map(record =>
        record.periodZero && hasNumericPlayerStats(record.periodZero)
            ? record.periodZero
            : record.latestWithStats ?? record.periodZero ?? record.latest
    );
}

function getTeamUuid(statsPayload, side) {
    const headerUuid = statsPayload?.header?.[`${side}Team`]?.uuid;
    if (headerUuid) return firstPlayerText(headerUuid);
    for (const entry of statsPayload?.boxscore ?? []) {
        const uuid = firstPlayerText(entry?.[side]?.uuid);
        if (uuid) return uuid;
    }
    return "";
}

function collectPlayByPlayPlayers(pbpPayload, teamUuid) {
    if (!teamUuid || !Array.isArray(pbpPayload?.playByPlay)) return [];
    const playerEventTypes = new Set([
        "D1",
        "D2",
        "D3",
        "DI2",
        "F1",
        "IN",
        "OUT",
        ...PERSONAL_FOUL_EVENT_TYPES.keys()
    ]);
    const playersByUuid = new Map();
    for (const event of pbpPayload.playByPlay) {
        const uuid = firstPlayerText(event?.uuid, event?.playerUuid, event?.player?.uuid);
        const name = firstPlayerText(event?.actorName, event?.playerName, event?.player?.name);
        const eventTeamUuid = firstPlayerText(event?.teamUuid, event?.team?.uuid);
        if (!uuid || !name || eventTeamUuid !== teamUuid || !playerEventTypes.has(event?.eventTypeCode)) continue;
        playersByUuid.set(uuid, {
            uuid,
            name,
            dorsal: firstPlayerText(event?.dorsal, event?.player?.dorsal)
        });
    }
    return [...playersByUuid.values()];
}

function findPreviousScoreboardPlayer(players, sourcePlayer) {
    const uuid = firstPlayerText(sourcePlayer?.uuid, sourcePlayer?.playerUuid, sourcePlayer?.player?.uuid);
    if (uuid) {
        const byUuid = players.find(player => player.uuid === uuid);
        if (byUuid) return byUuid;
    }

    const dorsal = firstPlayerText(sourcePlayer?.dorsal, sourcePlayer?.number, sourcePlayer?.player?.dorsal);
    if (dorsal) {
        const byDorsal = players.find(player => player.dorsal === dorsal);
        if (byDorsal) return byDorsal;
    }

    const name = firstPlayerText(sourcePlayer?.name, sourcePlayer?.playerName, sourcePlayer?.fullName, sourcePlayer?.player?.name);
    return name
        ? players.find(player => player.name.toLocaleLowerCase() === name.toLocaleLowerCase()) ?? null
        : null;
}

function mergeScoreboardPlayers(previousPlayers, sourcePlayers) {
    const merged = Array.isArray(previousPlayers)
        ? previousPlayers.map(player => ({ ...player }))
        : [];
    if (!Array.isArray(sourcePlayers)) return merged;

    for (const sourcePlayer of sourcePlayers) {
        const previousIndex = merged.findIndex(player =>
            findPreviousScoreboardPlayer([player], sourcePlayer) !== null
        );
        const player = mapScoreboardPlayer(
            sourcePlayer,
            previousIndex >= 0 ? merged[previousIndex] : null
        );
        if (previousIndex >= 0) merged[previousIndex] = player;
        else merged.push(player);
    }
    return merged;
}

function parseScoreSignature(value) {
    const match = String(value ?? "").match(/^\s*(\d{1,3})\s*[-‐‑‒–—−]\s*(\d{1,3})\s*$/);
    return match ? { local: Number(match[1]), visitor: Number(match[2]) } : null;
}

function processMatchData(rawJson, receivedAt, sourceUrl, observedScore) {
    const payload = parseStreamPayload(rawJson);
    const teams = findStreamTeams(payload);
    const header = findStreamHeader(payload);
    const score = parseScoreSignature(observedScore)
        ?? scorePairFromTeams(teams)
        ?? scorePairFromHeader(header);
    if (!score || !Number.isSafeInteger(score.local) || !Number.isSafeInteger(score.visitor)
        || score.local < 0 || score.visitor < 0) {
        console.error("Error: El evento SSE no contiene un marcador reconocido.");
        return false;
    }

    const localTeam = teams?.[0];
    const visitTeam = teams?.[1];
    const finalLocalScore = score.local;
    const finalVisitScore = score.visitor;
    const localName = localTeam?.name || header?.localTeam?.name || lastScoreboardData?.localName;
    const visitName = visitTeam?.name || header?.visitorTeam?.name || lastScoreboardData?.visitName;

    const localPlayers = Array.isArray(localTeam?.players)
        ? mergeScoreboardPlayers(lastScoreboardData?.localPlayers, localTeam.players)
        : lastScoreboardData?.localPlayers ?? [];
    const visitPlayers = Array.isArray(visitTeam?.players)
        ? mergeScoreboardPlayers(lastScoreboardData?.visitPlayers, visitTeam.players)
        : lastScoreboardData?.visitPlayers ?? [];
    const streamSignature = JSON.stringify(teams ?? score);
    const streamChanged = streamSignature !== lastStreamSignature;
    const scoreSignature = `${finalLocalScore}-${finalVisitScore}`;
    const scoreChanged = scoreSignature !== lastStreamScoreSignature;
    const originalUpdateAt = Number.isFinite(Date.parse(receivedAt ?? ""))
        ? receivedAt
        : new Date().toISOString();
    const originalUpdateAtMs = Date.parse(originalUpdateAt);
    const markerIsTrusted = lastOriginalMarker?.source === "sse"
        || lastOriginalMarker?.source === "snapshot"
        || (lastOriginalMarker?.source === "dom" && lastOriginalMarker.hasTeamContext);
    const eventScoreDoesNotAdvanceMarker = markerIsTrusted
        && finalLocalScore <= lastOriginalMarker.localScore
        && finalVisitScore <= lastOriginalMarker.visitScore;
    if (markerIsTrusted && originalUpdateAtMs < Date.parse(lastOriginalMarker.at)
        && eventScoreDoesNotAdvanceMarker) {
        if (importSettings?.active) {
            void appendCaptureActivity(
                `Evento SSE atrasado ignorado: ${scoreSignature}; marcador vigente ${lastOriginalMarker.localScore}-${lastOriginalMarker.visitScore}.`,
                originalUpdateAt
            ).catch(error => console.error("No se pudo registrar el evento SSE atrasado.", error));
        }
        return true;
    }
    if (!lastOriginalMarker || originalUpdateAtMs >= Date.parse(lastOriginalMarker.at)
        || eventScoreDoesNotAdvanceMarker === false) {
        lastOriginalMarker = {
            localScore: finalLocalScore,
            visitScore: finalVisitScore,
            at: originalUpdateAt,
            source: "sse",
            hasTeamContext: true
        };
    }
    const teamToBlink = {
        local: previousScores.local === null || finalLocalScore > previousScores.local,
        visit: previousScores.visit === null || finalVisitScore > previousScores.visit
    };
    if (streamChanged) {
        lastStreamSignature = streamSignature;
        lastStreamUpdateAt = Math.max(lastStreamUpdateAt ?? 0, Date.parse(originalUpdateAt));
    }
    if (scoreChanged) {
        lastStreamScoreSignature = scoreSignature;
        if (importSettings?.active) {
            void appendCaptureActivity(`Marcador original actualizado (SSE): ${scoreSignature} (${sourceUrl || "origen desconocido"}).`, originalUpdateAt)
                .catch(error => console.error("No se pudo registrar el evento SSE.", error));
            enqueueLiveScoreUpdate(finalLocalScore, finalVisitScore, originalUpdateAt);
        }
    }

    if (localName && visitName) {
        lastScoreboardData = {
            localName,
            localPlayers,
            visitName,
            visitPlayers
        };
        injectScoreboard(
            localName,
            finalLocalScore,
            visitName,
            finalVisitScore,
            localPlayers,
            visitPlayers
        );
        triggerScoreBlink(teamToBlink);
        previousScores = { local: finalLocalScore, visit: finalVisitScore };
    }
    console.log(`[STREAM] Nuevo marcador: ${finalLocalScore} - ${finalVisitScore} (Jugadores actualizados)`);
    if (scoreChanged) {
        const extensionUpdatedAt = new Date().toISOString();
        const latencyMs = Date.parse(extensionUpdatedAt) - Date.parse(originalUpdateAt);
        console.info(`[MATCHONLINE_SYNC] Extension scoreboard updated: ${scoreSignature} at ${extensionUpdatedAt}; ${latencyMs}ms after original SSE.`);
        if (importSettings?.active) {
            void appendCaptureActivity(`Marcador de la extensión actualizado (SSE): ${scoreSignature} (${latencyMs} ms).`, extensionUpdatedAt)
                .catch(error => console.error("No se pudo registrar la actualización del marcador.", error));
        }
    }
    return true;
}

function renderCapturedScoreboard(statsPayload, requestStartedAt, capturedAt, pbpPayload) {
    const requestStartedAtMs = Date.parse(requestStartedAt ?? "");
    const snapshotIsStale = lastStreamUpdateAt !== null
        && (!Number.isFinite(requestStartedAtMs) || requestStartedAtMs < lastStreamUpdateAt);
    const header = statsPayload?.header;
    const localTeam = header?.localTeam;
    const visitTeam = header?.visitorTeam;
    const snapshotLocalScore = Number(header?.score?.local);
    const snapshotVisitScore = Number(header?.score?.visitor);
    if (!localTeam?.name || !visitTeam?.name
        || !Number.isFinite(snapshotLocalScore) || !Number.isFinite(snapshotVisitScore)) {
        return;
    }
    if (snapshotIsStale && lastScoreboardData) return;

    const originalMarkerAtMs = Date.parse(lastOriginalMarker?.at ?? "");
    const originalMarkerIsTrusted = lastOriginalMarker?.source === "sse"
        || lastOriginalMarker?.source === "snapshot"
        || (lastOriginalMarker?.source === "dom" && lastOriginalMarker.hasTeamContext);
    const snapshotScoreIsBehind = originalMarkerIsTrusted
        && (snapshotLocalScore < lastOriginalMarker.localScore
            || snapshotVisitScore < lastOriginalMarker.visitScore);
    const originalMarkerArrivedAfterRequest = lastOriginalMarker
        && (!Number.isFinite(requestStartedAtMs) || originalMarkerAtMs > requestStartedAtMs);
    const useOriginalMarker = Boolean(originalMarkerArrivedAfterRequest || snapshotScoreIsBehind);
    const localScore = useOriginalMarker ? lastOriginalMarker.localScore : snapshotLocalScore;
    const visitScore = useOriginalMarker ? lastOriginalMarker.visitScore : snapshotVisitScore;
    if (!useOriginalMarker && !snapshotIsStale) {
        lastOriginalMarker = {
            localScore: snapshotLocalScore,
            visitScore: snapshotVisitScore,
            at: Number.isFinite(Date.parse(capturedAt ?? ""))
                ? capturedAt
                : new Date().toISOString(),
            source: "snapshot",
            hasTeamContext: true
        };
    }

    const foulDiagnostics = cachePlayerMetadataFromPlayByPlay(statsPayload, pbpPayload);
    const boxscore = Array.isArray(statsPayload.boxscore) ? statsPayload.boxscore : [];
    const localRoster = collectBoxscorePlayers(boxscore, "local");
    const visitorRoster = collectBoxscorePlayers(boxscore, "visitor");
    const localTeamUuid = getTeamUuid(statsPayload, "local");
    const visitorTeamUuid = getTeamUuid(statsPayload, "visitor");
    const localPlayers = mergeScoreboardPlayers(
        lastScoreboardData?.localPlayers,
        [...localRoster, ...collectPlayByPlayPlayers(pbpPayload, localTeamUuid)]
    );
    const visitPlayers = mergeScoreboardPlayers(
        lastScoreboardData?.visitPlayers,
        [...visitorRoster, ...collectPlayByPlayPlayers(pbpPayload, visitorTeamUuid)]
    );
    lastScoreboardData = {
        localName: localTeam.name,
        localPlayers,
        visitName: visitTeam.name,
        visitPlayers
    };

    const boxscorePlayersWithFourOrMoreFouls = [...localRoster, ...visitorRoster]
        .filter(player => (playerFoulsFromPayload(player) ?? 0) >= 4).length;
    const foulDiagnostic = [
        foulDiagnostics.uniquePersonalFoulEvents,
        foulDiagnostics.duplicatePersonalFoulEvents,
        foulDiagnostics.playersWithFourOrMoreDerivedFouls,
        boxscorePlayersWithFourOrMoreFouls
    ].join(":");
    if (foulDiagnostic !== lastFoulDiagnosticSignature) {
        lastFoulDiagnosticSignature = foulDiagnostic;
        if (foulDiagnostics.duplicatePersonalFoulEvents > 0
            || foulDiagnostics.playersWithFourOrMoreDerivedFouls > 0
            || boxscorePlayersWithFourOrMoreFouls > 0) {
            const message = `Diagnóstico de faltas: ${foulDiagnostics.uniquePersonalFoulEvents} eventos personales P/P1/P2 únicos; ${foulDiagnostics.duplicatePersonalFoulEvents} duplicados ignorados; ${foulDiagnostics.playersWithFourOrMoreDerivedFouls} jugadores PBP y ${boxscorePlayersWithFourOrMoreFouls} del boxscore con 4+ faltas.`;
            console.info(`[MATCHONLINE_STATS] ${message}`);
            if (importSettings?.active) {
                void appendCaptureActivity(message, capturedAt)
                    .catch(error => console.error("No se pudo registrar el diagnóstico de faltas.", error));
            }
        }
    }

    injectScoreboard(
        localTeam.name,
        localScore,
        visitTeam.name,
        visitScore,
        localPlayers,
        visitPlayers
    );
    previousScores = { local: localScore, visit: visitScore };
    lastStreamScoreSignature = `${localScore}-${visitScore}`;
    const extensionUpdatedAt = new Date().toISOString();
    const captureAt = Number.isFinite(Date.parse(capturedAt ?? "")) ? capturedAt : null;
    const latencyMs = captureAt === null ? null : Date.parse(extensionUpdatedAt) - Date.parse(captureAt);
    console.info(`[MATCHONLINE_SYNC] Extension scoreboard updated from page snapshot: ${localScore}-${visitScore} at ${extensionUpdatedAt}; capture latency=${latencyMs ?? "unknown"}ms.`);
    if (importSettings?.active) {
        void appendCaptureActivity(
            `Marcador de la extensión actualizado (snapshot): ${localScore}-${visitScore} (${latencyMs ?? "?"} ms).`,
            extensionUpdatedAt
        ).catch(error => console.error("No se pudo registrar la actualización del marcador.", error));
    }
}

function processOriginalDomScore(data) {
    const localScore = Number(data?.localScore);
    const visitScore = Number(data?.visitorScore);
    if (!Number.isInteger(localScore) || !Number.isInteger(visitScore)
        || localScore < 0 || visitScore < 0) return;

    const detectedAt = Number.isFinite(Date.parse(data.detectedAt ?? ""))
        ? data.detectedAt
        : new Date().toISOString();
    const detectedAtMs = Date.parse(detectedAt);
    lastStreamUpdateAt = Math.max(lastStreamUpdateAt ?? 0, detectedAtMs);
    const scoreSignature = `${localScore}-${visitScore}`;
    if (!lastOriginalMarker || detectedAtMs >= Date.parse(lastOriginalMarker.at)) {
        lastOriginalMarker = {
            localScore,
            visitScore,
            at: detectedAt,
            source: "dom",
            hasTeamContext: Boolean(data.hasTeamContext)
        };
    }
    const scoreChanged = scoreSignature !== lastStreamScoreSignature;
    const shouldSubmitVerifiedScore = Boolean(data.hasTeamContext)
        && scoreSignature !== lastDomScoreSubmittedSignature;
    if (!scoreChanged && !shouldSubmitVerifiedScore) return;
    if (scoreChanged) lastStreamScoreSignature = scoreSignature;

    if (importSettings?.active && scoreChanged) {
        const context = data.hasTeamContext ? "equipos verificados" : "equipos no verificados";
        void appendCaptureActivity(`Marcador original actualizado (DOM, ${context}): ${scoreSignature} (${data.sourceUrl || "documento desconocido"}).`, detectedAt)
            .catch(error => console.error("No se pudo registrar la actualización DOM del marcador.", error));
    }
    if (importSettings?.active && shouldSubmitVerifiedScore) {
        lastDomScoreSubmittedSignature = scoreSignature;
        void appendCaptureActivity(`Marcador DOM verificado para la API: ${scoreSignature}.`, detectedAt)
            .catch(error => console.error("No se pudo registrar la verificación DOM del marcador.", error));
        enqueueLiveScoreUpdate(localScore, visitScore, detectedAt);
    }

    if (!lastScoreboardData) {
        console.info(`[MATCHONLINE_SYNC] Original marker DOM changed: ${scoreSignature}; waiting for scoreboard data.`);
        return;
    }

    const teamToBlink = {
        local: previousScores.local === null || localScore > previousScores.local,
        visit: previousScores.visit === null || visitScore > previousScores.visit
    };
    injectScoreboard(
        lastScoreboardData.localName,
        localScore,
        lastScoreboardData.visitName,
        visitScore,
        lastScoreboardData.localPlayers,
        lastScoreboardData.visitPlayers
    );
    triggerScoreBlink(teamToBlink);
    previousScores = { local: localScore, visit: visitScore };

    const extensionUpdatedAt = new Date().toISOString();
    const latencyMs = Date.parse(extensionUpdatedAt) - detectedAtMs;
    console.info(`[MATCHONLINE_SYNC] Extension scoreboard updated from original DOM: ${scoreSignature} at ${extensionUpdatedAt}; ${latencyMs}ms after page update.`);
    if (importSettings?.active) {
        void appendCaptureActivity(
            `Marcador de la extensión actualizado (DOM): ${scoreSignature} (${latencyMs} ms).`,
            extensionUpdatedAt
        ).catch(error => console.error("No se pudo registrar la actualización DOM del marcador.", error));
    }
}

async function readImportSettings() {
    if (!settingsKey) return null;
    const result = await browser.storage.local.get(settingsKey);
    return result[settingsKey] ?? null;
}

async function updateStoredStatus(patch) {
    if (!settingsKey) return;
    const current = await readImportSettings();
    if (!current) return;
    const next = { ...current, ...patch };
    if (!current.active && patch.status) {
        next.status = "inactive";
    }
    if (patch.lastSuccessfulAt && !current.active) {
        next.status = "inactive";
    }
    await browser.storage.local.set({ [settingsKey]: next });
}

function appendCaptureActivity(message, at = new Date().toISOString()) {
    const write = captureActivityQueue.then(async () => {
        if (!settingsKey) return;
        const current = await readImportSettings();
        if (!current?.active) return;
        const activityLog = Array.isArray(current.activityLog) ? current.activityLog : [];
        await browser.storage.local.set({
            [settingsKey]: {
                ...current,
                activityLog: [...activityLog, { at, message }]
            }
        });
    });
    captureActivityQueue = write.catch(error => {
        console.error("No se pudo guardar la actividad de captura.", error);
    });
    return write;
}

function requestCapturedPayloads() {
    window.postMessage({
        channel: PAGE_CAPTURE_CHANNEL,
        type: "GET_PAYLOADS"
    }, window.location.origin);
}

function handleCapturedPayloads(payloads, captureDetails = {}) {
    const statsPayload = payloads?.statsPayload;
    const pbpPayload = payloads?.pbpPayload;
    if (statsPayload?.header) {
        renderCapturedScoreboard(
            statsPayload,
            captureDetails.requestStartedAt ?? payloads?.requestStartedAt,
            captureDetails.capturedAt ?? payloads?.capturedAt,
            pbpPayload
        );
    }
    if (captureDetails.fresh && importSettings?.active) {
        const source = captureDetails.sourcePath || payloads?.sourcePath || "origen desconocido";
        void appendCaptureActivity(`Datos recibidos de la web: ${source}.`, captureDetails.capturedAt ?? payloads?.capturedAt)
            .catch(error => console.error("No se pudo registrar la respuesta de la web.", error));
    }
    if (!importSettings?.active) return;
    if (!statsPayload?.header || !Array.isArray(statsPayload.boxscore)
        || !Array.isArray(pbpPayload?.playByPlay)) {
        return;
    }

    const requestStartedAt = captureDetails.requestStartedAt ?? payloads?.requestStartedAt;
    const requestStartedAtMs = Date.parse(requestStartedAt ?? "");
    const snapshotPredatesLatestScore = lastStreamUpdateAt !== null
        && (!Number.isFinite(requestStartedAtMs) || requestStartedAtMs < lastStreamUpdateAt);
    if (snapshotPredatesLatestScore) {
        void appendCaptureActivity(
            "Snapshot completo anterior al último SSE; se conserva el marcador más reciente y se envía para iniciar la importación."
        )
            .catch(error => console.error("No se pudo registrar el snapshot atrasado.", error));
    }

    const liveScoreIsTrusted = lastOriginalMarker?.source === "sse"
        || lastOriginalMarker?.source === "snapshot"
        || (lastOriginalMarker?.source === "dom" && lastOriginalMarker.hasTeamContext);
    const snapshotScore = statsPayload.header.score ?? {};
    const snapshotLocalScore = Number(snapshotScore.local);
    const snapshotVisitScore = Number(snapshotScore.visitor);
    let submittedStatsPayload = statsPayload;
    if (liveScoreIsTrusted
        && (!Number.isFinite(snapshotLocalScore)
            || !Number.isFinite(snapshotVisitScore)
            || snapshotLocalScore < lastOriginalMarker.localScore
            || snapshotVisitScore < lastOriginalMarker.visitScore)) {
        const preservedLocalScore = Number.isFinite(snapshotLocalScore)
            ? Math.max(snapshotLocalScore, lastOriginalMarker.localScore)
            : lastOriginalMarker.localScore;
        const preservedVisitScore = Number.isFinite(snapshotVisitScore)
            ? Math.max(snapshotVisitScore, lastOriginalMarker.visitScore)
            : lastOriginalMarker.visitScore;
        submittedStatsPayload = {
            ...statsPayload,
            header: {
                ...statsPayload.header,
                score: {
                    ...snapshotScore,
                    local: preservedLocalScore,
                    visitor: preservedVisitScore
                }
            }
        };
        void appendCaptureActivity(
            `Snapshot de estadísticas atrasado; se conserva el marcador no regresivo ${preservedLocalScore}-${preservedVisitScore}.`
        ).catch(error => console.error("No se pudo registrar la corrección del snapshot.", error));
    }

    const submittedSnapshot = { statsPayload: submittedStatsPayload, pbpPayload };
    const signature = JSON.stringify(submittedSnapshot);
    if (signature === lastSnapshotSignature) return;
    lastSnapshotSignature = signature;
    const boxscoreDiagnostics = getBoxscoreDiagnosticCounts(statsPayload);
    void appendCaptureActivity(
        `Snapshot capturado: ${statsPayload.boxscore.length} periodos; ${boxscoreDiagnostics.players} jugadores boxscore, ${boxscoreDiagnostics.playersWithNumericStats} con estadísticas numéricas; ${pbpPayload.playByPlay.length} eventos PBP.`,
        captureDetails.capturedAt ?? payloads?.capturedAt
    ).catch(error => console.error("No se pudo registrar el diagnóstico del snapshot.", error));
    const boxscoreStructure = describeBoxscoreStructure(statsPayload);
    if (boxscoreStructure !== lastBoxscoreStructureSignature) {
        lastBoxscoreStructureSignature = boxscoreStructure;
        void appendCaptureActivity(
            `Estructura boxscore (claves/tipos, sin valores): ${boxscoreStructure}.`,
            captureDetails.capturedAt ?? payloads?.capturedAt
        ).catch(error => console.error("No se pudo registrar la estructura del boxscore.", error));
    }
    browser.runtime.sendMessage({
        type: "LIVE_MATCH_SNAPSHOT",
        liveMatchId,
        sessionId: importSettings.sessionId,
        capturedAt: captureDetails.capturedAt ?? payloads?.capturedAt,
        requestStartedAt,
        sourcePath: captureDetails.sourcePath ?? payloads?.sourcePath,
        snapshot: submittedSnapshot
    }).then(response => {
        if (!response?.ok) {
            return updateStoredStatus({ status: "failed", error: response?.error || "No se pudo encolar el snapshot." });
        }
    }).catch(error => updateStoredStatus({
        status: "failed",
        error: error instanceof Error ? error.message : String(error)
    }));
}

window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== window.location.origin
        || event.data?.channel !== PAGE_CAPTURE_CHANNEL) return;
    if (event.data.type === "PAGE_REFRESH_STARTED" && importSettings?.active) {
        const source = event.data.sourcePath || "origen desconocido";
        void appendCaptureActivity(`La web inicia actualización: ${source}.`, event.data.at)
            .catch(error => console.error("No se pudo registrar el inicio de actualización.", error));
    }
    if (event.data.type === "PAYLOADS") {
        try {
            handleCapturedPayloads(event.data.payloads, event.data);
        } catch (error) {
            console.error("Error al procesar el snapshot capturado.", error);
            if (importSettings?.active) {
                void updateStoredStatus({
                    status: "failed",
                    error: error instanceof Error ? error.message : String(error)
                });
            }
        }
    }
    if (event.data.type === "STREAM_EVENT") {
        try {
            const payload = parseStreamPayload(event.data.data);
            const processed = processMatchData(
                payload,
                event.data.receivedAt,
                event.data.sourceUrl,
                event.data.score
            );
            if (!processed && importSettings?.active) {
                const diagnostic = event.data.scoreDiagnostic || "estructura desconocida";
                if (diagnostic !== lastStreamDiagnosticSignature) {
                    lastStreamDiagnosticSignature = diagnostic;
                    void appendCaptureActivity(`SSE recibido sin marcador interpretable: ${diagnostic}.`, event.data.receivedAt)
                        .catch(error => console.error("No se pudo registrar la estructura SSE.", error));
                }
            }
        } catch (error) {
            console.error("Error al parsear o procesar datos del stream:", error);
        }
    }
    if (event.data.type === "DOM_SCORE") {
        try {
            processOriginalDomScore(event.data);
        } catch (error) {
            console.error("Error al procesar el cambio del marcador original en el DOM.", error);
        }
    }
    if (event.data.type === "DOM_SCORE_DIAGNOSTIC") {
        const message = event.data.message || "No se pudo localizar el marcador original en el DOM.";
        console.info(`[MATCHONLINE_SYNC] ${message}`);
        if (importSettings?.active) {
            void appendCaptureActivity(`Diagnóstico marcador DOM: ${message}`)
                .catch(error => console.error("No se pudo registrar el diagnóstico del marcador DOM.", error));
        }
    }
    if (event.data.type === "STREAM_HOOK_STATUS" && importSettings?.active) {
        const source = event.data.sourceUrl || "sin conexión coincidente";
        const transport = event.data.transport ? ` (${event.data.transport})` : "";
        const lastEvent = event.data.lastEventAt
            ? `último evento ${event.data.lastEventAt} (${event.data.lastScore ?? "marcador no parseado"})`
            : "sin eventos recibidos";
        const scoreDiagnostic = event.data.lastScore === null && event.data.lastScoreDiagnostic
            ? `; estructura ${event.data.lastScoreDiagnostic}`
            : "";
        const status = event.data.observed
            ? `SSE observado${transport}: ${source}; ${event.data.eventsReceived ?? 0} eventos, ${lastEvent}${scoreDiagnostic}.`
            : "SSE de la página aún no observado; esperando su registro.";
        void appendCaptureActivity(status)
            .catch(error => console.error("No se pudo registrar el estado SSE.", error));
    }
    if (event.data.type === "STREAM_HOOK_ERROR") {
        streamHookError = event.data.error || "No se pudo observar el stream SSE de la página.";
        if (importSettings?.active) {
            void updateStoredStatus({ status: "failed", error: streamHookError });
        }
    }
    if (event.data.type === "CAPTURE_ERROR" && importSettings?.active) {
        void updateStoredStatus({ status: "failed", error: event.data.error });
    }
});

browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || !settingsKey || !changes[settingsKey]) return;
    const previous = importSettings;
    importSettings = changes[settingsKey].newValue ?? null;
    if (!previous?.active && importSettings?.active) {
        lastSnapshotSignature = null;
        lastDomScoreSubmittedSignature = null;
        lastStreamDiagnosticSignature = null;
        void appendCaptureActivity("Importación iniciada; esperando la actualización de datos de la web.")
            .catch(error => console.error("No se pudo registrar el inicio de importación.", error));
        requestCapturedPayloads();
    }
});

async function initializeLiveUpdates() {
    try {
        const context = await browser.runtime.sendMessage({ type: "LIVE_IMPORT_CONTEXT" });
        if (!context?.ok) throw new Error(context?.error || "No se pudo identificar la sesión de importación.");
        settingsKey = context.storageKey;
        importSettings = await readImportSettings();
        if (!importSettings) importSettings = context.state ?? null;
    } catch (error) {
        console.error("No se pudo leer la configuración de importación.", error);
    }
    requestCapturedPayloads();
}

(() => {
    const channel = '__matchonline_federation_capture__';
    if (window[channel]) return;

    const captured = {
        statsPayload: null,
        pbpPayload: null,
        streamHookError: null,
        sourcePath: null,
        capturedAt: null,
        statsRequestStartedAt: null,
        pbpRequestStartedAt: null,
        requestStartedAt: null,
        streamObserved: false,
        streamSourceUrl: null,
        streamTransport: null,
        streamEventsReceived: 0,
        streamLastEventAt: null,
        streamLastScore: null,
        streamLastScoreDiagnostic: null
    };
    window[channel] = captured;
    const directMatchId = window.location.pathname.match(/\/(?:estadistica\/)?directe\/(\d+)(?:\/|$)/)?.[1];
    const directMatchEventName = directMatchId ? `fcbq-${directMatchId}` : null;
    let latestStreamEvent = null;
    let lastOriginalScore = null;
    let lastDomScore = null;
    let lastDomScoreHadTeamContext = false;
    let domScoreDiagnosticLogged = false;
    let domScoreObservedAt = null;
    let observeScoreDocument = () => {};
    let observeScoreFrames = () => {};
    const observedScoreDocuments = new Set();
    const observedScoreFrames = new WeakSet();

    const normalizeText = value => String(value ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

    const findOriginalDomScore = () => {
        const localName = captured.statsPayload?.header?.localTeam?.name;
        const visitorName = captured.statsPayload?.header?.visitorTeam?.name;
        if (!window.document?.body) return null;

        const normalizedLocalName = normalizeText(localName);
        const normalizedVisitorName = normalizeText(visitorName);
        const candidates = [];
        for (const document of observedScoreDocuments) {
            if (!document.body) continue;
            for (const element of document.querySelectorAll('body *')) {
                if (element.id === 'basquet-catala-scoreboard-container'
                    || element.closest?.('#basquet-catala-scoreboard-container, #matchonline-live-import')) continue;
                const scoreMatch = element.textContent?.trim().match(/^\s*(\d{1,3})\s*[-‐‑‒–—−]\s*(\d{1,3})\s*$/);
                if (!scoreMatch || Array.from(element.children).some(child =>
                    /^\s*\d{1,3}\s*[-‐‑‒–—−]\s*\d{1,3}\s*$/.test(child.textContent ?? '')
                )) continue;

                const style = (element.ownerDocument.defaultView ?? window).getComputedStyle(element);
                if (style.display === 'none' || style.visibility === 'hidden'
                    || Number(style.opacity) === 0 || element.getClientRects().length === 0) continue;

                let region = element.parentElement;
                let regionText = '';
                while (region && localName && visitorName) {
                    const text = normalizeText(region.textContent);
                    const localIndex = text.indexOf(normalizedLocalName);
                    const visitorIndex = text.indexOf(normalizedVisitorName);
                    if (localIndex !== -1 && visitorIndex > localIndex) {
                        regionText = text;
                        break;
                    }
                    region = region.parentElement;
                }

                candidates.push({
                    localScore: Number(scoreMatch[1]),
                    visitorScore: Number(scoreMatch[2]),
                    fontSize: Number.parseFloat(style.fontSize) || 0,
                    regionLength: regionText.length,
                    hasTeamContext: Boolean(regionText),
                    sourceUrl: document.location?.href ?? window.location.href
                });
            }
        }

        const contextualCandidates = candidates.filter(candidate => candidate.hasTeamContext);
        const largeVisibleCandidates = candidates.filter(candidate => candidate.fontSize >= 20);
        const rankedCandidates = contextualCandidates.length
            ? contextualCandidates
            : largeVisibleCandidates;
        rankedCandidates.sort((left, right) =>
            right.fontSize - left.fontSize || left.regionLength - right.regionLength
        );
        return rankedCandidates[0] ?? null;
    };

    const scanOriginalDomScore = () => {
        const detectedAt = domScoreObservedAt ?? new Date().toISOString();
        domScoreObservedAt = null;
        const score = findOriginalDomScore();
        if (!score) {
            if (!domScoreDiagnosticLogged && captured.statsPayload) {
                domScoreDiagnosticLogged = true;
                window.postMessage({
                    channel,
                    type: 'DOM_SCORE_DIAGNOSTIC',
                    message: `No se encontró un marcador visible en el documento ni en sus marcos accesibles (${observedScoreDocuments.size} documentos examinados).`
                }, window.location.origin);
            }
            return;
        }
        domScoreDiagnosticLogged = false;
        const signature = `${score.localScore}-${score.visitorScore}`;
        if (signature === lastDomScore && score.hasTeamContext === lastDomScoreHadTeamContext) return;
        lastDomScore = signature;
        lastDomScoreHadTeamContext = score.hasTeamContext;
        console.info(`[MATCHONLINE_SYNC] Original marker DOM changed: ${signature} at ${detectedAt}; contextual=${score.hasTeamContext}; source=${score.sourceUrl}`);
        window.postMessage({
            channel,
            type: 'DOM_SCORE',
            localScore: score.localScore,
            visitorScore: score.visitorScore,
            hasTeamContext: score.hasTeamContext,
            sourceUrl: score.sourceUrl,
            detectedAt
        }, window.location.origin);
    };

    const scheduleOriginalDomScoreScan = () => {
        domScoreObservedAt = new Date().toISOString();
        observeScoreDocument(window.document);
        observeScoreFrames(window.document);
        scanOriginalDomScore();
    };

    if (directMatchId && typeof window.MutationObserver === 'function' && window.document) {
        observeScoreDocument = document => {
            if (!document?.body || observedScoreDocuments.has(document)) return;
            observedScoreDocuments.add(document);
            const scoreboardObserver = new window.MutationObserver(scheduleOriginalDomScoreScan);
            scoreboardObserver.observe(document, {
                childList: true,
                characterData: true,
                subtree: true
            });
            observeScoreFrames(document);
        };
        observeScoreFrames = document => {
            for (const frame of document?.querySelectorAll?.('iframe') ?? []) {
                if (observedScoreFrames.has(frame)) continue;
                observedScoreFrames.add(frame);
                const attachFrameDocument = () => {
                    try {
                        observeScoreDocument(frame.contentDocument);
                    } catch {
                        return;
                    }
                    scheduleOriginalDomScoreScan();
                };
                frame.addEventListener('load', attachFrameDocument);
                attachFrameDocument();
            }
        };
        observeScoreFrames(window.document);
        observeScoreDocument(window.document);
        window.addEventListener('DOMContentLoaded', scheduleOriginalDomScoreScan, { once: true });
        scheduleOriginalDomScoreScan();
    }

    const parseStreamPayload = value => {
        let payload = value;
        for (let depth = 0; depth < 3 && typeof payload === 'string'; depth += 1) {
            try {
                payload = JSON.parse(payload);
            } catch {
                return null;
            }
        }
        return payload;
    };

    const numericScore = value => {
        if (typeof value !== 'number' && typeof value !== 'string') return null;
        if (typeof value === 'string' && value.trim() === '') return null;
        const score = Number(value);
        return Number.isSafeInteger(score) && score >= 0 ? score : null;
    };

    const scorePair = value => {
        if (!value || typeof value !== 'object') return null;
        if (Array.isArray(value) && value.length >= 2) {
            const local = numericScore(value[0]);
            const visitor = numericScore(value[1]);
            return local === null || visitor === null ? null : { local, visitor };
        }
        const local = numericScore(
            value.local ?? value.localScore ?? value.home ?? value.homeScore
            ?? value.localPoints ?? value.homePoints ?? value.local_points ?? value.home_points
        );
        const visitor = numericScore(
            value.visitor ?? value.visitorScore ?? value.away ?? value.awayScore
            ?? value.visitorPoints ?? value.awayPoints ?? value.visitor_points ?? value.away_points
        );
        return local === null || visitor === null ? null : { local, visitor };
    };

    const scorePairFromText = value => {
        if (typeof value !== 'string') return null;
        const match = value.match(/^\s*(\d{1,3})\s*[-‐‑‒–—−]\s*(\d{1,3})\s*$/);
        return match
            ? { local: Number(match[1]), visitor: Number(match[2]) }
            : null;
    };

    const scoreForTeam = team => {
        if (!team || typeof team !== 'object') return null;
        const periods = Array.isArray(team.periods) ? team.periods : Object.values(team.periods ?? {});
        if (periods.length) {
            const scores = periods.map(period => numericScore(
                typeof period === 'object'
                    ? period.score ?? period.points ?? period.pts
                    : period
            )).filter(score => score !== null);
            if (scores.length) return scores.reduce((total, score) => total + score, 0);
        }
        return numericScore(
            team.score ?? team.points ?? team.pts ?? team.finalScore
            ?? team.accumulated?.pts ?? team.totals?.points ?? team.stats?.points
        );
    };

    const scoreFromTeams = teams => {
        if (!Array.isArray(teams) || teams.length < 2) return null;
        const local = scoreForTeam(teams[0]);
        const visitor = scoreForTeam(teams[1]);
        return local === null || visitor === null ? null : { local, visitor };
    };

    const scoreFromStreamEvent = value => {
        const directScore = scorePairFromText(value);
        if (directScore) return `${directScore.local}-${directScore.visitor}`;
        const root = parseStreamPayload(value);
        if (root === null) return null;
        if (typeof root === 'string') {
            const parsedScore = scorePairFromText(root);
            return parsedScore ? `${parsedScore.local}-${parsedScore.visitor}` : null;
        }
        const queue = [{ value: root, depth: 0 }];
        const seen = new WeakSet();

        while (queue.length) {
            const { value: current, depth } = queue.shift();
            if (typeof current === 'string') {
                const nested = parseStreamPayload(current);
                if (nested !== null && nested !== current) queue.push({ value: nested, depth });
                continue;
            }
            if (!current || typeof current !== 'object' || seen.has(current)) continue;
            seen.add(current);

            if (Array.isArray(current)) {
                const pair = scoreFromTeams(current);
                if (pair) return `${pair.local}-${pair.visitor}`;
                if (depth < 6) {
                    for (const nested of current) queue.push({ value: nested, depth: depth + 1 });
                }
                continue;
            }

            const directPair = scorePair(current.header?.score)
                ?? scorePair(current.score)
                ?? scorePairFromText(current.score)
                ?? scorePair(current.result?.score)
                ?? scorePairFromText(current.result?.score)
                ?? scorePair(current)
                ?? scoreFromTeams(current.teams)
                ?? scoreFromTeams([current.localTeam ?? current.homeTeam, current.visitorTeam ?? current.awayTeam]);
            if (directPair) return `${directPair.local}-${directPair.visitor}`;
            if (depth < 6) {
                for (const nested of Object.values(current)) {
                    if (nested && (typeof nested === 'object' || typeof nested === 'string')) {
                        queue.push({ value: nested, depth: depth + 1 });
                    }
                }
            }
        }
        return null;
    };

    const describeStreamPayload = value => {
        const root = parseStreamPayload(value);
        if (root === null) return `JSON no válido; longitud=${String(value ?? '').length}`;
        if (typeof root !== 'object') return `tipo=${typeof root}`;
        const paths = [];
        const queue = [{ value: root, path: '$', depth: 0 }];
        const seen = new WeakSet();
        while (queue.length && paths.length < 12) {
            const { value: current, path, depth } = queue.shift();
            if (!current || typeof current !== 'object' || seen.has(current)) continue;
            seen.add(current);
            if (Array.isArray(current)) {
                paths.push(`${path}=array(${current.length})`);
                if (depth < 2 && current[0] && typeof current[0] === 'object') {
                    queue.push({ value: current[0], path: `${path}[0]`, depth: depth + 1 });
                }
                continue;
            }
            const keys = Object.keys(current).slice(0, 10);
            paths.push(`${path}={${keys.join(',')}}`);
            if (depth < 2) {
                for (const key of keys) {
                    const nested = current[key];
                    if (nested && typeof nested === 'object') {
                        queue.push({ value: nested, path: `${path}.${key}`, depth: depth + 1 });
                    }
                }
            }
        }
        return paths.join('; ') || 'estructura vacía';
    };

    const forwardStreamEvent = (event, eventName) => {
        const receivedAt = new Date().toISOString();
        const score = scoreFromStreamEvent(event.data);
        const scoreDiagnostic = score === null ? describeStreamPayload(event.data) : null;
        const streamEvent = {
            data: event.data,
            receivedAt,
            eventName,
            score,
            scoreDiagnostic,
            sourceUrl: captured.streamSourceUrl
        };
        latestStreamEvent = streamEvent;
        captured.streamEventsReceived += 1;
        captured.streamLastEventAt = receivedAt;
        captured.streamLastScore = score;
        captured.streamLastScoreDiagnostic = scoreDiagnostic;
        if (score !== null && score !== lastOriginalScore) {
            lastOriginalScore = score;
            console.info(`[MATCHONLINE_SYNC] Original marker SSE changed: ${score} at ${receivedAt}`);
        }
        captureCompleteStreamSnapshot(event.data, receivedAt);
        window.postMessage({
            channel,
            type: 'STREAM_EVENT',
            ...streamEvent
        }, window.location.origin);
    };

    const reportStreamObserved = (sourceUrl, transport) => {
        const source = String(sourceUrl ?? '');
        const changedSource = !captured.streamObserved || source !== captured.streamSourceUrl;
        captured.streamObserved = true;
        captured.streamSourceUrl = source;
        captured.streamTransport = transport;
        if (!changedSource) return;

        console.info(`[MATCHONLINE_SYNC] Observing original SSE via ${transport}: ${source}`);
        window.postMessage({
            channel,
            type: 'STREAM_HOOK_STATUS',
            observed: true,
            sourceUrl: source,
            transport,
            eventsReceived: captured.streamEventsReceived,
            lastEventAt: captured.streamLastEventAt,
            lastScore: captured.streamLastScore,
            lastScoreDiagnostic: captured.streamLastScoreDiagnostic
        }, window.location.origin);
    };

    const parseSseLine = (state, line) => {
        if (line === '') {
            if (state.dataLines.length && state.eventName === directMatchEventName) {
                forwardStreamEvent({ data: state.dataLines.join('\n') }, state.eventName);
            }
            state.eventName = '';
            state.dataLines = [];
            return;
        }
        if (line.startsWith(':')) return;

        const separator = line.indexOf(':');
        const field = separator < 0 ? line : line.slice(0, separator);
        let value = separator < 0 ? '' : line.slice(separator + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'event') state.eventName = value;
        if (field === 'data') state.dataLines.push(value);
    };

    const createSseParserState = () => ({
        readOffset: 0,
        pendingText: '',
        eventName: '',
        dataLines: []
    });

    const consumeSseText = (state, text) => {
        state.pendingText += text;
        let lineEnd = state.pendingText.indexOf('\n');
        while (lineEnd !== -1) {
            let line = state.pendingText.slice(0, lineEnd);
            state.pendingText = state.pendingText.slice(lineEnd + 1);
            if (line.endsWith('\r')) line = line.slice(0, -1);
            parseSseLine(state, line);
            lineEnd = state.pendingText.indexOf('\n');
        }
    };

    const consumeSseResponse = (xhr, state) => {
        let responseText;
        try {
            responseText = xhr.responseText ?? '';
        } catch (error) {
            reportStreamHookError(error);
            return;
        }
        if (responseText.length < state.readOffset) state.readOffset = 0;
        const newText = responseText.slice(state.readOffset);
        state.readOffset = responseText.length;
        consumeSseText(state, newText);
    };

    const observeMatchStreamXhr = (xhr, sourceUrl) => {
        reportStreamObserved(sourceUrl, 'XMLHttpRequest EventSourcePolyfill');
        const state = createSseParserState();
        const consume = () => consumeSseResponse(xhr, state);
        xhr.addEventListener('progress', consume);
        xhr.addEventListener('readystatechange', () => {
            if (xhr.readyState === 3 || xhr.readyState === 4) consume();
        });
        xhr.addEventListener('loadend', consume);
    };

    const observeMatchStreamFetch = (response, sourceUrl) => {
        reportStreamObserved(sourceUrl, 'Fetch EventSourcePolyfill');
        const reader = response.clone().body?.getReader();
        if (!reader || typeof window.TextDecoder !== 'function') {
            reportStreamHookError(new Error('El navegador no permite leer incrementalmente el SSE de fetch.'));
            return;
        }

        const decoder = new window.TextDecoder();
        const state = createSseParserState();
        void (async () => {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                consumeSseText(state, decoder.decode(value, { stream: true }));
            }
            consumeSseText(state, decoder.decode());
        })().catch(reportStreamHookError);
    };

    const collectPayloads = (root) => {
        const found = { statsPayload: null, pbpPayload: null };
        const queue = [{ value: root, depth: 0 }];
        const seen = new WeakSet();

        while (queue.length && (!found.statsPayload || !found.pbpPayload)) {
            const { value, depth } = queue.shift();
            if (!value || typeof value !== 'object' || seen.has(value)) continue;
            seen.add(value);

            if (value.header && Array.isArray(value.boxscore)) found.statsPayload = value;
            if (Array.isArray(value.playByPlay)) found.pbpPayload = value;

            if (depth < 6) {
                for (const nested of Object.values(value)) {
                    if (nested && typeof nested === 'object') queue.push({ value: nested, depth: depth + 1 });
                }
            }
        }
        return found;
    };

    const sourcePathFor = value => {
        try {
            return new URL(String(value ?? ''), window.location.href).pathname;
        } catch {
            return null;
        }
    };

    const rememberPayload = (value, sourceUrl, requestStartedAt) => {
        const found = collectPayloads(value);
        if (found.statsPayload) {
            captured.statsPayload = found.statsPayload;
            captured.statsRequestStartedAt = requestStartedAt;
        }
        if (found.pbpPayload) {
            captured.pbpPayload = found.pbpPayload;
            captured.pbpRequestStartedAt = requestStartedAt;
        }
        if (!found.statsPayload && !found.pbpPayload) return;
        if (found.statsPayload) scheduleOriginalDomScoreScan();
        const requestTimes = [captured.statsRequestStartedAt, captured.pbpRequestStartedAt]
            .map(value => Date.parse(value ?? ""))
            .filter(Number.isFinite);
        captured.requestStartedAt = requestTimes.length
            ? new Date(Math.max(...requestTimes)).toISOString()
            : null;
        captured.sourcePath = sourcePathFor(sourceUrl);
        captured.capturedAt = new Date().toISOString();
        window.postMessage({
            channel,
            type: 'PAYLOADS',
            payloads: captured,
            fresh: true,
            sourcePath: captured.sourcePath,
            capturedAt: captured.capturedAt,
            requestStartedAt: captured.requestStartedAt
        }, window.location.origin);
    };

    const captureCompleteStreamSnapshot = (data, receivedAt) => {
        const payload = parseStreamPayload(data);
        if (!payload || typeof payload !== 'object') return;
        const found = collectPayloads(payload);
        if (found.statsPayload && found.pbpPayload) {
            rememberPayload(payload, captured.streamSourceUrl, receivedAt);
        }
    };

    const reportCaptureError = (error) => {
        window.postMessage({
            channel,
            type: 'CAPTURE_ERROR',
            error: error instanceof Error ? error.message : String(error)
        }, window.location.origin);
    };

    const reportStreamHookError = error => {
        captured.streamHookError = error instanceof Error ? error.message : String(error);
        window.postMessage({
            channel,
            type: 'STREAM_HOOK_ERROR',
            error: captured.streamHookError
        }, window.location.origin);
    };

    const isMatchJsonUrl = (value) => {
        try {
            const url = new URL(String(value ?? ''), window.location.href);
            if (url.hostname === 'streaming.optimalwayconsulting.com') {
                const pathSegments = url.pathname.split('/').filter(Boolean);
                return Boolean(directMatchId && pathSegments.at(-1) === directMatchId);
            }
            return /\/matches\/[^/?]+\/(?:stats|pbp)(?:\/|$)/.test(url.pathname);
        } catch {
            return false;
        }
    };

    const isMatchStreamUrl = value => {
        if (!directMatchEventName) return false;
        try {
            const url = new URL(String(value ?? ''), window.location.href);
            return url.pathname.split('/').includes(directMatchEventName);
        } catch {
            return false;
        }
    };

    const reportPageRefreshStarted = requestUrl => {
        const at = new Date().toISOString();
        window.postMessage({
            channel,
            type: 'PAGE_REFRESH_STARTED',
            sourcePath: sourcePathFor(requestUrl),
            at
        }, window.location.origin);
        return at;
    };

    window.addEventListener('message', event => {
        if (event.source === window && event.origin === window.location.origin
            && event.data?.channel === channel && event.data.type === 'GET_PAYLOADS') {
            if (latestStreamEvent) {
                window.postMessage({
                    channel,
                    type: 'STREAM_EVENT',
                    ...latestStreamEvent
                }, window.location.origin);
            }
            domScoreDiagnosticLogged = false;
            if (captured.streamHookError) {
                reportStreamHookError(new Error(captured.streamHookError));
            }
            scheduleOriginalDomScoreScan();
            window.postMessage({
                channel,
                type: 'STREAM_HOOK_STATUS',
                observed: captured.streamObserved,
                sourceUrl: captured.streamSourceUrl,
                transport: captured.streamTransport,
                eventsReceived: captured.streamEventsReceived,
                lastEventAt: captured.streamLastEventAt,
                lastScore: captured.streamLastScore,
                lastScoreDiagnostic: captured.streamLastScoreDiagnostic
            }, window.location.origin);
            window.postMessage({
                channel,
                type: 'PAYLOADS',
                payloads: captured,
                fresh: false,
                sourcePath: captured.sourcePath,
                capturedAt: captured.capturedAt,
                requestStartedAt: captured.requestStartedAt
            }, window.location.origin);
        }
    });

    const originalEventSource = window.EventSource;
    if (typeof originalEventSource === 'function' && directMatchId) {
        try {
            const eventSourcePrototype = originalEventSource.prototype;
            const originalAddEventListener = eventSourcePrototype?.addEventListener;
            if (typeof originalAddEventListener !== 'function') {
                throw new Error('No se pudo acceder al registro de eventos SSE.');
            }
            const observedEventSources = new WeakSet();
            const addEventListener = function (type, ...args) {
                if (type === directMatchEventName && !observedEventSources.has(this)) {
                    observedEventSources.add(this);
                    reportStreamObserved(this.url, 'native EventSource');
                    originalAddEventListener.call(this, type, event => forwardStreamEvent(event, type));
                }
                return originalAddEventListener.call(this, type, ...args);
            };
            eventSourcePrototype.addEventListener = addEventListener;
            if (eventSourcePrototype.addEventListener !== addEventListener) {
                throw new Error('El navegador no permitió observar la conexión SSE de la página.');
            }
        } catch (error) {
            reportStreamHookError(error);
        }
    }

    const originalFetch = window.fetch;
    if (typeof originalFetch === 'function') {
        window.fetch = function (...args) {
            const requestUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url;
            const requestStartedAt = directMatchId && isMatchJsonUrl(requestUrl)
                ? reportPageRefreshStarted(requestUrl)
                : null;
            return originalFetch.apply(this, args).then(response => {
                const responseType = response.headers?.get?.('content-type') ?? '';
                if (response.ok && /text\/event-stream/i.test(responseType)) {
                    observeMatchStreamFetch(response, requestUrl);
                }
                if (response.ok && isMatchJsonUrl(requestUrl)) {
                    response.clone().json()
                        .then(payload => rememberPayload(payload, requestUrl, requestStartedAt))
                        .catch(() => {});
                }
                return response;
            });
        };
    }

    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...args) {
        this[channel] = String(url ?? '');
        this[`${channel}_method`] = method;
        this[`${channel}_acceptsEventStream`] = false;
        return originalOpen.call(this, method, url, ...args);
    };
    if (typeof originalSetRequestHeader === 'function') {
        XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
            if (String(name).toLowerCase() === 'accept' && /text\/event-stream/i.test(String(value))) {
                this[`${channel}_acceptsEventStream`] = true;
            }
            return originalSetRequestHeader.call(this, name, value);
        };
    }
    XMLHttpRequest.prototype.send = function (...args) {
        if (this[`${channel}_method`] === 'GET'
            && (isMatchStreamUrl(this[channel]) || this[`${channel}_acceptsEventStream`])) {
            observeMatchStreamXhr(this, this[channel]);
        }
        if (isMatchJsonUrl(this[channel])) {
            this[`${channel}_startedAt`] = reportPageRefreshStarted(this[channel]);
            this.addEventListener('load', () => {
                try {
                    const value = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
                    rememberPayload(value, this[channel], this[`${channel}_startedAt`]);
                } catch {
                    window.postMessage({
                        channel,
                        type: 'CAPTURE_ERROR',
                        error: 'La respuesta de la federación no contiene JSON válido.'
                    }, window.location.origin);
                }
            }, { once: true });
        }
        return originalSend.apply(this, args);
    };
})();

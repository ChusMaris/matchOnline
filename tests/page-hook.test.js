import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../src/content/page-hook.js', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

test('loads the page hook in the main world before the isolated content scripts', () => {
  const [pageHook, contentScripts] = manifest.content_scripts;

  assert.equal(pageHook.world, 'MAIN');
  assert.equal(pageHook.run_at, 'document_start');
  assert.deepEqual(pageHook.js, ['src/content/page-hook.js']);
  assert.equal(contentScripts.run_at, 'document_start');
  assert.ok(contentScripts.js.indexOf('src/content/data.js') < contentScripts.js.indexOf('src/content/index.js'));
  assert.equal(manifest.browser_specific_settings.gecko.strict_min_version, '128.0');
});

const createHarness = (fetchImpl, beforeHook) => {
  const listeners = new Map();
  const postedMessages = [];
  const eventSources = [];
  const requests = [];
  const traceLogs = [];
  const domObservers = [];
  const hookConsole = {
    info: (...args) => traceLogs.push(args),
    error() {}
  };
  class MockMutationObserver {
    constructor(callback) {
      this.callback = callback;
      domObservers.push(this);
    }

    observe() {}
  }
  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      eventSources.push(this);
    }

    addEventListener(type, listener) {
      const callbacks = this.listeners.get(type) ?? [];
      callbacks.push(listener);
      this.listeners.set(type, callbacks);
    }

    emit(type, data) {
      const event = {
        data,
        stopped: false,
        stopImmediatePropagation() {
          this.stopped = true;
        }
      };
      for (const listener of this.listeners.get(type) ?? []) {
        listener(event);
        if (event.stopped) break;
      }
    }
  }
  const window = {
    location: {
      href: 'https://www.basquetcatala.cat/estadistica/directe/302113',
      origin: 'https://www.basquetcatala.cat',
      pathname: '/estadistica/directe/302113'
    },
    fetch: fetchImpl,
    EventSource: MockEventSource,
    MutationObserver: MockMutationObserver,
    TextDecoder,
    requestAnimationFrame(callback) {
      callback();
    },
    setTimeout(callback) {
      callback();
    },
    getComputedStyle(element) {
      return element.computedStyle ?? {
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        fontSize: '32px'
      };
    },
    addEventListener(type, listener) {
      const callbacks = listeners.get(type) ?? [];
      callbacks.push(listener);
      listeners.set(type, callbacks);
    },
    postMessage(message) {
      postedMessages.push(message);
    }
  };
  window.document ??= {
    body: null,
    querySelectorAll() {
      return [];
    }
  };
  class XMLHttpRequest {
    constructor() {
      this.listeners = new Map();
      this.responseType = 'json';
      this.response = null;
      this.responseText = '';
      this.readyState = 0;
      requests.push(this);
    }

    addEventListener(type, listener) {
      const callbacks = this.listeners.get(type) ?? [];
      callbacks.push(listener);
      this.listeners.set(type, callbacks);
    }

    open(method, url) {
      this.method = method;
      this.url = url;
      this.readyState = 1;
    }

    setRequestHeader() {}

    send(body) {
      this.body = body;
    }

    complete(value) {
      this.response = value;
      this.responseText = JSON.stringify(value);
      this.readyState = 4;
      for (const listener of this.listeners.get('readystatechange') ?? []) listener.call(this);
      for (const listener of this.listeners.get('load') ?? []) listener.call(this);
    }

    progress(responseText) {
      this.responseText = responseText;
      this.readyState = 3;
      for (const listener of this.listeners.get('progress') ?? []) listener.call(this);
      for (const listener of this.listeners.get('readystatechange') ?? []) listener.call(this);
    }
  }

  const beforeHookState = beforeHook?.(window);
  runInNewContext(source, { window, XMLHttpRequest, URL, console: hookConsole });

  return {
    ...beforeHookState,
    postedMessages,
    traceLogs,
    requests,
    document: window.document,
    notifyDomMutation() {
      for (const observer of domObservers) observer.callback([]);
    },
    pageFetch: (...args) => window.fetch(...args),
    openEventSource: url => new window.EventSource(url),
    openXhr(method, url) {
      const request = new XMLHttpRequest();
      request.open(method, url);
      return request;
    },
    eventSources,
    requestCapturedData() {
      for (const listener of listeners.get('message') ?? []) {
        listener({
          source: window,
          origin: window.location.origin,
          data: {
            channel: '__matchonline_federation_capture__',
            type: 'GET_PAYLOADS'
          }
        });
      }
    }
  };
};

test('forwards page SSE events from a connection created before the hook', () => {
  const harness = createHarness(async () => {}, window => ({
    pageStream: new window.EventSource(
      'https://streaming.optimalwayconsulting.com/streaming/register/fcbq-302113/nonce'
    )
  }));
  harness.pageStream.addEventListener('fcbq-302113', () => {});
  harness.pageStream.emit('fcbq-302113', '{"teams":[]}');

  const forwarded = harness.postedMessages.filter(message => message.type === 'STREAM_EVENT');
  assert.equal(harness.eventSources.length, 1);
  assert.deepEqual(forwarded.map(message => message.data), ['{"teams":[]}']);
  const status = harness.postedMessages.find(message => message.type === 'STREAM_HOOK_STATUS');
  assert.equal(status.observed, true);
  assert.match(status.sourceUrl, /fcbq-302113/);
});

test('forwards only the direct match event from the page EventSource', () => {
  const harness = createHarness(async () => {});
  const pageStream = harness.openEventSource(
    'https://streaming.optimalwayconsulting.com/streaming/register/fcbq-302113/nonce'
  );
  const unrelatedStream = harness.openEventSource(
    'https://streaming.optimalwayconsulting.com/streaming/register/fcbq-999999/nonce'
  );

  pageStream.addEventListener('fcbq-302113', () => {});
  unrelatedStream.addEventListener('fcbq-999999', () => {});
  pageStream.emit('fcbq-302113', '{"teams":[]}');
  unrelatedStream.emit('fcbq-999999', '{"teams":[]}');

  const forwarded = harness.postedMessages.filter(message => message.type === 'STREAM_EVENT');
  assert.equal(harness.eventSources.length, 2);
  assert.deepEqual(forwarded.map(message => message.data), ['{"teams":[]}']);
});

test('captures the matching event name even when the stream route changes', () => {
  const harness = createHarness(async () => {});
  const pageStream = harness.openEventSource(
    'https://streaming.optimalwayconsulting.com/live-updates?match=302113'
  );
  pageStream.addEventListener('fcbq-302113', () => {});
  pageStream.emit('fcbq-302113', '{"teams":[]}');

  const forwarded = harness.postedMessages.filter(message => message.type === 'STREAM_EVENT');
  const status = harness.postedMessages.find(message => message.type === 'STREAM_HOOK_STATUS');
  assert.equal(forwarded.length, 1);
  assert.equal(status.observed, true);
  assert.equal(status.sourceUrl, 'https://streaming.optimalwayconsulting.com/live-updates?match=302113');
});

test('captures chunked SSE events from the page EventSourcePolyfill XHR transport', () => {
  const harness = createHarness(async () => {});
  const request = harness.openXhr(
    'GET',
    'https://streaming.optimalwayconsulting.com/streaming/register/client-abc/fcbq-302113'
  );
  request.send();
  const event = `event: fcbq-302113\r\ndata: ${JSON.stringify({
    teams: [
      { periods: [{ score: 63 }], players: [] },
      { periods: [{ score: 34 }], players: [] }
    ],
    statsPayload: {
      header: {
        date: '2026-11-19T20:00:00Z',
        localTeam: { name: 'Local' },
        visitorTeam: { name: 'Visitor' },
        score: { local: 63, visitor: 34 }
      },
      boxscore: []
    },
    pbpPayload: { playByPlay: [] }
  })}\r\n\r\n`;

  request.progress(event.slice(0, 40));
  assert.equal(harness.postedMessages.filter(message => message.type === 'STREAM_EVENT').length, 0);
  request.progress(event);

  const forwarded = harness.postedMessages.filter(message => message.type === 'STREAM_EVENT');
  const status = harness.postedMessages.find(message => message.type === 'STREAM_HOOK_STATUS');
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].score, '63-34');
  assert.equal(status.observed, true);
  assert.equal(status.transport, 'XMLHttpRequest EventSourcePolyfill');
  assert.equal(status.sourceUrl, request.url);
  const completeSnapshot = harness.postedMessages.find(message =>
    message.type === 'PAYLOADS' && message.fresh
  );
  assert.equal(completeSnapshot.payloads.statsPayload.header.score.local, 63);
  assert.equal(completeSnapshot.payloads.pbpPayload.playByPlay.length, 0);
});

test('captures an XHR SSE stream by its Accept header when its URL has changed', () => {
  const harness = createHarness(async () => {});
  const request = harness.openXhr('GET', 'https://live-cdn.example/match-events');
  request.setRequestHeader('Accept', 'text/event-stream');
  request.send();
  request.progress(`event: fcbq-302113\ndata: ${JSON.stringify({
    teams: [{ periods: [{ score: 73 }] }, { periods: [{ score: 56 }] }]
  })}\n\n`);

  const forwarded = harness.postedMessages.filter(message => message.type === 'STREAM_EVENT');
  const status = harness.postedMessages.find(message => message.type === 'STREAM_HOOK_STATUS');
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].score, '73-56');
  assert.equal(status.transport, 'XMLHttpRequest EventSourcePolyfill');
  assert.equal(status.sourceUrl, request.url);
});

test('captures a fetch-based SSE stream from its response content type', async () => {
  let controller;
  const response = new Response(new ReadableStream({
    start(value) {
      controller = value;
    }
  }), {
    headers: { 'content-type': 'text/event-stream' }
  });
  const harness = createHarness(async () => response);

  await harness.pageFetch('https://live-cdn.example/match-events');
  controller.enqueue(new TextEncoder().encode(
    `event: fcbq-302113\ndata: ${JSON.stringify({
      teams: [{ periods: [{ score: 73 }] }, { periods: [{ score: 56 }] }]
    })}\n\n`
  ));
  controller.close();
  await new Promise(resolve => setImmediate(resolve));

  const forwarded = harness.postedMessages.filter(message => message.type === 'STREAM_EVENT');
  const status = harness.postedMessages.find(message => message.type === 'STREAM_HOOK_STATUS');
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].score, '73-56');
  assert.equal(status.transport, 'Fetch EventSourcePolyfill');
});

test('does not turn a partial SSE update into an API snapshot', () => {
  const harness = createHarness(async () => {});
  const request = harness.openXhr(
    'GET',
    'https://streaming.optimalwayconsulting.com/streaming/register/client-abc/fcbq-302113'
  );
  request.send();
  request.progress(`event: fcbq-302113\ndata: ${JSON.stringify({
    teams: [{ periods: [{ score: 63 }] }, { periods: [{ score: 34 }] }]
  })}\n\n`);

  assert.equal(harness.postedMessages.filter(message =>
    message.type === 'PAYLOADS' && message.fresh
  ).length, 0);
  assert.equal(harness.postedMessages.filter(message => message.type === 'STREAM_EVENT').length, 1);
});

test('forwards the matching event before the page can stop immediate propagation', () => {
  const harness = createHarness(async () => {});
  const pageStream = harness.openEventSource(
    'https://streaming.optimalwayconsulting.com/streaming/register/fcbq-302113/nonce'
  );
  let pageListenerCalled = false;
  pageStream.addEventListener('fcbq-302113', event => {
    pageListenerCalled = true;
    event.stopImmediatePropagation();
  });

  pageStream.emit('fcbq-302113', '{"teams":[]}');

  const forwarded = harness.postedMessages.filter(message => message.type === 'STREAM_EVENT');
  assert.equal(pageListenerCalled, true);
  assert.deepEqual(forwarded.map(message => message.data), ['{"teams":[]}']);
});

test('timestamps the original SSE marker event and traces its score', () => {
  const harness = createHarness(async () => {});
  const pageStream = harness.openEventSource(
    'https://streaming.optimalwayconsulting.com/streaming/register/fcbq-302113/nonce'
  );
  pageStream.addEventListener('fcbq-302113', () => {});
  pageStream.emit('fcbq-302113', JSON.stringify({
    teams: [
      { periods: [{ score: 16 }, { score: 16 }], players: [] },
      { periods: [{ score: 18 }, { score: 14 }], players: [] }
    ]
  }));

  const forwarded = harness.postedMessages.find(message => message.type === 'STREAM_EVENT');
  assert.equal(forwarded.score, '32-32');
  assert.ok(Number.isFinite(Date.parse(forwarded.receivedAt)));
  assert.ok(harness.traceLogs.some(([message]) =>
    message.includes('Original marker SSE changed: 32-32')
  ));
});

test('extracts a score from a nested and double-encoded SSE payload', () => {
  const harness = createHarness(async () => {});
  const pageStream = harness.openEventSource(
    'https://streaming.optimalwayconsulting.com/live-updates'
  );
  pageStream.addEventListener('fcbq-302113', () => {});
  pageStream.emit('fcbq-302113', JSON.stringify(JSON.stringify({
    data: {
      statsPayload: {
        header: {
          score: { local: 94, visitor: 74 }
        }
      }
    }
  })));

  const forwarded = harness.postedMessages.find(message => message.type === 'STREAM_EVENT');
  assert.equal(forwarded.score, '94-74');
  assert.equal(forwarded.scoreDiagnostic, null);
});

test('extracts score-only SSE formats without requiring a teams array', () => {
  const cases = [
    { payload: '94 – 74', expected: '94-74' },
    { payload: JSON.stringify({ data: { score: '93-73' } }), expected: '93-73' },
    { payload: JSON.stringify({ result: { score: [92, 72] } }), expected: '92-72' },
    {
      payload: JSON.stringify({ match: { homePoints: 91, awayPoints: 71 } }),
      expected: '91-71'
    },
    {
      payload: JSON.stringify({
        teams: [
          { periods: { first: { score: 40 }, second: { score: 51 } } },
          { periods: { first: { score: 35 }, second: { score: 36 } } }
        ]
      }),
      expected: '91-71'
    }
  ];

  for (const { payload, expected } of cases) {
    const harness = createHarness(async () => {});
    const pageStream = harness.openEventSource(
      'https://streaming.optimalwayconsulting.com/live-updates'
    );
    pageStream.addEventListener('fcbq-302113', () => {});
    pageStream.emit('fcbq-302113', payload);

    const forwarded = harness.postedMessages.find(message => message.type === 'STREAM_EVENT');
    assert.equal(forwarded.score, expected);
    assert.equal(forwarded.scoreDiagnostic, null);
  }
});

test('reports SSE payload keys without exposing values when no score is recognized', () => {
  const harness = createHarness(async () => {});
  const pageStream = harness.openEventSource(
    'https://streaming.optimalwayconsulting.com/live-updates'
  );
  pageStream.addEventListener('fcbq-302113', () => {});
  pageStream.emit('fcbq-302113', JSON.stringify({
    update: { period: 4, points: 3 },
    type: 'play'
  }));

  const forwarded = harness.postedMessages.find(message => message.type === 'STREAM_EVENT');
  assert.equal(forwarded.score, null);
  assert.match(forwarded.scoreDiagnostic, /\$=\{update,type\}/);
  assert.match(forwarded.scoreDiagnostic, /\$\.update=\{period,points\}/);
  assert.doesNotMatch(forwarded.scoreDiagnostic, /points:3/);
});

test('detects an original scoreboard change from page DOM mutations', () => {
  const harness = createHarness(async () => {});
  const scoreElement = {
    id: '',
    textContent: '23 – 4',
    children: [{ textContent: '23' }, { textContent: '–' }, { textContent: '4' }],
    parentElement: null,
    computedStyle: {
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      fontSize: '32px'
    },
    getClientRects: () => [{}]
  };
  scoreElement.ownerDocument = harness.document;
  const region = {
    parentElement: null,
    get textContent() {
      return `Local ${scoreElement.textContent} Visitante`;
    }
  };
  const body = {
    parentElement: null,
    get textContent() {
      return region.textContent;
    }
  };
  scoreElement.parentElement = region;
  region.parentElement = body;
  harness.document.body = body;
  harness.document.querySelectorAll = selector => selector === 'iframe' ? [] : [scoreElement];

  const snapshot = {
    header: {
      localTeam: { name: 'CB Canet' },
      visitorTeam: { name: 'Centelles Sots25 Femení' }
    },
    boxscore: [],
    playByPlay: []
  };
  const request = harness.openXhr(
    'GET',
    'https://streaming.optimalwayconsulting.com/streaming/match-id/302113'
  );
  request.send();
  request.complete(snapshot);
  scoreElement.textContent = '24 – 4';
  harness.notifyDomMutation();

  const domUpdates = harness.postedMessages.filter(message => message.type === 'DOM_SCORE');
  assert.deepEqual(domUpdates.map(({ localScore, visitorScore }) => [localScore, visitorScore]), [
    [23, 4],
    [24, 4]
  ]);
  assert.ok(Number.isFinite(Date.parse(domUpdates[1].detectedAt)));
  assert.ok(harness.traceLogs.some(([message]) =>
    message.includes('Original marker DOM changed: 24-4')
  ));
});

test('reports when no visible original scoreboard candidate can be identified', () => {
  const harness = createHarness(async () => {});
  const request = harness.openXhr(
    'GET',
    'https://streaming.optimalwayconsulting.com/streaming/match-id/302113'
  );
  request.send();
  request.complete(completeSnapshot);

  assert.ok(harness.postedMessages.some(message =>
    message.type === 'DOM_SCORE_DIAGNOSTIC'
        && message.message.includes('No se encontró un marcador visible')
  ));
});

test('finds the visible scoreboard inside a same-origin frame and adds team context', () => {
  const harness = createHarness(async () => {});
  const scoreElement = {
    id: '',
    textContent: '73 – 56',
    children: [{ textContent: '73' }, { textContent: '–' }, { textContent: '56' }],
    parentElement: null,
    getClientRects: () => [{}]
  };
  const region = {
    parentElement: null,
    get textContent() {
      return `Local ${scoreElement.textContent} Visitante`;
    }
  };
  const frameDocument = {
    body: {},
    location: { href: 'https://www.basquetcatala.cat/live-widget' },
    defaultView: { getComputedStyle: () => ({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      fontSize: '32px'
    }) },
    querySelectorAll(selector) {
      return selector === 'iframe' ? [] : [scoreElement];
    }
  };
  scoreElement.ownerDocument = frameDocument;
  scoreElement.parentElement = region;
  region.parentElement = frameDocument.body;
  const frameListeners = new Map();
  const frame = {
    contentDocument: frameDocument,
    addEventListener(type, listener) {
      frameListeners.set(type, listener);
    }
  };
  harness.document.body = {};
  harness.document.querySelectorAll = selector => selector === 'iframe' ? [frame] : [];

  const request = harness.openXhr(
    'GET',
    'https://streaming.optimalwayconsulting.com/streaming/match-id/302113'
  );
  request.send();
  request.complete({
    header: {
      localTeam: { name: 'Local' },
      visitorTeam: { name: 'Visitante' },
      score: { local: 63, visitor: 55 }
    },
    boxscore: [],
    playByPlay: []
  });

  const domUpdates = harness.postedMessages.filter(message => message.type === 'DOM_SCORE');
  assert.ok(domUpdates.some(message =>
    message.localScore === 73
    && message.visitorScore === 56
    && message.hasTeamContext
    && message.sourceUrl === frameDocument.location.href
  ));
  assert.equal(typeof frameListeners.get('load'), 'function');
});

test('also forwards the legacy SSE registration path', () => {
  const harness = createHarness(async () => {});
  const pageStream = harness.openEventSource(
    'https://streaming.optimalwayconsulting.com/register/fcbq-302113/nonce'
  );
  pageStream.addEventListener('fcbq-302113', () => {});
  pageStream.emit('fcbq-302113', '{"teams":[]}');

  const forwarded = harness.postedMessages.filter(message => message.type === 'STREAM_EVENT');
  assert.deepEqual(forwarded.map(message => message.data), ['{"teams":[]}']);
});

const completeSnapshot = {
  header: { date: '2026-11-15T12:00:00Z' },
  boxscore: [],
  playByPlay: []
};

test('captures the complete snapshot from the page native fetch response', async () => {
  const requests = [];
  const harness = createHarness(async (...args) => {
    requests.push(args);
    return {
      ok: true,
      status: 200,
      clone() {
        return { json: async () => completeSnapshot };
      }
    };
  });

  await harness.pageFetch('https://streaming.optimalwayconsulting.com/302113');
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(requests.length, 1);
  const start = harness.postedMessages.find(message => message.type === 'PAGE_REFRESH_STARTED');
  const payloads = harness.postedMessages.find(message => message.type === 'PAYLOADS');
  assert.equal(start.sourcePath, '/302113');
  assert.equal(payloads.fresh, true);
  assert.equal(payloads.sourcePath, '/302113');
  assert.equal(payloads.payloads.pbpPayload, completeSnapshot);
});

test('captures the page native XHR response and traces the request start', () => {
  const harness = createHarness(async () => {
    throw new Error('No extra fetch should be needed.');
  });
  const request = harness.openXhr(
    'GET',
    'https://streaming.optimalwayconsulting.com/streaming/match-id/302113'
  );
  request.send();
  request.complete(completeSnapshot);

  const start = harness.postedMessages.find(message => message.type === 'PAGE_REFRESH_STARTED');
  const payloads = harness.postedMessages.find(message => message.type === 'PAYLOADS');
  assert.equal(start.sourcePath, '/streaming/match-id/302113');
  assert.equal(payloads.fresh, true);
  assert.equal(payloads.sourcePath, '/streaming/match-id/302113');
  assert.equal(payloads.payloads.requestStartedAt, payloads.requestStartedAt);
  assert.equal(harness.requests.length, 1);
});

test('returns cached captured data without issuing an extension-owned fetch', () => {
  let fetchCount = 0;
  const harness = createHarness(async () => {
    fetchCount += 1;
    throw new Error('No extension-owned fetch should be issued.');
  });

  harness.requestCapturedData();

  assert.equal(fetchCount, 0);
  assert.equal(harness.postedMessages.at(-1).type, 'PAYLOADS');
  assert.equal(harness.postedMessages.at(-1).fresh, false);
});

## 1. Add Firefox Android extension surfaces

- [ ] 1.1 Verify Firefox Nightly Android supports the current Manifest V2 extension and the required content-script, storage, tab, and host-permission APIs.
- [x] 1.2 Replace the popup with a mobile-usable import form integrated above the live scoreboard, and support both direct URL path forms.
- [x] 1.3 Persist per-tab/per-match metadata and import state; disable fields while importing and re-enable them after cancellation.
- [x] 1.4 Support simultaneous imports in multiple tabs and serialize API submissions for the same match ID without cross-stopping sessions.

## 2. Capture and submit live snapshots

- [x] 2.1 Load the page hook in the Firefox MAIN world at document_start and capture the page's custom SSE event without opening another EventSource.
- [x] 2.2 Capture the page-owned XHR/fetch response for each live refresh and submit complete snapshots without a duplicate credentialed fetch.
- [x] 2.3 Serialize requests per match across tabs, queue changed snapshots in order while a request is pending, and display capture/API errors.
- [x] 2.4 Stop future submissions when the user stops the import or the active tab leaves the direct-match URL; allow an in-flight request to finish.
- [x] 2.5 Add regression tests for fresh uncached snapshot capture and explicit errors when the refreshed response is incomplete.
- [x] 2.6 Render the extension scoreboard from the complete captured snapshot when no SSE event has arrived yet.
- [x] 2.7 Collapse the active import form to a compact two-line summary with status/recent logs and restore editable fields on cancel.
- [x] 2.8 Attach the form field container before registering named-input listeners so the import panel can be constructed without runtime errors.
- [x] 2.9 Ensure active-state styling hides and locks metadata fields, and cancellation restores them for editing.
- [x] 2.10 Add regression coverage for EventSource instances created before the hook and verify the extension scoreboard updates directly from SSE.
- [x] 2.11 Trace the page-owned request and response, and remove the duplicate snapshot fetch that fails CORS.
- [x] 2.12 Remove the stale snapshot-processing guard and test that a complete captured payload is enqueued during an active import.
- [x] 2.13 Register the extension's SSE observer before page listeners so page propagation handling cannot delay scoreboard updates.
- [x] 2.14 Prevent an older full snapshot from overwriting scoreboard data received from a newer SSE event.
- [x] 2.15 Log the page-native request start/response alongside SSE and API activity.
- [x] 2.16 Match the SSE registration route observed in Firefox network traces, including its `/streaming/` prefix, with regression coverage.
- [x] 2.17 Inspect the current React streaming client and add incremental capture of its XHR-backed EventSourcePolyfill SSE transport.
- [x] 2.18 Submit SSE payloads immediately only when they contain complete statistics and play-by-play data.
- [x] 2.19 Add a dedicated API operation to persist SSE score changes without replacing the complete match snapshot.
- [x] 2.20 Queue score-only updates behind the initial full import and serialize all writes for the same match.
- [x] 2.21 Detect XHR/fetch SSE streams independently of fixed routes, observe same-origin scoreboard frames, persist context-verified DOM scores, and prevent stale snapshots from rolling back that score.
- [x] 2.22 Parse nested, encoded, and score-only SSE payloads without requiring a teams array; log safe structural diagnostics when no score is recognized.
- [x] 2.23 Submit a complete cached snapshot to bootstrap the API import even when it predates SSE, preserving the latest score and then flushing queued score updates.
- [x] 2.24 Report HTTP status and content type when the API returns a non-JSON response, without exposing its body.
- [x] 2.25 Use a shared player-stat mapper for SSE and full snapshots so names, points and fouls reflect the captured accumulated fields.
- [x] 2.26 Log safe player/stat counts at snapshot capture and after the API response for browser-based diagnosis.
- [x] 2.27 Log bounded boxscore/player field names and types when no numeric stats are detected, without payload values.
- [x] 2.28 Continue searching nested SSE payloads and add regression coverage for player names, points, and fouls in wrapped events.
- [x] 2.29 Resolve UUID-only boxscore names and derive player points/fouls from matching play-by-play events.
- [x] 2.30 Build the player roster across all boxscore periods, supplement it with team-matched play-by-play actors, and retain players through sparse SSE updates.
- [x] 2.31 Count personal fouls only from federation `P`, `P1`, and `P2` events, and exclude `F1` missed free throws.
- [x] 2.32 Add regression coverage matching Kenai's direct-match chronology, including free throws, personal-foul events, and duplicate records.

## 3. Verify and package

- [ ] 3.1 Test installation and interface access, touch operation, storage restoration, native SSE capture, manual stop, redirect stop, and failure states in Firefox Nightly on Android.
- [ ] 3.2 Verify on an Android device that the packaged extension retains scoreboard updates and sends no snapshots after navigating to a statistics URL.
- [x] 3.3 Document the integrated form and explain that snapshots follow the page's SSE updates without a configurable reconnect timer.
- [x] 3.4 Add regression tests that verify matching page SSE events are forwarded and no extension-owned timed SSE reconnect remains.
- [x] 3.5 Bump the extension version and build a clean XPI containing only runtime files after the snapshot-timeout fix.
- [x] 3.6 Bump the extension version and build a clean XPI containing the snapshot-processing regression fix.
- [x] 3.7 Build a clean XPI containing the SSE listener-order fix.
- [x] 3.8 Build a clean XPI containing the stale-snapshot scoreboard fix.
- [x] 3.9 Build a clean XPI containing native page-refresh timing diagnostics.
- [x] 3.10 Build a clean XPI matching the SSE registration route from the Firefox traces.
- [x] 3.11 Use the dedicated `/api/federation/live-import` route and preserve the original federation import endpoint for the Scraper extension.
- [x] 3.12 Add millisecond traces for the original SSE marker event, extension render, and live API POST start/completion, with regression tests.
- [x] 3.13 Bump the extension version and build a clean XPI with synchronization traces for Firefox Android testing.
- [x] 3.14 Observe the original scoreboard DOM as an SSE fallback and prevent older snapshots from reverting a newer DOM score.
- [x] 3.15 Bump the extension version and build a clean XPI with the original DOM scoreboard fallback for Firefox Android testing.
- [x] 3.16 Broaden DOM score recognition and expose SSE registration/event status and DOM-detection diagnostics in the activity log.
- [x] 3.17 Bump the extension version and build a clean XPI with expanded live-score diagnostics.
- [x] 3.18 Preserve the complete activity history and make it scrollable without interrupting users reading earlier entries.
- [x] 3.19 Bump the extension version and build a clean XPI with complete scrollable activity history.
- [x] 3.20 Capture the matching SSE event based on its match-specific name rather than a fixed registration URL.
- [x] 3.21 Bump the extension version and build a clean XPI with route-independent SSE event capture.
- [x] 3.22 Bump the extension version and build a clean XPI that captures the current React XHR-backed SSE transport.
- [x] 3.23 Bump the extension version and build a clean XPI that sends immediate API score updates.
- [x] 3.24 Bump the extension version and build a clean XPI with route-independent SSE detection and context-verified DOM score submission.
- [x] 3.25 Bump the extension version and build a clean XPI with expanded SSE score parsing and safe payload diagnostics.
- [x] 3.26 Bump the extension version and build a clean XPI that bootstraps the API from a complete snapshot captured before the latest SSE score.
- [x] 3.27 Bump the extension version and build a clean XPI with actionable diagnostics for non-JSON API responses.
- [x] 3.28 Bump the extension version and build a clean XPI with corrected player names, points, and fouls from SSE data.
- [x] 3.29 Bump the extension version and build a clean XPI with live-import player-stat diagnostics.
- [x] 3.30 Bump the extension version and build a clean XPI with safe boxscore structure diagnostics.
- [x] 3.31 Bump the extension version and build a clean XPI with the live roster and foul deduplication fixes.
- [x] 3.32 Bump the extension version and build a clean XPI with corrected personal-foul event mapping.

## ADDED Requirements

### Requirement: Initialize a live import once per direct match
The matchOnline extension SHALL support Firefox Nightly on Android and provide a mobile-usable import form integrated immediately above the live scoreboard on Basquet Catala direct-match URLs with paths `/directe/<id>` or `/estadistica/directe/<id>`. The form SHALL load the existing federation catalog options and allow the user to enter season, category, competition, and matchday metadata using touch controls. It SHALL retain metadata and import status by tab and numeric direct-match ID, and SHALL NOT start importing until the user explicitly starts it. While importing is active, all metadata fields SHALL be disabled; canceling the import SHALL re-enable them.

#### Scenario: Start importing a direct match on Firefox Nightly Android
- **WHEN** the user opens a direct-match URL in Firefox Nightly on Android and starts an import from the form above the live scoreboard
- **THEN** the extension stores the selected metadata for that direct-match ID and begins submitting live snapshots

#### Scenario: Use the interface on a mobile screen
- **WHEN** the integrated form is displayed in Firefox Nightly on an Android phone
- **THEN** its fields, status, and start/stop controls fit the mobile viewport and can be operated with touch

#### Scenario: Reopen the interface for the same match
- **WHEN** the direct-match page is reopened in the same tab and has stored import metadata
- **THEN** it restores that match's metadata, interval, and active status without requiring the user to enter the metadata again

#### Scenario: Lock fields during an active import
- **WHEN** the user starts importing a direct match
- **THEN** the metadata and interval fields become read-only until the user cancels the import

#### Scenario: Edit fields after canceling
- **WHEN** the user cancels an active import
- **THEN** the extension stops future submissions and re-enables the metadata and interval fields

#### Scenario: Show compact import status while active
- **WHEN** the user starts importing
- **THEN** the editable form is hidden and replaced by a compact two-line metadata summary, current status, recent import logs, and a cancel action

#### Scenario: Restore the editable form after canceling
- **WHEN** the user cancels from the compact active view
- **THEN** the complete metadata form is shown again with its previously entered values so the user can edit them

#### Scenario: Open a page outside a direct match
- **WHEN** a tab is not on a supported direct-match URL
- **THEN** it does not start an import and explains that a live direct-match page is required

### Requirement: Follow the page's native live-data refresh
The extension SHALL load its page hook as a Firefox `MAIN`-world content script at `document_start` and observe the page's custom live-match event before the page processes it. It SHALL support native `EventSource`, XHR event streams identified by `Accept: text/event-stream` or the matching event name in their URL, and fetch event streams identified by the `text/event-stream` response content type. It SHALL parse these streams incrementally without consuming or altering the page response, forward only the `fcbq-<id>` event for the current direct match, and SHALL NOT depend on a fixed stream host or route. It SHALL NOT open or periodically reconnect a second event stream. The extension SHALL observe page-owned XHR/fetch requests for complete snapshots, record request start and response capture times, and SHALL NOT issue a duplicate credentialed request. A changed SSE state SHALL update the extension scoreboard immediately and, during an active import, submit the score to `/api/federation/live-score`, which updates only the score fields of an existing match. The extension SHALL also observe visible scoreboard mutations in the top-level document and accessible same-origin frames; a DOM-detected score SHALL be submitted to `/api/federation/live-score` only when the score appears in the context of both identified teams. A response whose request began before a newer observed score SHALL NOT roll the scoreboard back. A complete snapshot with a score lower than the latest trusted SSE or context-verified DOM score SHALL preserve that observed score in the rendered scoreboard and the full-import payload. The extension SHALL submit each changed complete snapshot to `/api/federation/live-import` with the statistics payload, play-by-play payload, metadata, source URL, and numeric `liveMatchId`. An SSE event lacking complete data SHALL NOT be represented as a full snapshot or overwrite statistics and play-by-play. Import failures SHALL NOT stop the existing live scoreboard.
The score parser SHALL accept score pairs in the event body, nested/double-encoded score objects, and period-based team scores even when the event does not include a complete `teams` array. If it cannot recognize the event score, the extension SHALL expose a diagnostic containing structural keys/types only and SHALL NOT log payload values.
When the first available complete page snapshot was captured before a newer trusted SSE score, the extension SHALL still submit that complete snapshot to initialize the live import, while replacing any regressed score fields with the latest observed score. It SHALL then process the queued score-only updates after the full snapshot succeeds.
For SSE and complete snapshots, the player grid SHALL map player name, dorsal, points and personal fouls from the source payload. It SHALL support accumulated boxscore fields (`accumulated.pts`, `accumulated.fc`) and the page's alternative SSE data fields, without replacing available values with generic names or zeroes.
The player grid SHALL form its roster from all boxscore periods rather than selecting a single period, supplement UUID-backed players with named play-by-play actors from the matching team, and retain previously captured players when a later SSE update contains only a partial or empty player list. For the federation play-by-play format, `F1` (`eventTypeId` 524, `eventSubTypeId` 96) SHALL represent a missed free throw and SHALL NOT increment personal fouls. Personal-foul events SHALL be counted from `P`, `P1`, and `P2` (respectively `531/159`, `531/160`, and `531/161`); duplicate records with the same event UUID SHALL count once. Count-only diagnostics SHALL distinguish boxscore foul counts from unique play-by-play personal-foul counts without exposing player names or individual values.

#### Scenario: Submit a new snapshot
- **WHEN** an active direct match receives a new complete snapshot
- **THEN** the extension submits that snapshot and the stored metadata and direct-match ID to the API

#### Scenario: Submit the page's native refresh response
- **WHEN** the page completes its own XHR/fetch refresh with a complete direct-match snapshot during an active import
- **THEN** the extension submits that response without issuing a duplicate snapshot request

#### Scenario: Render the live scoreboard before the first SSE event
- **WHEN** a complete federation snapshot is captured before any SSE event arrives
- **THEN** the extension renders its scoreboard and player statistics below the import form, then continues to apply subsequent SSE updates

#### Scenario: Reuse the page's live SSE connection
- **WHEN** the page receives its custom live-match SSE event
- **THEN** the extension receives the same event without creating or periodically reconnecting another EventSource

#### Scenario: Capture the native stream before page subscriptions
- **WHEN** a direct-match page initializes a native EventSource after document start
- **THEN** the main-world hook observes the custom event listener before the page registers it

#### Scenario: Capture an XHR-backed SSE stream after its route changes
- **WHEN** the page opens an XHR request advertising `Accept: text/event-stream`, even when its host or path differs from the previously observed route
- **THEN** the hook parses the response incrementally and forwards only complete matching `fcbq-<id>` events without opening another connection

#### Scenario: Capture a fetch-backed SSE stream
- **WHEN** the page's fetch response has a `text/event-stream` content type
- **THEN** the hook reads a cloned response stream incrementally and forwards matching events without consuming the page's response

#### Scenario: Match the observed SSE registration route
- **WHEN** the page connects to `/streaming/register/<client-id>/fcbq-<id>` on `streaming.optimalwayconsulting.com`
- **THEN** the hook forwards the matching `fcbq-<id>` event, while continuing to support native `/register/fcbq-<id>/<nonce>` connections

#### Scenario: Follow the match event across SSE route changes
- **WHEN** the page registers the exact `fcbq-<id>` event for the current direct match on an EventSource whose URL path differs from the known routes
- **THEN** the hook still observes and forwards that event, and records the actual source URL for diagnostics

#### Scenario: Submit a complete snapshot delivered by SSE
- **WHEN** a matching SSE event contains both complete statistics and play-by-play payloads during an active import
- **THEN** the extension submits that complete snapshot immediately to `/api/federation/live-import` with the SSE source URL

#### Scenario: Update the API score from a partial SSE event
- **WHEN** a matching SSE event changes the score during an active import but lacks a complete statistics and play-by-play snapshot
- **THEN** the extension submits only the validated score to `/api/federation/live-score`; the API updates the existing match score without replacing its other data

#### Scenario: Forward the event before the page listener
- **WHEN** the page's custom-event listener stops immediate propagation
- **THEN** the extension has already received the event and updates its scoreboard

#### Scenario: Update the extension scoreboard immediately
- **WHEN** a changed live-match SSE event reaches the page
- **THEN** the extension scoreboard updates from that event without waiting for the API request to finish

#### Scenario: Parse a partial or wrapped SSE score
- **WHEN** a matching SSE event contains a score pair or nested score data without a complete teams array
- **THEN** the extension extracts and applies the score without treating the event as a complete snapshot

#### Scenario: Render player statistics from SSE accumulated fields
- **WHEN** a matching SSE event contains players with names and `accumulated.pts`/`accumulated.fc`
- **THEN** the extension grid displays those names, points and fouls rather than generic names and zero values

#### Scenario: Render player statistics from a nested SSE payload
- **WHEN** a matching SSE event wraps its teams and player statistics in nested JSON objects or encoded JSON strings
- **THEN** the extension finds the teams and displays the player names, points, and fouls from that event

#### Scenario: Resolve boxscore players that only contain UUIDs
- **WHEN** a complete boxscore lists players by UUID and the play-by-play contains matching UUID and actor-name pairs
- **THEN** the extension joins those records and displays the actor names for the corresponding players
- **AND** derives player points from score changes and personal fouls from `P`, `P1`, and `P2` events in the play-by-play

#### Scenario: Preserve the roster across periods and sparse updates
- **WHEN** the first boxscore period is empty, the remaining periods contain players, or an SSE update contains only some players
- **THEN** the grid shows the union of players found across boxscore periods and matching named play-by-play actors, and keeps previously known players that are absent from the sparse update

#### Scenario: Distinguish missed free throws from personal fouls
- **WHEN** the play-by-play contains `F1` missed-free-throw events and `P`, `P1`, or `P2` personal-foul events
- **THEN** only the personal-foul event codes increment the player's foul total, with duplicate event UUIDs counted once
- **AND** diagnostics report aggregate personal-foul counts by source without player names or individual values

#### Scenario: Diagnose an unrecognized SSE score safely
- **WHEN** a matching SSE event cannot be parsed as a score
- **THEN** the activity log reports the payload's structural keys and types without exposing its values

#### Scenario: Do not roll back a newer live scoreboard
- **WHEN** a full snapshot captured before a newer SSE event arrives afterward
- **THEN** the extension keeps the scoreboard state from the newer SSE event

#### Scenario: Initialize import from a cached snapshot preceding SSE
- **WHEN** import starts after a live SSE score and the only complete page snapshot was captured before that score
- **THEN** the extension submits the complete snapshot with the latest observed score, then sends queued score-only updates after the full import succeeds

#### Scenario: Log the live event that triggers an import snapshot
- **WHEN** an active import receives a changed SSE scoreboard event
- **THEN** the activity log records its score without initiating a second network request

#### Scenario: Trace the page's refresh
- **WHEN** the page starts and completes a matching XHR/fetch request
- **THEN** the activity log records the request path and when its response was captured

### Requirement: Trace synchronization from page marker to API
The extension SHALL timestamp a changed marker received from the page's matching SSE event, the subsequent extension scoreboard render, and the start and completion of each API POST. The visible activity log SHALL show millisecond timestamps and the elapsed capture-to-POST and API request durations so delays can be distinguished.

#### Scenario: Compare original and extension marker updates
- **WHEN** the page emits a changed live score through its existing SSE connection
- **THEN** the trace records the original event receipt time and the extension scoreboard render time with their elapsed difference

#### Scenario: Measure an API update
- **WHEN** a complete page snapshot is submitted
- **THEN** the trace records the POST start time, the delay since response capture, and the response completion time and duration

### Requirement: Detect original scoreboard DOM changes
The extension SHALL observe the visible original scoreboard on the direct-match page as a fallback to SSE, prioritizing a score located between both team names and otherwise using the most prominent visible score pair. It SHALL scan synchronously in the mutation-observer callback so separate DOM update batches are not collapsed into a later animation frame. When a score change is detected, it SHALL update the extension scoreboard immediately, record the DOM detection and render timestamps, and prevent an older native snapshot from rolling the score back. If no visible score can be identified, the activity log SHALL record a diagnostic. DOM score detection SHALL NOT create or modify an API snapshot; API submissions continue to require a complete native page snapshot.

#### Scenario: Update from the original page DOM when SSE is missed
- **WHEN** the official scoreboard changes in the page DOM but no matching SSE update has been received
- **THEN** the extension detects the new score, updates its own scoreboard, and logs both timestamps without waiting for another HTTP snapshot

#### Scenario: Detect a scoreboard in an accessible same-origin frame
- **WHEN** the official scoreboard changes in a same-origin frame embedded in the direct-match page
- **THEN** the extension observes the frame document and detects the score with its team-name context

#### Scenario: Persist a context-verified DOM score
- **WHEN** the import is active and a DOM score is associated with both teams from the complete match snapshot
- **THEN** the extension submits that score to `/api/federation/live-score` without fabricating a full snapshot

#### Scenario: Keep a DOM-updated score over an older snapshot
- **WHEN** a native snapshot was requested before the original DOM score changed
- **THEN** the extension does not render that snapshot over the newer DOM score

#### Scenario: Diagnose an unrecognized original score
- **WHEN** the page DOM changes but no visible score pair can be identified
- **THEN** the extension records a diagnostic instead of silently relying on the next HTTP snapshot

#### Scenario: Wait for an SSE update instead of polling
- **WHEN** no new live-match SSE event arrives
- **THEN** the extension does not open a second stream or issue a duplicate snapshot request

#### Scenario: Prevent overlapping submissions
- **WHEN** a new snapshot arrives while an API request for the same direct-match ID is still pending
- **THEN** the extension does not start a concurrent import for that match and queues the changed snapshot for submission after the pending request

### Requirement: Stop sending when the import stops or the URL changes
The extension SHALL provide an explicit cancel action that prevents subsequent snapshots from that tab being submitted without disabling the scoreboard. It SHALL automatically stop importing when a tab navigates away from its direct-match URL, including a redirect to a statistics URL, and SHALL retain the last successful import result for that tab.

### Requirement: Support concurrent imports in multiple tabs
The extension SHALL maintain an independent active import session for every direct-match tab. Snapshots from distinct matches MAY be submitted concurrently. Snapshots for the same numeric direct-match ID SHALL be serialized across tabs, and stopping or navigating one tab SHALL discard only that tab's queued snapshots.

#### Scenario: Import different matches in multiple tabs
- **WHEN** two tabs are importing different direct matches at the same time
- **THEN** each tab retains its own metadata, status, interval, and snapshots without stopping or overwriting the other tab's import

#### Scenario: Serialize the same match across tabs
- **WHEN** two tabs submit snapshots for the same direct-match ID
- **THEN** the API requests for that match are processed sequentially and retain the metadata of each originating tab

#### Scenario: Stop one tab without affecting another
- **WHEN** the user cancels an import or navigates away in one tab
- **THEN** only that tab's pending snapshots are discarded and other tab imports continue

#### Scenario: Stop importing manually
- **WHEN** the user stops an active import
- **THEN** the extension submits no later snapshots until the user starts importing again

#### Scenario: Direct URL redirects at the end of the game
- **WHEN** the active tab navigates from a direct-match URL to a statistics URL
- **THEN** the extension stops importing for that direct-match ID, sends no data from the new URL, and keeps the last successful import result

### Requirement: Show the import lifecycle and errors
The integrated form SHALL display inactive, active, sending, and failed states. It SHALL show catalog, capture, validation, and API errors and SHALL NOT show a failed request as saved.
If an API response is not valid JSON, the extension SHALL report the HTTP status and response content type without logging the arbitrary response body.

#### Scenario: API request fails
- **WHEN** the API rejects a snapshot or cannot be reached
- **THEN** the mobile interface displays the failure and preserves the previous successful import status

#### Scenario: API returns a non-JSON response
- **WHEN** an API endpoint responds with HTML or another non-JSON body
- **THEN** the activity log reports the HTTP status and content type instead of an opaque JSON parsing error

### Requirement: Preserve and review the complete activity history
The extension SHALL retain every activity entry for the import session without a fixed count limit. The integrated panel SHALL display the complete history in a vertically scrollable region without truncating message text. New entries SHALL auto-scroll only when the user was already at the bottom; when the user is reviewing older entries, updates SHALL preserve their scroll position.

#### Scenario: Review activity beyond the latest entries
- **WHEN** an import has more activity entries than fit in the panel
- **THEN** the user can scroll through the entire chronological history and read complete messages

#### Scenario: Keep a user's place while new entries arrive
- **WHEN** the user scrolls up to review older activity and a new log entry is added
- **THEN** the panel retains the user's scroll position instead of jumping to the newest entry

#### Scenario: Follow new activity from the bottom
- **WHEN** the user is already at the bottom of the activity history and a new log entry is added
- **THEN** the panel scrolls to show the new entry

### Requirement: Trace live player statistics through capture and persistence
During an active import, the extension SHALL log counts of unique players and players with numeric statistics in each changed complete source snapshot, together with the play-by-play event count. After a successful API response, it SHALL log the API's source-player, normalized-player, numeric-stat-record, and RPC-row counts. Diagnostics SHALL contain counts only, without player names or statistic values.

#### Scenario: Locate missing statistics in the import pipeline
- **WHEN** a complete live snapshot is captured and accepted by the API
- **THEN** the activity history distinguishes source capture, normalization, and persistence counts without exposing player data

When no numeric player statistics are detected, the extension SHALL additionally log the first boxscore period, team, and sample-player field names and value types only, without field values or player names.

#### Scenario: Inspect an unrecognized player-stat schema safely
- **WHEN** a complete snapshot has boxscore players but no detected numeric statistics
- **THEN** the activity history shows bounded field-name/type summaries for the boxscore and sample players without exposing personal data

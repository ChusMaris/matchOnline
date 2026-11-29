## ADDED Requirements

### Requirement: Keep imports active after a stale payload is rejected
When the API responds with HTTP 409 and code `stale_live_snapshot` or `stale_live_score`, MatchOnline SHALL treat the payload as discarded rather than as an import failure. For the matching active session it SHALL keep status active, clear the session error, log that the old payload was ignored, and SHALL NOT retry that payload or update the last-success timestamp/result. Other HTTP and network failures SHALL retain the existing failure behavior.

#### Scenario: Ignore a stale full snapshot and continue the queue
- **WHEN** a full live-import request receives HTTP 409 with code `stale_live_snapshot`
- **THEN** MatchOnline logs that the stale snapshot was ignored, keeps the session active, and processes subsequent queued items without retrying that snapshot

#### Scenario: Ignore a stale score update
- **WHEN** a live-score request receives HTTP 409 with code `stale_live_score`
- **THEN** MatchOnline logs that the stale score was ignored and keeps the session active

#### Scenario: Preserve genuine error reporting
- **WHEN** an API request receives any other non-success response or a network failure
- **THEN** MatchOnline uses its existing failure state and error logging behavior

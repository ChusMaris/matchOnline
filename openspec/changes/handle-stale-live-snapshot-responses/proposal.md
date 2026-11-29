## Why

The API will reject out-of-order live snapshots and score updates with an explicit stale-response code. MatchOnline must treat that expected rejection as a discarded old payload, not as a failed import that makes the session appear broken.

## What Changes

- Recognize `stale_live_snapshot` and `stale_live_score` API responses.
- Keep the live-import session active and record an informational activity entry without retrying the rejected payload.
- Preserve existing failure handling for all other HTTP errors and network failures.

## Capabilities

### New Capabilities

- `live-import-stale-response-handling`: Handle stale score and snapshot responses from the API without marking an active import as failed.

### Modified Capabilities

None.

## Impact

- `src/background.js` API response processing and activity log.
- Background/service-worker tests for the live import queue.

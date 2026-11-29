## 1. Handle explicit stale responses

- [x] 1.1 Recognize `stale_live_snapshot` and `stale_live_score` response codes before generic non-success handling.
- [x] 1.2 Keep the matching active session active, clear its error, log the ignored stale payload, and leave success timestamps/results unchanged.
- [x] 1.3 Ensure stale queue items are discarded once and later queued requests continue processing.

## 2. Verify response handling

- [x] 2.1 Add focused background tests for stale full snapshots, stale score updates, and later queue processing.
- [x] 2.2 Verify unrelated HTTP and network errors still use the existing failure path.
- [x] 2.3 Run the targeted test suite and relevant extension checks.

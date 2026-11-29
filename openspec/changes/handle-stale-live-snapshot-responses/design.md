## Context

The API will return HTTP 409 with `code: "stale_live_snapshot"` or `code: "stale_live_score"` when an incoming live payload would lower the persisted score. MatchOnline currently treats every non-success response as an API failure, even though these two responses mean the payload was deliberately ignored and the active session can continue.

## Goals / Non-Goals

**Goals:**

- Treat only the two documented stale codes as expected discarded payloads.
- Keep an active import session active, clear its error state, and record an informative activity message.
- Drop the stale queue item without retrying it, while continuing to process later items.
- Preserve existing handling of network errors and all other API error responses.

**Non-Goals:**

- Change snapshot capture, queue ordering, score calculation, or the API contract.
- Suppress genuine server, validation, or network failures.

## Decisions

- Inspect the parsed API response code before converting a non-2xx response into an exception. Only `stale_live_snapshot` and `stale_live_score` are treated as expected stale outcomes.
- Update the same session's activity log with an ignored-stale message, leave it active, clear `error`, and do not update `lastSuccessfulAt` or `lastResult`.
- Continue the existing queue loop after recording the stale result. The item was already removed from the queue, so no retry is needed.
- Keep the generic catch path unchanged for all other responses and transport failures.

## Risks / Trade-offs

- An API could accidentally reuse a stale code for another condition → Match the exact documented codes only; all other errors remain failures.
- A stale result is not a successful persistence operation → Do not advance success timestamps or results, but keep the session active and make the discarded payload visible in its activity log.

## Migration Plan

1. Implement response-code handling and focused background queue tests.
2. Verify that stale results leave the session active and that later queued updates still process.
3. Ship this extension behavior alongside the API deployment that introduces the stale response codes. Older APIs will not return these codes and retain existing behavior.

## Open Questions

- None.

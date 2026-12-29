# ADR 0004 — Reuse encoded conversation checkpoints

- **Status:** accepted and implemented.
- **Date:** 2026-12-27
- **Supersedes:** none. Implements the persistence follow-up in [ADR 0003](0003-reuse-chat-work-during-streaming.md).

## Context

Phone-started turns persist text every 50 ms or after 4,096 characters. The
repository encoded and rewrote the entire conversation store per batch. A
synthetic 18.9 MiB history spent longer than the batch interval on a typical
checkpoint. The host must preserve revision ordering, tool sidecars, and the
last complete snapshot when a write fails.

## Decision

Cache the UTF-8 encoding of unchanged thread objects, with a 32 MiB limit on
retained encodings. Compose the existing version 2 JSON snapshot as byte fragments.
Write those fragments to one private temporary file, then atomically replace the
snapshot. The writer continues after a short write, including one that ends
inside a fragment. The app advances revisions and notifies clients after
committing. It drops cached encodings when the store path changes.

A selected-thread Remote Workspace snapshot uses targeted chat metadata to check
project access before projecting the transcript. The host flushes pending
text before taking the snapshot. Orderly shutdown also checkpoints pending
remote text before stopping the host.

## Tradeoffs

The original snapshot and tool sidecars remain the recovery format. The process
retains encoded bytes in memory and rewrites a full snapshot on disk. Cold
writes and stores larger than the cache can spend longer encoding. Storage
contention can still push a write past 50 ms. A delta journal would need a
single writer tied to the actual store path and replay tests for interrupted turns.

## Verification

Run `node scripts/benchmark-phone-checkpoints.mjs` with a supported Node version.
The script creates and removes its synthetic store and measures 32 checkpoints
per case. It accepts a previously bundled conversation module as an optional
argument for the baseline. Across three paired disk runs, the median checkpoint
fell from about 72 ms to 19 ms. A memory-backed filesystem run measured 74 ms
and 14 ms respectively. Both restored the exact streamed answer and revision.

Run `npm test` for alternating thread updates, Unicode across chunks, sidecars,
write failure and retry, and isolation between store paths. Run
`npm run test:hag-ui -- --remote-turns` to verify the renderer receives
phone-started text, steering, and terminal state through the existing IPC flow.

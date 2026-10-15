# Beholdd execution limits

Antimatter reads `execution_limits.max_evaluated_tokens` from each `/v1/models`
entry and retains it as the source-scoped `Model.maxEvaluatedTokens`. This is the
running backend's capacity, separate from the checkpoint's context window and
the user's context preferences. It is not a Model Library edit field.

A positive safe integer sets the cap. An explicit `null` clears a previous cap;
an omitted field leaves the last observed value intact. Malformed advertised
limits fail discovery without replacing a valid catalog. Source creation,
refresh, public source projection, model renaming and downloaded-model metadata
decoration preserve the value. Refresh existing sources to obtain new limits.
Null or absence does not assert unlimited context: normal context metadata,
preferences and exact server admission still apply.

Startup and manual refresh share the same observation checks. A source removed,
retargeted, recreated or given a different credential/protocol while discovery
is pending cannot be overwritten by that old response. A later refresh also
supersedes an earlier one, even when the later probe fails. Current Library
edits survive a successful refresh. Caps are stored with the exact source/model
catalog; they are not copied from sibling models or checkpoint metadata. When
manually repointing an entry in `sources.json`, discard the old observed caps
and refresh the new endpoint.

The shared profile resolver applies the cap after context overrides, published
model guesses and server context metadata. Interactive chat, agents,
orchestration and recovery use those effective budgets. A C128 source therefore
has an effective context of at most 128 and, by default, a 32-token reply
reservation. Without tools its estimated prompt budget is 86 tokens, including
the existing ten-percent planning margin. Capped budgets do not inherit the
ordinary 512-token floors; tools can exhaust the prompt budget down to zero.
Overrides can make a budget smaller, but cannot lift the server ceiling.
At the currently qualified C2048 capacity, the default output reservation is
512 and the no-tools prompt budget is 1382. Selected workload instructions,
thinking settings and smaller output preferences remain effective. A narrower
local engine allocation applies as well. Editable workload IPC returns saved
preferences without the temporary cap, so editing instructions cannot persist
a reduced runtime budget over the user's settings.

The OpenAI-compatible provider also checks the complete request before source
preparation, tracking or HTTP transmission. This covers direct chat, streamed
turns, summaries and stop reports that do not all pass through the same fitter.
The estimate includes message content, historical tool calls and current tool
definitions. An oversized request returns an actionable `context_length_exceeded`
error without deleting system instructions or the current user message.

Explicit output limits are preserved or refused, never silently reduced at the
provider boundary. When a capped request omits `maxTokens`, the provider also
omits `max_tokens`, allowing Beholdd to choose the remaining allowance after
exact tokenization. Sources without an advertised fixed cap retain their
existing fallback behavior.

The estimate is not a tokenizer or proof of exact fit. Beholdd's admission rule
is `prompt_tokens + max_tokens - 1 <= max_evaluated_tokens`, using its rendered
chat prompt, tool schemas and assistant prefix. The server's HTTP 400 refusal
remains visible without a retry or backend switch when an estimate was too low.

The normal editor grounding already exceeds C128. This integration makes the
budget and refusal accurate; it does not make a full coding conversation fit
into that capacity. The next runtime integration needs enough qualified context
for the editor's required instructions and tools. Native Anomalous transport,
model quality and production performance are outside this change.

Regression coverage uses synthetic catalog and completion transport with the
real discovery, profile, context and provider implementations. It covers cap
updates, null clearing, malformed values, preference limits, complete request
guards, exact-server refusal propagation and the discovery-to-request path.
These tests do not load a model or execute GPU inference.

The original implementation was retained on branch `codex/hag-execution-limits`
at `78147b7`, where October 4 validation passed 189 targeted tests across 17
suites and the TypeScript check. October 15 integration adapts it to the current
workload, thinking-control, metrics and source-refresh implementations. Additional
regressions cover saved preferences, local allocation, overlapping discovery,
source/model isolation and reasoning-model output fields. Verification uses
serial bounded services with a 2 GiB memory limit and swap disabled.

October 15 validation passed **210 tests across 19 test files** and the full
TypeScript project check. The external runner initially could not resolve
Electron for one existing metrics suite; after correcting its module search
path, that suite passed separately. No assertions failed. Peak contained memory
was 715,280,384 bytes and peak Tctl was 67.875°C, with zero recorded memory
events or swap. All three check services/cgroups retired. No model, GPU workload
or Electron application ran. Logs and receipts are retained under
`work/hag-editor-execution-limits-20261015` in the HAG development task.

# ADR 0001 — Models own named workloads; orchestration profiles compose them

- **Status:** accepted, not yet implemented
- **Date:** 2026-10-09
- **Design detail:** [model-workloads-and-orchestration.md](../model-workloads-and-orchestration.md)
- **Supersedes:** nothing. First ADR in this repository; `docs/adr/` is established by it.

This record exists so the work can be resumed by someone — or some session — that was not present
for the conversation. **Progress and resumption state** below is the part to read first and the
part to keep current.

## Context

The word *profile* names two unrelated things, on one IPC prefix:

- `profiles:get` / `profiles:set` / `profiles:storeInfo` → per-model settings in
  `src/main/modelProfiles.ts`, stored as `overrides[providerId:modelId]`: exactly one anonymous
  override per model.
- `profiles:list` / `profiles:select` / `profiles:rename` / `profiles:setMode` → global
  orchestration profiles in `src/main/agents/profiles.ts`, YAML files binding
  `roles{role → {provider, model}}`.

The Model Library renders model cards with an **Agent routing** section directly beneath. Its own
text says those profiles "are global and do not replace the chat model selected above" — accurate,
and still read as *these belong to the model above*. It was read that way by the project's own
author, which is the strongest available evidence that the information architecture is wrong
rather than under-documented.

Confirming evidence: on `exec-kobold` the orchestration profiles were hand-renamed to `Default`
and `Orchestrated`. Those names describe **how the coder is served** — one wide window versus six
narrow ones — not which model takes which agent role. The thing the names wanted to be is a
per-model workload, and there is nowhere to put one.

A third force: the difference between those two names is not prompt settings at all. It is
`--ctx-size` and `--parallel` in a systemd unit, switched by a `coder-mode` script that exists
only because the served window and the window recorded in `sources.json` must agree and nothing
enforces it.

## Decision

Adopt three levels, each answering one question.

1. **Model** — *what inference is available.* A source plus a served model id. Owns endpoint,
   protocol, engine, architecture, quantization, and the window the server reports. Substantially
   unchanged.
2. **Workload** — *how that model is used.* What `ModelProfile` becomes: 1..many per model, each
   with `id`, `name`, `description`, one marked default. Launching one sets the chat model and
   applies its settings in a single action.
3. **Orchestration profile** — *who runs what.* Keeps its role table, but slots bind a
   **workload** rather than a bare `(provider, model)` pair, surfaces its `description`, and has
   explicit load semantics: loaded profile applies its bindings, no profile means a straight run
   on the chat model.

Further decisions:

- **Split the IPC namespace** into `model-workloads:*` and `orchestration:*`. The shared prefix is
  the original cause; leaving it invites the confusion back.
- **One Models page.** Orchestration leaves the sidebar; the Agent routing section is replaced by
  a workload view bound to the selected model, with orchestration profiles as their own section
  one level up.
- **Distribution becomes a workload property**, not a source-level fact, so one checkpoint can be
  local in one workload and striped in another — which `local-deepseek-v4-flash` and
  `stripe-deepseek` express today only by being two unrelated entries.
- **YAML remains the format of record** for orchestration profiles. They are deliberately
  hand-editable and version with the project; a UI that could only round-trip its own writes
  would be a regression.
- **Nothing breaks on first launch.** Migration is specified below and is mandatory, not optional.

## Consequences

Accepted costs:

- A store migration and an IPC rename, touching `modelProfiles.ts`, `agents/profiles.ts`,
  `index.ts`, the preload surface, renderer types, `ModelLibrary.tsx`, `ModelProfiles.tsx`, and
  the settings navigation.
- `ThinkingControl` and `ModelProfiles` both call `profiles.get/set` and must move to the new
  namespace. The thinking level becomes a workload field rather than a per-model one, so a model
  can be high-effort in one workload and off in another — an improvement, but it changes where
  the value lives.
- Stage 4 ships a UI with nothing behind it until stage 5. It must therefore read a static list of
  configured boxes before it polls anything, and must not imply liveness it cannot observe.

Deliberately deferred: the node agent (stage 5) is its own project — protocol, inter-box
authentication, resumable and verified weight transfer, and a liveness model that cannot wedge the
UI when a box is down.

## Progress and resumption state

Keep this current. A stage is `done` only when typecheck and `node scripts/test.mjs` are green.

| stage | content | depends on | status |
| --- | --- | --- | --- |
| 0 | This ADR and the design doc | — | **done** |
| 1 | Workload store: 1..many named per model, one default; IPC split; migration | — | **not started** |
| 2 | Models page: model list + workload view; Agent routing section removed | 1 | not started |
| 3 | Orchestration v2: slots bind workloads, description surfaced, explicit load | 1, 2 | not started |
| 4 | Distribution as a workload property, with a node list | 1, 3 | not started |
| 5 | Node agent: liveness, capacity, assignment, weight transfer | 4 | not started |

**Next action:** stage 1. Specifically, in order:

1. Change `modelProfiles.ts` from `overrides[providerId:modelId] → ProfileOverride` to
   `overrides[providerId:modelId] → { defaultId, workloads: Record<id, Workload> }`, where a
   `Workload` is today's `ProfileOverride` plus `id`, `name`, `description`.
2. Write the migration: an existing override becomes one workload named `Default`, marked default,
   with no settings change. A store with no overrides needs no workloads.
3. Split the IPC: `model-workloads:list|get|create|update|remove|setDefault` and
   `orchestration:list|select|location|rename|setMode`. Update preload and renderer types.
4. Point `ThinkingControl` and `ModelProfiles` at the new namespace, reading the default workload
   so behaviour is unchanged until stage 2 exposes the rest.
5. Tests: migration from a real pre-change store; many workloads per model; the default always
   resolvable; removing the default promoting another; the orchestration store untouched by all
   of it.

**Migration contract** (stage 1 must satisfy all of it):

- Each existing per-model override becomes that model's single workload, named `Default`, marked
  default, settings byte-identical.
- Each orchestration profile keeps `id`, `name`, `description`. Each role binding
  `{provider, model}` resolves to that model's `Default` workload.
- A model with no override gets no workload rows; the effective profile stays what
  `savedProfileFor` computes from catalog and server facts today.

## Open questions

Blocking stage 1:

- **Q3 — do workloads hang off a model or a `(source, model)` pair?** The same checkpoint served on
  two boxes is two sources today. Off the pair, a striped and a local variant cannot share a
  workload; off the checkpoint, they can, and the source becomes part of the workload's
  distribution. This decides the store key, so it cannot be deferred past stage 1.

Blocking stage 3 or later, safe to defer:

- **Q1 — does a workload carry serving configuration** (slot count, window, KV cache type) or only
  prompt-side settings? Carrying it would retire the `coder-mode` script and the hand-kept
  agreement between served and recorded windows, but makes Antimatter responsible for restarting
  servers it did not spawn — today it only manages `llamaVulkan` and `beholdd`, not external
  systemd units. Middle path on the table: a workload *records* its expected serving
  configuration and warns on disagreement without acting.
- **Q2 — what happens when a launched workload's server is configured differently?** Refuse, warn,
  or reconfigure. Q1 in concrete form.
- **Q4 — does loading an orchestration profile also set the chat model** from its `default` slot?
  It makes "load a workflow" one action, at the cost of silently changing which model answers next.
- **Q5 — where does `mode` (local/distributed/provider) come from** once distribution is a
  workload property? Currently a profile-level tag used for filtering; would become derivable.

## Machine state this was designed against

`exec-kobold`, 2026-10-09. Not part of the decision; recorded so a later reader knows what the
examples refer to. None of it is in the repository.

- `llama-coder.service` — Qwen3-Coder 30B Q8_0, port 8086, mode switched by `~/.local/bin/coder-mode`
  (`pool` 6×32,768 f16 · `maxctx` 1×262,144 f16 · `maxctx2` 2×262,144 q8_0).
- `llama-omni.service` — Qwen3-Omni 30B Q8_0 + projector, port 8081, 2×16,384.
- `llama-deepseek.service` — down since an oom-kill on 2026-10-08; cannot coexist with the above.
- Orchestration profiles in `~/.antimatter/profiles/`, renamed `Default` and `Orchestrated`.

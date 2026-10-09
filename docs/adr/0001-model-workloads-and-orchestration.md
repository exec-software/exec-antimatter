# ADR 0001 — Models own named workloads; orchestration profiles compose them

- **Status:** accepted; stage 1 and workload selection implemented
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

## What a workload is, in the author's words

Worth recording verbatim in substance, because it is the clearest statement of the intent and it
settled two open questions at once.

A workload is a **modular unit that can be assigned**. Names are the author's labels and carry no
mechanism: `Default` was simply what one of them was called, and a DeepSeek workload tailored to
image generation sits beside it as a peer. Taking a hypothetical Omni that could code, see and
hear equally well, that one model would own `image`, `audio`, `coding 32k` and `coding 64k`.

Two things follow:

1. **Each is launchable on its own.** "If all I want is a single Omni running 32k, run that." So a
   workload is selected, not configured-and-left — which answers Q6.
2. **The new section composes several.** An orchestration profile is for the *more than one* case:
   `coding 32k` from Omni in one slot, an audio workload from another model in another. Loading
   the profile loads them all.

And on subagents: *"I think that's more server based, so maybe that goes to settings."* That
answers Q1 — a workload does not carry serving configuration. Slot count belongs with the
inference servers in Settings, because it is a property of the process, not of a way of using it.

Note that `coding 32k` and `coding 64k` need no server change: a server serves a maximum and a
workload chooses how much of it to use. Both are valid against one server holding 262,144.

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
| 1 | Workload store: 1..many named per model, one default; IPC split; migration | — | **done** |
| 1b | Workload selection: `workloadId` in the chat choice, resolution honours it | 1 | **done** |
| 2 | Models page: model list + workload view; Agent routing section removed | 1 | **not started** |
| 3 | Orchestration v2: slots bind workloads, description surfaced, explicit load | 1, 2 | not started |
| 4 | Distribution as a workload property, with a node list | 1, 3 | not started |
| 5 | Node agent: liveness, capacity, assignment, weight transfer | 4 | not started |

**Next action:** stage 2, the UI. The store, the IPC and selection are all in place; nothing surfaces the new level yet.

1. `ModelLibrary.tsx`: on selecting a model card, render a workload list beneath it from
   `modelWorkloads.list`, with create / rename / describe / set-default / remove and a settings
   editor per workload. `ModelProfiles.tsx` is the existing editor to lift, and it currently
   edits only the default workload.
2. Remove the **Agent routing** section from beneath the model list and move orchestration
   profiles into their own section on the same page, one level up from workloads.
3. Drop orchestration from the settings sidebar once the Models page carries it.
4. Each workload row needs a **Launch** action calling `model.set(providerId, modelId, workloadId)`.
   The plumbing exists and is tested; only the control is missing.

**What stage 1b landed:** `ModelChoice` gains an optional `workloadId`, validated on read and
write so garbage degrades to the default rather than being stored. `resolve()` takes a
`workloadId` and falls back to the model's default when it names one that is gone, so deleting a
workload cannot break a conversation that used it. `profileFor` reads the live selection, and
`model:set` accepts a third argument. `hasWorkload` exists for callers that need to say a chosen
workload is missing rather than quietly differ. Two tests cover resolution by name, fallback on
deletion, cross-model isolation, and malformed-id rejection.

**What stage 1 landed** (commit on master, 2026-10-09):

- `src/api/modelWorkloads.ts` — `ModelWorkload`, `WorkloadSettings`, `ModelWorkloadsView`, and
  boundary validation shared by store, IPC and renderer.
- `src/main/modelProfiles.ts` — store v2 `models[providerId::modelId] = { defaultId, workloads }`,
  with `adopt()` accepting both shapes. `resolve()` and `setOverride()` act on the default
  workload, so behaviour is unchanged. New: `listWorkloads`, `createWorkload`, `updateWorkload`,
  `removeWorkload`, `setDefaultWorkload`, `storedModels`.
- IPC split: `model-workloads:resolve|setDefaultSettings|storeInfo|list|create|update|remove|setDefault`
  and `orchestration:list|select|location|rename|setMode`. No `profiles:` channel remains.
- Renderer call sites moved: `ThinkingControl.tsx`, `ModelProfiles.tsx`, `ModelLibrary.tsx`.
- `test/model-workloads.test.ts` — 10 tests: migration from a real v1 store, many workloads per
  model, id collision, default promotion on remove, replace-not-merge updates, clearing
  behaviour, corrupt-entry tolerance, unreadable store, and boundary validation.

Resolved while implementing:

- **Q3 — workloads hang off a `(source, model)` pair.** The v1 key comment already made the
  argument: "so the same model name on two servers stays separate". What a model can do is a
  property of the server holding it, so the same weights behind two endpoints are two
  capabilities. Checkpoint-level grouping, if distribution needs it, is additive in stage 4.
- Settings validation accepts out-of-range numbers and lets resolution clamp them. An existing
  test asserts `maxToolCallsPerMessage: 0` is storable and reads back as the default, so
  validating ranges at the boundary would have been stricter than the store it replaced.

**Migration contract** (stage 1 must satisfy all of it):

- Each existing per-model override becomes that model's single workload, named `Default`, marked
  default, settings byte-identical.
- Each orchestration profile keeps `id`, `name`, `description`. Each role binding
  `{provider, model}` resolves to that model's `Default` workload.
- A model with no override gets no workload rows; the effective profile stays what
  `savedProfileFor` computes from catalog and server facts today.

## Open questions

Blocking stage 3 or later, safe to defer:

- **Q2 — should a workload warn when it wants more window than the server serves?** Q1 settled
  that a workload holds no serving configuration, so a workload asking for 64k against a server
  serving 32k is resolvable — `withEngineContext` already clamps it — but silently. Warning is
  cheap and would have caught the kind of drift `coder-mode` exists to prevent.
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

# ADR 0001 — Models own named workloads; orchestration profiles compose them

- **Status:** accepted; stages 1–4 implemented. Stage 5 partially: local capacity only, by design — see below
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
| 2 | Models page: model list + workload view; Agent routing section removed | 1 | **done** |
| 3 | Orchestration v2: slots bind workloads, description surfaced, explicit load | 1, 2 | **done** |
| 4 | Distribution as a workload property, with a node list | 1, 3 | **done** |
| 5 | Node agent: liveness, capacity, assignment, weight transfer | 4 | **partial** — local capacity done; the agent is deliberately not built |

**Next action:** the remote half of stage 5, which needs a decision before it needs code. See
**Stage 5: what was built and what was not** below. This is the one stage that is its own
project, and the only one that needs anything built outside this repository's existing shape.

What stages 1–4 already give it: a roster of boxes with liveness (`src/main/nodes.ts` over
recipe peers), a workload that records which boxes it expects, and `recipes.ensurePeers`, which
already probes a peer and can run a configured command to bring it up.

What is genuinely missing, in dependency order:

1. **Capacity reporting.** A box's free VRAM and which weights it already holds. Nothing reports
   this; the roster can only say whether a port answers.
2. **An agent protocol.** `peerAnswers` is a TCP connect, which proves a port is open and nothing
   else. Capacity and inventory need something that answers questions.
3. **Authentication between boxes.** Not optional and not to be improvised. The existing device
   pairing for phones (`remoteIpc`, pairing codes, revocable devices) is the model to follow
   rather than a new scheme.
4. **Weight transfer.** Resumable and verified. The hub download queue already does exactly this
   for Hugging Face, including SHA-256 verification and resume, and is the right thing to reuse.
5. **Applying a workload's boxes.** Only once the above exist can selecting boxes do more than
   record them — and it still runs into the same question as slot count: Antimatter restarts
   engines it spawned, not external systemd units.

**What stage 4 landed:**

- `src/api/nodes.ts`, `src/main/nodes.ts` — the roster, read from the peers that **recipes
  already declare** rather than from a new store. Recipes exist because a model that does not fit
  one machine is the same request with a precondition; they carry host, port, an optional start
  command and a probe. Two recipes naming one box collapse to one node keeping both reasons.
- `nodes:list` probes every box in parallel, so a roster of four down boxes costs one timeout
  rather than four. `nodes:storeInfo` points at the recipes directory.
- `WorkloadSettings.nodes` — `host:port` keys, validated by the same rule as a preset's RPC
  target so a stored value can never become an injected runtime flag. Capped at 16, deduplicated.
- A Distribution section in the workload editor listing boxes with live status
  (`answering` / `down · startable` / `down`), and saying plainly that selection is **recorded,
  not applied**: the runtime takes RPC peers on the command line, so this reports rather than
  reconfigures.
- 5 tests: roster merging, probe-throws-is-down, empty roster, key validation, and workload node
  storage including injection and cap rejection.

Q5 is still open in substance: `mode` could now be derived from a workload's boxes, but
`profileDeployment` continues to derive a profile's category from its bindings and nothing reads
`WorkloadSettings.nodes` for that yet.

**What stage 3 landed:**

- `RoleBinding` carries `workload: string | null`. The short `role: model-id` form still means
  "whichever source serves this, on its default workload", because these files are hand-edited
  and version with the project. A malformed workload id degrades to null rather than failing the
  profile — a typo should not take a whole workflow out.
- `serialized()` writes `workload` through, and keeps the short form where it says everything.
  A test caught this: without it every profile saved from the UI silently lost its workloads.
- `agentProvider` and `resolveProvider` take a workload, so a bound slot resolves under it. An
  agent that pins its own model does **not** inherit the role's workload: that workload belongs
  to a model it is not using.
- `orchestration:save` and `orchestration:remove`. Save validates the source, the model and the
  workload all exist, because an unresolvable binding otherwise surfaces at dispatch on whichever
  agent happened to be first. It refuses to rewrite a built-in, since `save()` re-serialises and
  would drop a hand-written file's comments.
- `OrchestrationEditor.tsx` — name, description, category, and a slot table whose rows pick a
  model and then one of its workloads, with workloads fetched per model on demand.
- Loading a profile adopts its `default` slot as the chat model (Q4, all-in-one). Role chips show
  the workload. Built-in profiles get Rename but not Edit slots.

**What stage 2 landed:**

- `renderer/src/components/hub/WorkloadPanel.tsx` — a model's workloads with Launch, New, Edit,
  Make default and Remove, plus an inline editor for window, reply ceiling, tool calls, thinking,
  compaction and the standing brief. Deliberately no slot count: that is the server's, in
  Settings.
- `ModelCard` gains `inspecting`/`onInspect`; the model name is now the affordance that opens the
  panel. Inspecting is page state, separate from the chat selection, so looking at a model's
  workloads cannot change which model answers next. A selected card keeps the primary ring; an
  inspected one gets an accent edge.
- The panel renders between the model grid and the orchestration section, resolved from the live
  entry list each render so a card that vanishes takes the panel with it.
- **Agent routing** is renamed **Orchestration profiles** and re-described as one level up from
  the workloads above, which is the misreading this ADR exists to fix.
- `onUseModel` carries an optional `workloadId` through `HubPage`, `App.handleSelectModel` and
  `saveModelChoice`, so Launch is a real selection.

Step 4 of the old plan — dropping orchestration from the settings sidebar — was a no-op:
`SETTINGS_SECTIONS` never had an orchestration entry. The UI only ever lived in the Model Library.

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

## Stage 5: what was built, and what was deliberately not

**Built.** The local box is always in the roster, with real accelerator capacity read from the
driver through the same `vitals/sources.ts` readings the Vitals panel uses — `mem_info_vram_*`
from amdgpu sysfs, or `nvidia-smi`. Several devices sum; one that publishes nothing stays
*unknown* rather than counting as zero free. It sorts first, because the box you are sitting at
is never the uncertain one. That makes stage 4's Distribution section mean something today
without any new network surface.

**Not built: the remote agent.** A remote entry reports `memoryFree: null` and
`memoryTotal: null` on purpose. `recipes.peerAnswers` is a TCP connect — it proves a port is open
and says nothing whatever about capacity — and reporting a figure derived from that would be a
number nobody measured, which this project refuses elsewhere for the same reason (see the
served-window note in `model-provenance/qwen3-omni.md`).

Finishing it means standing up a daemon on other people's machines, and the pieces are not
equally safe to improvise:

| piece | state |
| --- | --- |
| capacity + weight inventory | needs an endpoint that answers questions, not a port that opens |
| **authentication between boxes** | **must be designed, not improvised** |
| weight transfer | reuse the hub download queue: already resumable and SHA-256 verified |
| applying a workload's boxes | runs into the slot-count question — Antimatter restarts engines it spawned, not external systemd units |

The authentication row is why this stops here rather than shipping something that looks finished.
An agent that answers "how much memory have you got and which checkpoints do you hold" to
whoever asks is an inventory of a private machine exposed on a LAN; one that accepts "fetch these
weights" is worse. The existing phone pairing — `remoteIpc`, a pairing code the person approves,
revocable devices — is the model to follow, and following it is a design decision for the
project's author rather than something to infer from a stage table. The honest status of a daemon
written on inference in a single pass is *untrusted*, and shipping it under a "done" tick would
be the kind of claim the rest of this repository is careful not to make.

What exists already and should be reused rather than rebuilt: `recipes.ensurePeers` probes a peer
and can run a configured command to bring it up, `nodes.ts` merges and ranks the roster, the hub
queue does verified resumable transfer, and the pairing flow does inter-device trust.

## A naming collision worth fixing separately

`workload` now means two things in this repository, which is the same mistake as `profiles:`
and should not be left to settle:

- `src/api/workloads.ts` + `src/main/workloads.ts` — the **prepared download catalog**: pinned,
  SHA-256-verified checkpoints offered by the setup wizard and the Models → Workloads tab.
- `src/api/modelWorkloads.ts` — ADR 0001's **named way of using a model**.

They are unrelated. The catalog ones are downloads; these are configurations. Renaming the
catalog to something like *prepared downloads* would touch the setup wizard, its docs and its
tests, so it is deliberately not bundled into this ADR — but it is a real follow-up, and the
longer both names persist the more likely someone reads one for the other.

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

# Model profiles and engine configurations

> Publication note: host labels and local storage paths are anonymized. Raw workstation
> captures are not distributed with this note; historical measurements retain their original
> scope and are not a fresh qualification of another machine.


Open **Models → Library**, expand a model, and select a profile. Its **Runtime** section holds the saved engine configuration alongside its prompt, request limits, and connection. Supported local llama.cpp user services expose separate saved configurations for the same model, so copying a profile does not duplicate its weights, source, or model ID.

Enable **Keep an engine configuration with this profile** and save to capture the current service command if it has not been captured before. Capture preserves a protected **Straight shot** baseline and creates an editable **Orchestration** copy with two slots and up to 32,768 context tokens per slot. The profile receives its own saved copy. Capturing and saving do not change the running engine.

Select a profile to edit its name, **Context per slot**, **Parallel slots**, and available quantization. Use **Copy profile** to preserve a configuration before changing it. The original baseline and the active engine configuration are protected. Runtime edits are staged in a copy before the prompt profile is linked to them, so a failed save preserves the previous allocation.

Choose **Use in this chat** to apply the saved engine configuration and then select its prompt profile. Selection changes only after the engine verifies the allocation. Applying Straight shot restores the original service command and removes only Antimatter's own runtime override. Agent routing bindings stay the same. **Refresh** retries a failed status read or checks whether a busy engine is now idle without discarding unsaved profile edits.

The **Connection and distribution** section retains the exact source/model identity, discovered-node selection with reachability and measured memory, manual peer addresses, and model metadata. Peer selection records the expected hosts; the engine's RPC configuration still needs to match. **Model information** also contains Hide/Restore and removal of explicitly declared models. Neither removes weight files.

Context is per slot: 32,768 tokens × 2 slots allocates a 65,536-token pool. More slots allow concurrent inference requests, including subagents; additional requests queue at the engine. They do not create agents automatically. The prompt budget used by chats, delegated agents, and orchestrated runs is capped to the active engine's context, even if an older prompt override was larger. A reduced allocation also caps the reply reservation to one quarter of that context so project instructions and tool results still fit. Switching back restores the original capacity and reply budget without rewriting saved preferences.

## Changing models within a chat

Stop the current response, choose a model, then send a message or use **Continue**.
Selection alone does not start inference. The next request starts the selected
app-managed engine and retires idle app-owned siblings automatically. Stop also
cancels cold startup; the next engine waits for owned startup cleanup to finish.
Readiness is refreshed before deciding that an older service is still running.
A service started outside Antimatter remains externally owned and is not stopped
on behalf of another model.

Conversation history and tool results carry forward. Every request is fitted to
the selected model's current context and output limits. When history must be
compacted, the summary request also fits that destination window. The original
visible conversation remains available. A mandatory prompt that cannot fit still
requires a shorter request or a larger model.

Service failures appear as toasts and in the chat's collapsed **Diagnostics**
audit. They are saved separately from assistant prose and excluded from model
context. Partial generated responses remain intact; cancellation and runtime
pause notices likewise do not become assistant messages.

## Steering an active response

A typed steering note waits for the next generation/tool boundary. **Steer now**
interrupts generation and pending approval, then resumes with the correction;
a tool already executing can finish first. Sending another pending note explicitly
replaces the queued one. Receipts inside the transcript distinguish queued,
replaced, cancelled, and **Added to agent context**. The latter records delivery,
not a guarantee of model compliance. Stop preserves any undelivered note for review.

Human directions remain in chronological order across tool calls, including
Stop followed by a new prompt. Compaction preserves the latest human direction
and carries bounded quotations of earlier human constraints beside the tool digest.
Automatic continuation and background reports do not replace that direction.
Delivered typed and spoken notes can be recovered from saved history if the
expanded tool transcript is unavailable.

## Switching and recovery

Changing context allocation requires an engine reload, which can take time for a large model. Antimatter requires chats, agents, and inference requests to be idle before switching, then verifies the engine's model, context, and slot count. New model requests are held out while a switch is in progress. The engine's own slots must also be idle, including requests from other clients.

Failed activation restores the previous configuration when it can do so safely. A failed restoration blocks inference through the saved profile until the engine is verified again. A durable pending-switch record protects prompt budgets if the application exits between reloading the model and saving the new active selection.

Runtime profiles currently support direct loopback HTTP endpoints served by user-owned Linux systemd services whose main process is `llama-server`. Unsupported or remote providers display a reason instead of controls that merely change a label. Registration verifies the service, executable, model, and endpoint; later switches refuse unexpected changes to the original unit, other drop-ins, or the executable. Antimatter never accepts a service command from a model or renderer.

Profiles and their private service bindings live in `model-runtime-profiles.json` under Electron's user-data directory. The temporary service override is `zz-antimatter-runtime-profile.conf` in that service's user drop-in directory. Other service configuration files remain intact.

## DeepSeek on host B

The existing `local-deepseek-v4-flash` source now has these independent profiles:

| Profile | Context per slot | Parallel slots | Total context |
| --- | ---: | ---: | ---: |
| Straight shot | 131,072 | 1 | 131,072 |
| Orchestration | 32,768 | 2 | 65,536 |

On October 8, 2026, the orchestration configuration passed a live two-request smoke test using the existing DeepSeek V4 Flash 0731 UD-Q2_K_XL model. Both requests completed successfully. Straight shot was then restored and verified, with the original service file unchanged. This checks basic concurrent inference; it is not a maximum-context endurance benchmark.

# Personalization, model setup, and inference diagnostics

On a new installation, Antimatter opens a three-step setup wizard: your profile, your
assistant, and model workloads. Every step can be skipped. An interrupted first run resumes;
existing installations keep their configuration and can open the wizard from **Settings →
General → Your assistant → Open setup wizard**.

## Your assistant

Set a name and a personality or working style in **Settings → General → Your assistant**.
The name appears in the composer, and both fields become part of the main assistant's prompt
on its next request. Specialist agents retain their own role instructions. These preferences
do not change tool permissions. Like your About you profile, they are saved locally and sent
to the model you choose when it answers a conversation.

## Model Library

The three filters apply to both model cards and agent-routing profiles:

- **Local:** a model running on one computer, including a self-hosted source reached over a LAN.
- **Distributed:** a model using configured peers or explicitly assigned to this category.
- **Provider:** hosted/BYOK sources.

Use **Rename** directly on a card. **Edit settings** includes the card's category, model
metadata, instructions, context/output limits, tool-batch limit, compaction, and supported
thinking levels. The model's API identifier stays unchanged. **Hide** removes a card from the
ordinary view; enable **Show hidden models** to restore it. Server refreshes preserve these
choices. Removing an explicitly declared model removes its catalog entry, not its weight files.

Thinking controls appear only for recognized source/model combinations. **Default** leaves
the server's behavior unchanged. Other levels use the relevant protocol's effort or token-budget
control. Available levels vary by model; a model without an exposed thinking control does not
receive an invented parameter. Changes apply to subsequent requests using that model profile,
including agent and orchestrator runs.

## Tested workloads

The wizard offers pinned Qwen3-Coder 30B, DeepSeek V4 Flash 0731, and MiMo V2.6 Flash RL
downloads. Each card identifies its memory requirements, engine, and scope of previous testing.
See [workload provenance](model-provenance/setup-workloads.md) for exact pins and limits.

Downloads use the normal Hub queue, with resume, disk-space checks, and SHA-256 verification.
After verification, **Set up workload** creates its model card and runtime profile. MiMo requires
RPC peer addresses supplied by you; the other presets can also use peers. Peer runtimes must be
started separately with a matching llama.cpp build. Developer network addresses are never copied
into your settings.

Selecting a configured workload starts the bundled Vulkan router; its first request loads the
model. Antimatter refuses to replace an app-managed workload that is still serving another
request. No model download, peer provisioning, or inference starts just by opening the wizard.

## Inference debug overlay

Use the activity icon in the conversation header to toggle **Inference debug**. It remembers
whether it is open. Each request within a tool loop has its own measurements; the request
selector lets you inspect previous rounds from this session, and the copy button exports the
timing records as JSON.

**Observed TTFT** measures the first text, reasoning, or tool fragment received by the app.
It is not a claim about a server's hidden first token. Prefill time/speed, decode time/speed,
input/output counts, reasoning tokens, and cached tokens are shown only when reported by the
server. An em dash means unreported. These measurements are separate from the older approximate
text-throughput display. The overlay stores bounded session diagnostics, not prompts or responses.

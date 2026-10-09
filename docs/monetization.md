# Monetization

Status: discussion notes, 2026-10-08. Not a decision, a commitment, or a plan of record.

This records options for charging money for Antimatter, the reasoning behind each, the selling
points that justify a price, and the constraints discovered while reading the tree. The governing
requirement is that nothing here may be invasive in the way game DRM is invasive.

## The test for "not invasive"

The objectionable thing about DRM is not that money changed hands. It is that the software begins
working against the person running it: it phones home to decide whether to start, it fingerprints
the machine, it fails when the network fails, and it treats its owner as a suspect.

So the test applied throughout this document is: **does the paid thing add something, or does it
withhold something the binary could already do?**

Antimatter's value is "your code, your keys, your machine, works offline." BYOK keys live in the OS
keyring, memory lives in `~/.antimatter`, and the bundled Beholdd path runs with no network at all.
Any mechanism that contacts a server to decide whether the application may run contradicts the
product itself and breaks air-gapped use, which is the one capability nothing else on the market
has. That rules out online activation, hardware fingerprinting, usage metering, and proxying BYOK
traffic to take a cut of token spend. It does not rule out charging money.

## Licensing audit: clear to sell

Checked against `releases/THIRD_PARTY_NOTICES.md` and `releases/licenses/`. Nothing in the
packaged payload blocks commercial sale.

| Component | License |
| --- | --- |
| Electron, React, CodeMirror 6, xterm.js, node-pty, MCP TypeScript SDK, react-markdown, js-yaml, ws, node-qrcode | MIT |
| Lucide React | ISC |
| Chromium and bundled components | BSD-style, inventoried as `LICENSES.chromium.html` |
| llama.cpp b11223 Vulkan runtime | MIT |
| Beholdd | Apache-2.0 (ours) |
| Displacer | MIT (ours) |
| AndroidX CameraX, ZXing Core | Apache-2.0 |

No copyleft and no non-commercial clause anywhere in the graph. The pinned Qwen3-Coder-30B-A3B-Instruct
checkpoint is Apache-2.0 and, importantly, **is not embedded in the application archive** —
`install.sh` fetches it from Hugging Face — so selling the package is not redistributing model
weights.

Two open items before selling anything:

- The SBOM and machine-checked license inventory that `THIRD_PARTY_NOTICES.md` already requires
  "before promotion beyond alpha."
- An EULA. There is no `LICENSE` file in the repository at all. Default all-rights-reserved is
  correct while the repository is private, but a sale needs terms.

## The binding constraint: no stranger can install Antimatter

This is more important than any pricing question and everything else depends on it.

- The repository is private.
- The GitHub release is invite-only; anonymous asset URLs return `404`.
- The managed feed is `smb://releases.example.invalid/releases/antimatter`, reachable only from the team
  LAN or VPN.

There is currently no path by which a person who is not on the team gets a running copy. Months of
daily use is real evidence that Antimatter is better than what is on the market, but it is evidence
from one workflow on one stack. Whether "better for us" generalizes cannot be reasoned out; it has
to be observed. Getting a handful of outside users is cheap, reversible, and a precondition for
every option below.

## The cost of monetizing an internal tool

Worth choosing deliberately rather than discovering later. The reason Antimatter beats Cursor here
is substantially that it is shaped to this stack and these habits. Outside users arrive with
different habits and the pull to generalize is strong; internal tools frequently get worse when
they start serving strangers.

Enterprise sales is the sharpest version of this. It is the largest revenue per seat and the worst
fit for the current roadmap: compliance questionnaires, SOC 2 pressure, procurement cycles, and
support SLAs will consume the attention that Anomalous, Ny, and Beholdd need. Keep it as a
deliberate later choice, not an opening move.

## Selling points

Why a stranger would pay, in rough order of how much they differentiate Antimatter from Copilot,
Cursor, Claude Code, and Zed.

1. **Nothing leaves the machine.** A coding assistant that works fully air-gapped. The bundled
   Beholdd path, the pinned 30 GiB local checkpoint, and keyring-held BYOK keys mean a prompt
   containing proprietary source never has to reach a third party. Every major competitor is cloud
   inference by construction. For some buyers this is not a preference but the difference between
   usable and prohibited.
2. **BYOK with no intermediary.** Keys go to the provider, not through a vendor's proxy. There is
   no per-seat markup on inference and no vendor-side record of prompts.
3. **Multi-provider through one model library.** OpenAI Responses, Anthropic Messages, OpenCode Zen,
   local engines, and any OpenAI-compatible endpoint, dispatched through each source's declared wire
   protocol. Source-scoped model cards keep standing instructions, context overrides, reply limits,
   and compaction policy with the model. Saved conversations fail closed when their exact
   source/model disappears rather than silently rerouting a transcript elsewhere.
4. **Orchestration that is actually unattended.** Symphony in-process: one workspace per issue,
   bounded concurrency, claims, retry with backoff, reconciliation, restart recovery without a
   database, and policy versioned in-repo as `WORKFLOW.md`. Snitch's one-click fix runs a fixing
   agent, then a fresh QA agent that reads the changed code and returns `QA: PASS` or
   `QA: FAIL — <reason>`, up to three rounds. Pipeline state lives in item frontmatter, so it
   survives a restart and is readable with any Markdown editor.
5. **Subagents with inherited permissions.** Specialist agents never get more than the
   conversation's own access, and every run is watchable beside the transcript.
6. **Memory that is files you own.** Notes are Markdown with frontmatter in `~/.antimatter/memory`
   and `~/.antimatter/projects/<project>/memory`, readable and correctable in any editor, visible on
   a Memory page, refused if they look like a credential. Project `AGENTS.md`/`CLAUDE.md` is read
   into every conversation and agent run.
7. **Real desktop software.** A real pty with sessions that outlive the panel and survive a window
   reload; JetBrains-style dockable and floatable tool windows; native spellcheck in the composer;
   Vitals reading procfs and sysfs directly with no agent to install. Not a browser tab.
8. **Local, inspectable extensions.** Skills and plugins load from disk with no marketplace, no
   remote installation, and no automatic script execution. Reading a script returns its text.
9. **Honest about its own limits.** The README states that native Beholdd v2 is CPU-only, publishes
   the 0.85 vs 49.8 tok/s comparison against Vulkan offload, and declines to claim a full 30B
   generation test on every GPU. For the buyer who cares about the rest of this list, that posture
   is itself a selling point.
10. **The only IDE for Ny.** Syntax highlighting, SDK-backed completion, hover, definitions, symbol
    outline, compiler checks, build/run, a NIL inspector, and source debugging with breakpoints,
    stepping, call stacks, and locals. Not monetizable today; a moat if Ny lands.

## Option 1 — Paid license, no activation (recommended first move)

Low volume, high price, zero infrastructure, no telemetry, no server. A real and well-proven
business model for small teams: Sublime Text at $99, Nova at $99, Tower at roughly $70/year, Beyond
Compare, Dash. One or two people, no funding, no ops burden.

Anchor higher than a text editor, because the local-inference story is worth more than syntax
highlighting: **$149–199 one-time including a year of updates**, or about **$15/month**. That sits
against $20/month Copilot and Cursor while offering the thing neither can.

### The offline license mechanism

A license is **a signed file the buyer drops into `~/.antimatter`**. It is verified offline against
a public key baked into the build.

- No account, no activation request, no hardware fingerprint, no heartbeat. The application never
  contacts a licensing server, so it works air-gapped forever and cannot be broken by our
  infrastructure going down or going away.
- The signed payload carries only what a receipt needs: who bought it, when, and the date through
  which the managed update feed is included. It does not identify the machine.
- It gates **the managed update feed and nothing else.** A lapsed or absent license leaves the
  installed build fully functional, permanently, with every feature enabled. You stop receiving new
  releases; you lose nothing you already have.
- No nag screens. At most one line in About.
- Source builds and the public GitHub release stay free, as the existing distribution split already
  implies.

**Make it trivially bypassable on purpose.** Invasiveness is the price of enforcement; give up
enforcement and non-invasiveness comes free. Sublime Text has been crackable in one line for
fifteen years and still funds its development, because the people who would crack it were never
buyers and the people who pay are paying for the tool to keep existing. Signature verification here
is a receipt and a courtesy, not a lock, and it should be implemented as the former — simply, in one
place, with no obfuscation and no anti-tamper work.

The update feed is the right thing to gate because the mechanism already exists: installed copies
already pull verified builds from the exec-lich share and restart into them when work is clear.
Paying for a signed, prebuilt, verified channel — rather than building from source — is a
transaction where both sides get something real.

## Option 2 — The relay as a paid hosted service

Local-first means a paired phone reaches the desktop only over LAN or VPN. `docs/remote-workspaces.md`
already names what is deliberately absent: the public account-backed relay, host discovery,
wake-on-demand, and durable background Android notifications.

That gap is a genuine limitation whose fix costs real money to operate — NAT traversal, discovery,
push delivery, uptime. Charging a monthly per-seat fee for it taxes nobody, because the capability
did not previously exist and has an ongoing bill attached. Keep the self-hosted relay path
documented and working and it can never become coercive.

A verified model mirror belongs in the same bucket: 30.25 GiB per install is bandwidth somebody pays
for, and a fast mirror is a perk rather than a toll.

Sequencing: this is step three, not step one. Do not take on an ops burden before knowing that
anyone outside the team wants the product.

## Option 3 — Sell to organizations

The cleanest ethical line available, because the features organizations pay for are ones an
individual would actively refuse: audit trails of what agents did and which approvals were granted,
Symphony as a multi-tenant control plane, shared Snitch storage across a team, policy enforcement
across seats, SSO. An individual's experience never degrades, because they would never have enabled
any of it. The audit log is *for* the buyer rather than *about* them, which is what separates it
from telemetry.

The natural buyer is the organization that cannot use cloud coding assistants at any price —
defense, health, finance, anything under export control. They want on-premise by nature, they buy
licenses and support contracts without friction, and selling to them requires no invasive machinery
whatsoever. Pricing is a different universe from individual sales: $500–5,000 per seat per year.

This is the largest revenue available and the heaviest drag on the roadmap. See "The cost of
monetizing an internal tool" above.

## Option 4 — The stack is the business

Antimatter free forever as the on-ramp, with the money in Beholdd (engine licensing, commercial
support) and HAG. Antimatter is the default editor for Anomalous and the only IDE for Ny; if the
platform lands, the editor's job was adoption, not revenue.

Compatible with Options 1–3 rather than exclusive of them, and the right frame if the honest answer
to "what is this for" is *make Anomalous inevitable*.

## Rejected

- **Online activation, hardware fingerprinting, phone-home entitlement checks.** Contradicts
  air-gapped operation, which is the primary selling point.
- **Usage metering on inference.** Requires monitoring what the user runs.
- **Proxying BYOK traffic to take a percentage of token spend.** Routes proprietary source through
  our infrastructure. Disqualifying for this product specifically.
- **Feature gating behind a live check.** Any feature that stops working when the network does.
- **Telemetry-funded anything. Ads.**

## Honest caveat on addressable market

Linux x86_64 only, glibc 2.34+, host-supplied Vulkan loader and ICD, a 30.25 GiB default model
download, Android a signed companion preview. That is a narrow funnel, and quality does not widen
it.

The consolation is that it is a *coherent* funnel. "Linux desktop, local-first, my source never
touches a cloud" describes one specific person, and that person is unusually willing to pay for
tools. The constraints and the market align.

## Open questions

1. **What is the appetite?** "Recoup costs and stop paying out of pocket," "build a revenue
   stream," and "make Anomalous inevitable" are three different plans. The first argues for Option 1
   alone; the second for 1 then 2 then 3; the third for Option 4 with Antimatter permanently free.
2. **Who is the first outside user, and how do they install it?** Unblocking this is a precondition
   for everything above.
3. **Does the team want customers at all?** A supported product is a commitment to other people's
   workflows. Declining is a legitimate answer, and Option 4 is the version of this document that
   respects it.

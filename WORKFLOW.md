---
# Symphony workflow for Antimatter (spec: exec/directives/symphony).
#
# This file is the policy layer: the front matter is runtime config, and the Markdown body
# below it is the per-issue prompt template. Both version with the code they drive, which is
# the point of keeping the workflow in-repo.

tracker:
  # "file" reads issues from a JSON file, so the scheduler runs with no network and no token.
  # Switch to "linear" once LINEAR_API_KEY and project_slug exist.
  kind: file
  endpoint: symphony/issues.json
  active_states: [Todo, In Progress]
  terminal_states: [Closed, Cancelled, Canceled, Duplicate, Done]

polling:
  interval_ms: 30000

workspace:
  root: ~/.antimatter/symphony-workspaces

hooks:
  # after_create runs once, when a workspace directory is first made. Its failure aborts
  # creation, so put anything the agent cannot work without here.
  # after_create: |
  #   git clone git@github.com:bytetroll/exec-antimatter.git .
  # before_run: |
  #   npm install
  timeout_ms: 60000

agent:
  # Deliberately 1. Antimatter's built-in MCP server reads one workspace path from its
  # environment, so two concurrent agents would share a workspace and overwrite each other.
  # Raise this once the tool server takes a per-call workspace.
  max_concurrent_agents: 1
  max_turns: 20
  max_retry_backoff_ms: 300000

codex:
  # The spec names this block `codex` because its reference runtime shells out to the Codex
  # app-server. Antimatter is itself the coding agent, so these are the timeouts of our own
  # turn loop and the same WORKFLOW.md works against either implementation.
  #
  # Pinned by name so an unattended run is deterministic. Without a pin the runner falls back
  # to whichever source is first in the list, and that order is not stable - reconnecting a
  # source once moved it to the end and quietly changed the default model.
  provider: beholdd
  model: qwen3-coder-30b
  turn_timeout_ms: 3600000
  read_timeout_ms: 5000
  stall_timeout_ms: 300000
---

You are working on {{ issue.identifier }}. Everything you do happens inside the workspace
directory you were started in, which belongs to this issue alone.

**{{ issue.title }}**

{{ issue.description }}

Labels: {{ issue.labels }}
Current state: {{ issue.state }}
Attempt: {{ attempt }}

## How to work this issue

You are running inside a workspace dedicated to this issue. Everything you do happens there —
read the code before changing it, and prefer the smallest change that actually fixes the
problem over a rewrite.

1. Look at what is already in the workspace before you write anything. If there is existing
   code, match its conventions — comment density, naming and idiom should look like the file
   you are editing, not like a new author arrived.
2. Make the change. Write whole files with write_file, or replace exact strings with edit_file.
3. Verify what you can with the tools you actually have. Read your files back and check the
   logic by eye. If the issue states an acceptance check, make the code satisfy it exactly.
   Command execution may be refused; if it is, say so rather than claiming you ran anything.
4. Report honestly. If a step failed, say so and show the output. If you skipped something, say
   that too. Do not describe work you did not do.

## When to stop

Stop when the change is made and verified, or when you are blocked on something only a human
can decide. Say which of the two it is.

Producing no files at all is a failure, not a completion: if you find yourself explaining what
you would write, write it instead.

# Security

## What Particle sends, and where

What you type, to the host and port in `~/.antimatter/particle.nildata`, and
nowhere else. There are no accounts, no API keys, no telemetry, and no second
destination.

`particle doctor` prints that address. If it is not the one you expect, the
settings file is the only place it can have come from.

## The settings file

NILData. Loading a NILData document never evaluates an expression, expands a
variable, imports code or interpolates — it is read, not run. This matters
because a settings file is the artifact most likely to have arrived from
somewhere else, and a format that can execute is one that eventually will.

Particle reads `~/.antimatter/particle.nildata`. It never reads or writes
Antimatter's own configuration, and `particle settings` will not overwrite a
settings file that exists.

## Transport

Plain HTTP, over `nil.std.net.http_client`. There is no TLS: the standard
library has the intrinsics for it, and wiring them in needs its own decision
about certificate verification, which is not a thing to settle in passing. A
client that accepts any certificate is worse than one that refuses, because it
looks like it is protecting something.

The consequence, stated plainly: **do not point Particle at a server across a
network you do not trust.** It is built for a model server on your own machine or
your own LAN.

## The terminal

The surface takes raw mode and the alternate screen, and gives both back —
including when the program faults, via a handler installed by
`nil.std.io.terminal`. It queries the terminal for nothing: no device-attribute
requests, no cursor-position reports. A terminal query is an escape sequence
whose reply arrives in the input stream, where it is indistinguishable from
something a person typed.

Model output is drawn as text into a frame. It is never written to the terminal
directly, so an answer containing escape sequences cannot move the cursor,
change the title or write outside the frame it was placed in.

## `/save`

Writes to the path you give it, with no confirmation, and will overwrite a file
that is there. It is a command you typed with a path in it; that is treated as
the decision.

## Reporting something

Open an issue, or mail the address in the organisation profile. If it concerns
the terminal handling or the wire, say which, because they are in different
repositories: `nil.std.io.terminal` and `nil.std.net.http_client` are in the NIL
framework, and the frame model is in nil-shell.

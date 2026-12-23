/**
 * Developer mode.
 *
 * Scope: universal. A frontier interface breaks in ways nobody wrote a handler for, so the tools
 * for looking at it are part of it rather than a separate build. This is the switch that admits
 * that out loud.
 *
 * ## Why it is a mode and not a build flag
 *
 * A debug build is a different program, which means the thing you inspect is not the thing that
 * broke. Everything the instruments show is recorded all the time -- the journal, the ledgers,
 * the registry -- because recording it is cheap and reconstructing it afterwards is impossible.
 * The mode only decides whether the surface offers you a way to look.
 *
 * ## Why it is not hidden
 *
 * On Anomalous the agent is a first-class user of the system, and an interface a person can see
 * but an agent cannot is the exact asymmetry that made Vite's failures invisible: broken on one
 * side of the glass, apparently fine on the other. The instruments are reachable from the
 * harness whether or not the mode is on. The switch is for whether a person wants the surface
 * cluttered, not for whether the facts exist.
 */

const KEY = 'antimatter.lambda.developer';

export function storedDeveloper(): boolean {
  try { return localStorage.getItem(KEY) === 'on'; } catch { return false; }
}

export function storeDeveloper(on: boolean): void {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* private mode */ }
}

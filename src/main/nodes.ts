import { nodeKey, type InferenceNode } from '../api/nodes';
import type { Recipe } from './recipes';

/**
 * The declared boxes, collapsed from the recipes that mention them and probed once each.
 *
 * Two recipes naming the same peer are one node with two reasons to exist, so entries merge on
 * `host:port` and keep both recipe names. Probing is one connection attempt per node, run in
 * parallel: an unreachable peer costs its timeout, and doing them in sequence would make a roster
 * of four down boxes take four timeouts to render.
 *
 * Nothing here starts anything. `recipes.ensurePeers` does that before a turn that needs a peer,
 * which is a decision about dispatch; this is a status list.
 */
export interface NodeDeps {
  recipes(): Recipe[];
  probe(host: string, port: number): Promise<boolean>;
  now?(): number;
  /**
   * Accelerator memory on *this* machine, from the driver. Omitted in tests and anywhere the
   * reading is unavailable; a missing reading is reported as unknown, never as zero.
   */
  localMemory?(): Promise<{ free: number | null; total: number | null }>;
  /** What to call this machine in the roster. */
  localName?(): string;
}

export async function listNodes(deps: NodeDeps): Promise<InferenceNode[]> {
  const now = deps.now ?? Date.now;
  const merged = new Map<string, InferenceNode>();

  for (const recipe of deps.recipes()) {
    for (const peer of recipe.peers) {
      const key = nodeKey(peer.host, peer.port);
      const existing = merged.get(key);
      if (existing) {
        if (!existing.recipes.includes(recipe.name)) existing.recipes.push(recipe.name);
        for (const model of recipe.models) if (!existing.models.includes(model)) existing.models.push(model);
        // Any recipe that knows how to start it makes the node startable.
        existing.startable = existing.startable || peer.start !== null;
        continue;
      }
      merged.set(key, {
        key,
        name: peer.name,
        host: peer.host,
        port: peer.port,
        reachable: false,
        probedAt: null,
        startable: peer.start !== null,
        recipes: [recipe.name],
        models: [...recipe.models],
        local: false,
        memoryFree: null,
        memoryTotal: null,
      });
    }
  }

  const nodes = [...merged.values()];

  // This machine is always in the roster, with no recipe needed: a workload that runs here and
  // nowhere else is still a distribution choice, and it is the only box whose capacity can be
  // read rather than guessed.
  const reading = deps.localMemory ? await deps.localMemory().catch(() => ({ free: null, total: null })) : null;
  nodes.unshift({
    key: 'local',
    name: deps.localName?.() ?? 'this machine',
    host: '127.0.0.1',
    port: 0,
    reachable: true,
    probedAt: now(),
    startable: false,
    recipes: [],
    models: [],
    local: true,
    memoryFree: reading?.free ?? null,
    memoryTotal: reading?.total ?? null,
  });
  await Promise.all(nodes.filter((node) => !node.local).map(async (node) => {
    // A probe that throws is a node that is not answering, which is the same answer.
    node.reachable = await deps.probe(node.host, node.port).catch(() => false);
    node.probedAt = now();
  }));
  // This machine first, then reachable boxes, then by name: a roster reads as "what can I use
  // right now", and the box you are sitting at is never the uncertain one.
  return nodes.sort((left, right) => {
    if (left.local !== right.local) return left.local ? -1 : 1;
    if (left.reachable !== right.reachable) return left.reachable ? -1 : 1;
    return left.name.localeCompare(right.name);
  });
}

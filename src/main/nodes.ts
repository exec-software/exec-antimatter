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
      });
    }
  }

  const nodes = [...merged.values()];
  await Promise.all(nodes.map(async (node) => {
    // A probe that throws is a node that is not answering, which is the same answer.
    node.reachable = await deps.probe(node.host, node.port).catch(() => false);
    node.probedAt = now();
  }));
  // Reachable first, then by name, so a roster reads as "what can I use right now".
  return nodes.sort((left, right) =>
    left.reachable === right.reachable ? left.name.localeCompare(right.name) : left.reachable ? -1 : 1);
}

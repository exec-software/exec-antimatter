import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MODEL_STUDIO_TOOL_NAMES, describeModel, modelStudioToolHandler } from '../src/main/modelStudioTools';
import { ModelDocumentStore } from '../src/main/modelDocuments';
import { ModelGenerationService } from '../src/main/modelGeneration';
import { ModelStackService } from '../src/main/modelStack';
import { modelStudioTools } from '../mcp/tools/modelStudio';
import { ALL_TOOLS } from '../mcp/tools';
import type { MeshStats } from '../src/api/modelStudio';

/**
 * The tool surface Atoma actually sees.
 *
 * The behaviour worth pinning here is not "the tools work" — it is the preconditions. An agent
 * editing the same document a person is dragging in has to be refused when its idea of the
 * document is stale, and has to be refused when it supplies the wrong document's id. Both are
 * silent data loss if they pass.
 */

function glb(payload = 'mesh'): Uint8Array {
  const body = Buffer.from(payload.padEnd(8, ' '));
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + body.length, 8);
  return new Uint8Array(Buffer.concat([header, body]));
}

const stats = (over: Partial<MeshStats> = {}): MeshStats => ({
  vertices: 900, triangles: 300, submeshes: 1, uvSets: 1,
  hasNormals: true, hasTangents: false, hasSkin: false,
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } },
  ...over,
});

function fixture(t: test.TestContext, options: { withRunner?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-model-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const documents = new ModelDocumentStore(join(root, 'documents'));
  const stack = new ModelStackService({ root: join(root, 'stack'), probe: () => null });
  const created = documents.create({ title: 'Lantern' });
  let openId: string | null = created.document.id;
  const generation = new ModelGenerationService({
    statePath: join(root, 'generation.json'),
    // With a runner, the test is about the job lifecycle rather than about detection, so the
    // stack is reported ready; without one, the real reason comes through.
    blockedReason: () => (options.withRunner ? null : stack.blockedReason()),
    attachMesh: () => 'mesh-generated',
    attachTextures: () => ['texture-generated'],
    runner: options.withRunner
      ? async () => ({ kind: 'geometry', name: 'Baked', format: 'glb', bytes: glb(), stats: stats(), textures: [] })
      : undefined,
  });
  const handler = modelStudioToolHandler({
    assertOpen: () => {},
    openDocumentId: () => openId,
    read: (id) => documents.read(id),
    edit: (id, revision, edits) => documents.edit(id, revision, edits),
    undo: (id, revision) => documents.undo(id, revision),
    redo: (id, revision) => documents.redo(id, revision),
    stack: { report: () => stack.report(), plan: () => stack.plan() },
    generation,
  });
  return { documents, stack, generation, handler, created, close: () => { openId = null; } };
}

// ---------------------------------------------------------------------------- the declarations

test('every declared tool has a handler, and every handler a declaration', () => {
  assert.deepEqual([...MODEL_STUDIO_TOOL_NAMES].sort(), [...modelStudioTools.map((tool) => tool.name)].sort());
  for (const name of MODEL_STUDIO_TOOL_NAMES) {
    assert.ok(ALL_TOOLS.some((tool) => tool.name === name), `${name} is not advertised by the MCP server`);
  }
});

test('the declarations that write are marked as writing, and the reads as reads', () => {
  const byName = new Map(modelStudioTools.map((tool) => [tool.name, tool]));
  for (const name of ['model_studio_edit', 'model_studio_generate', 'model_studio_texture']) {
    assert.equal(byName.get(name)!.annotations.readOnlyHint, false, name);
  }
  for (const name of ['model_studio_stack_status', 'model_studio_generation_status']) {
    assert.equal(byName.get(name)!.annotations.readOnlyHint, true, name);
  }
  // Generation reaches a model and a network; the editor does not.
  assert.equal(byName.get('model_studio_generate')!.annotations.openWorldHint, true);
  assert.equal(byName.get('model_studio_edit')!.annotations.openWorldHint, false);
});

test('a declaration refuses to run outside the application rather than doing nothing quietly', async () => {
  for (const tool of modelStudioTools) {
    await assert.rejects(() => tool.run({}, { workspace: '/tmp' }), /must run through the Antimatter application/);
  }
});

// ---------------------------------------------------------------------------- reading

test('reading returns the document, its statistics and its pagination', async (t) => {
  const { handler, documents, created } = fixture(t);
  documents.importMesh(created.document.id, created.document.revision, {
    name: 'body.glb', format: 'glb', bytes: glb('body'), stats: stats(),
  });
  const result = JSON.parse(await handler('model_studio_read', {}));
  assert.equal(result.document.title, 'Lantern');
  assert.equal(result.document.meshes.length, 1);
  assert.equal(result.statistics.triangles, 300);
  assert.equal(result.totalMeshCount, 1);
  assert.equal(result.nextOffset, null);
  assert.equal(typeof result.document.revision, 'number');
});

test('reading clips a long custom shader rather than returning most of a result as GLSL', (t) => {
  const document = {
    ...fixture(t).created.document,
    shaders: [{
      id: 'shader-custom', name: 'Custom', kind: 'custom' as const,
      doubleSided: false, transparent: false, wireframe: false, uniforms: {},
      vertexSource: null, fragmentSource: 'x'.repeat(2000), note: '',
    }],
    materials: [],
  };
  const described = JSON.parse(describeModel({ document, canUndo: false, canRedo: false }));
  assert.equal(described.document.shaders[0].fragmentSource.length, 600);
  assert.equal(described.document.shaders[0].sourceTruncated, true);
});

test('mesh pagination is bounded, so a tool call cannot ask for an unbounded result', async (t) => {
  const { handler } = fixture(t);
  await assert.rejects(() => handler('model_studio_read', { limit: 500 }), /offset from 0 to 128 and a limit from 1 to 32/);
  await assert.rejects(() => handler('model_studio_read', { offset: -1 }), /offset from 0 to 128/);
});

// ---------------------------------------------------------------------------- preconditions

test('an edit against the wrong document id is refused, not applied to whatever is open', async (t) => {
  const { handler, created } = fixture(t);
  await assert.rejects(
    () => handler('model_studio_edit', {
      expectedDocumentId: 'model-somebody-elses', revision: created.document.revision,
      edits: [{ op: 'set-document', title: 'Hijacked' }],
    }),
    /The open model changed or its identity was not supplied/,
  );
});

test('an edit at a stale revision is refused and says to read again', async (t) => {
  const { handler, documents, created } = fixture(t);
  // The person does something in the viewport, so the agent's revision is now behind.
  documents.edit(created.document.id, created.document.revision, [{ op: 'set-document', title: 'Renamed by hand' }]);
  await assert.rejects(
    () => handler('model_studio_edit', {
      expectedDocumentId: created.document.id, revision: created.document.revision,
      edits: [{ op: 'set-document', title: 'Renamed by Atoma' }],
    }),
    /changed in another editor or agent turn/,
  );
  assert.equal(documents.read(created.document.id).document.title, 'Renamed by hand');
});

test('an edit with no revision at all is refused before it reaches the store', async (t) => {
  const { handler, created } = fixture(t);
  await assert.rejects(
    () => handler('model_studio_edit', { expectedDocumentId: created.document.id, edits: [{ op: 'set-document', title: 'x' }] }),
    /Read the model first and supply its current revision/,
  );
});

test('an edit batch is bounded', async (t) => {
  const { handler, created } = fixture(t);
  const edits = Array.from({ length: 101 }, () => ({ op: 'set-document', title: 'x' }));
  await assert.rejects(
    () => handler('model_studio_edit', { expectedDocumentId: created.document.id, revision: created.document.revision, edits }),
    /between 1 and 100 edits/,
  );
  await assert.rejects(
    () => handler('model_studio_edit', { expectedDocumentId: created.document.id, revision: created.document.revision, edits: [] }),
    /between 1 and 100 edits/,
  );
});

test('with nothing open, document tools refuse and say where to start', async (t) => {
  const { handler, close } = fixture(t);
  close();
  await assert.rejects(() => handler('model_studio_read', {}), /Open or create a model in 3D Studio first/);
});

// ---------------------------------------------------------------------------- editing

test('an agent can add a note, apply a shader and bind a map in one transaction', async (t) => {
  const { handler, documents, created } = fixture(t);
  const imported = documents.importMesh(created.document.id, created.document.revision, {
    name: 'body.glb', format: 'glb', bytes: glb('body'), stats: stats(),
  });
  const result = JSON.parse(await handler('model_studio_edit', {
    expectedDocumentId: created.document.id,
    revision: imported.document.revision,
    edits: [
      {
        op: 'add-shader',
        shader: {
          id: 'shader-toon', name: 'Toon', kind: 'toon',
          doubleSided: false, transparent: false, wireframe: false, uniforms: {},
          vertexSource: null, fragmentSource: null, note: '',
        },
      },
      { op: 'apply-shader', materialId: 'material-default', shaderId: 'shader-toon' },
      {
        op: 'add-note',
        note: {
          id: 'note-1', body: 'Hinge faces the wrong way.', author: 'atoma',
          createdAt: new Date().toISOString(),
          anchor: { meshId: imported.document.meshes[0].id, point: null }, resolved: false,
        },
      },
    ],
  }));
  assert.equal(result.document.materials[0].shaderId, 'shader-toon');
  assert.equal(result.document.notes[0].author, 'atoma');
  assert.equal(result.statistics.openNotes, 1);
});

test('undo through a tool call moves the person’s document too, and needs its revision', async (t) => {
  const { handler, documents, created } = fixture(t);
  const renamed = documents.edit(created.document.id, created.document.revision, [{ op: 'set-document', title: 'Second' }]);
  const undone = JSON.parse(await handler('model_studio_history', {
    expectedDocumentId: created.document.id, revision: renamed.document.revision, direction: 'undo',
  }));
  assert.equal(undone.document.title, 'Lantern');
  await assert.rejects(
    () => handler('model_studio_history', { expectedDocumentId: created.document.id, revision: undone.document.revision, direction: 'sideways' }),
    /Direction must be undo or redo/,
  );
});

// ---------------------------------------------------------------------------- the stack and generation

test('stack status answers with nothing open, because "can this machine do it" comes first', async (t) => {
  const { handler, close } = fixture(t);
  close();
  const status = JSON.parse(await handler('model_studio_stack_status', {}));
  assert.equal(status.ready, false);
  assert.ok(Array.isArray(status.components));
  // The guidance exists to stop an agent reaching for a shell when it reads "not ready".
  assert.match(status.guidance, /Do not install this from the shell/);
});

test('generation is refused with a reason an agent can relay, not a bare failure', async (t) => {
  const { handler, created } = fixture(t);
  await assert.rejects(
    () => handler('model_studio_generate', { expectedDocumentId: created.document.id, prompt: 'A lantern' }),
    /not wired up in this build/,
  );
  const status = JSON.parse(await handler('model_studio_generation_status', {}));
  assert.match(status.blocked, /not wired up in this build/);
  assert.deepEqual(status.jobs, []);
});

test('a texture job for a mesh that is not in the document is refused immediately', async (t) => {
  const { handler, created } = fixture(t, { withRunner: true });
  await assert.rejects(
    () => handler('model_studio_texture', { expectedDocumentId: created.document.id, meshId: 'mesh-nonexistent', prompt: 'Rusted iron' }),
    /has no mesh "mesh-nonexistent"/,
  );
});

test('a job runs, records what it produced, and is listed for its own document', async (t) => {
  const { handler, created, generation } = fixture(t, { withRunner: true });
  await handler('model_studio_generate', { expectedDocumentId: created.document.id, prompt: 'A weathered iron lantern' });
  // The queue is a promise chain, so the job settles on a later tick.
  await new Promise((resolve) => setTimeout(resolve, 20));
  const status = JSON.parse(await handler('model_studio_generation_status', {}));
  assert.equal(status.jobs.length, 1);
  assert.equal(status.jobs[0].state, 'completed');
  assert.equal(status.jobs[0].producedMeshId, 'mesh-generated');
  assert.equal(generation.busy(), false);
});

test('cancelling a job that belongs to another document is refused', async (t) => {
  const { handler, created } = fixture(t, { withRunner: true });
  await handler('model_studio_generate', { expectedDocumentId: created.document.id, prompt: 'A lantern' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await assert.rejects(() => handler('model_studio_cancel_generation', { id: 'job-not-ours' }), /No such generation job belongs to the open model/);
});

test('an unknown tool name is an error rather than a silent success', async (t) => {
  const { handler } = fixture(t);
  await assert.rejects(() => handler('model_studio_teleport', {}), /Unknown 3D Studio tool/);
});

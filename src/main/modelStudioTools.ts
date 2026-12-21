import type { ModelGenerationRequest, ModelGenerationState } from '../api/modelGeneration';
import { modelStatistics, type ModelDocumentView, type ModelEdit } from '../api/modelStudio';
import type { StackPlan, StackReport } from '../api/modelStack';
import { MODEL_STUDIO_TOOL_NAMES } from '../../mcp/tools/modelStudio';

export { MODEL_STUDIO_TOOL_NAMES };

interface ModelToolDependencies {
  assertOpen(): void;
  openDocumentId(): string | null;
  read(id: string): ModelDocumentView;
  edit(id: string, revision: number, edits: ModelEdit[]): ModelDocumentView;
  undo(id: string, revision: number): ModelDocumentView;
  redo(id: string, revision: number): ModelDocumentView;
  stack: {
    report(): StackReport;
    plan(): StackPlan;
  };
  generation?: {
    state(): ModelGenerationState;
    start(request: ModelGenerationRequest): ModelGenerationState;
    cancel(id: string): ModelGenerationState;
  };
}

/**
 * Describe a model document for a tool result.
 *
 * Paginated over meshes and clipped by bytes, like the image editor's, because a document with
 * sixty meshes and two hundred textures is past what a model should be handed in one result. The
 * statistics block goes out whole and unpaginated on every read: it is small, it is what a budget
 * question is actually asking, and making it a second tool call would mean most reads never get
 * it.
 *
 * Mesh `source` is kept — it is how an agent knows which meshes it generated and from what — but
 * custom shader source is clipped, since a 32,000-character fragment shader would be most of the
 * result and is rarely what the next step needs.
 */
export function describeModel(view: ModelDocumentView, offset = 0, limit = 16): string {
  if (!Number.isInteger(offset) || offset < 0 || offset > 128 || !Number.isInteger(limit) || limit < 1 || limit > 32) {
    throw new Error('Mesh pagination needs an offset from 0 to 128 and a limit from 1 to 32.');
  }
  const document = view.document;
  const meshes: Record<string, unknown>[] = [];
  let bytes = 0;
  for (const mesh of document.meshes.slice(offset, offset + limit)) {
    const size = Buffer.byteLength(JSON.stringify(mesh));
    if (bytes + size > 20_000) break;
    meshes.push({ ...mesh });
    bytes += size;
  }
  const nextOffset = offset + meshes.length < document.meshes.length ? offset + meshes.length : null;
  const shaders = document.shaders.map((shader) => (shader.kind === 'custom'
    ? {
      ...shader,
      vertexSource: shader.vertexSource === null ? null : shader.vertexSource.slice(0, 600),
      fragmentSource: shader.fragmentSource === null ? null : shader.fragmentSource.slice(0, 600),
      sourceTruncated: (shader.vertexSource?.length ?? 0) > 600 || (shader.fragmentSource?.length ?? 0) > 600,
    }
    : shader));
  return JSON.stringify({
    ...view,
    document: { ...document, meshes, shaders },
    statistics: modelStatistics(document),
    totalMeshCount: document.meshes.length,
    offset,
    nextOffset,
  });
}

/** What the stack tools report, shaped for a model rather than for the panel. */
function describeStack(report: StackReport, plan: StackPlan): string {
  return JSON.stringify({
    ready: report.ready,
    blocked: report.blocked,
    platform: report.platform,
    gpu: report.gpu,
    components: report.components.map(({ component, state, found, detail }) => ({ component, state, found, detail })),
    toInstall: plan.steps.map((step) => ({
      component: step.component, title: step.title, downloadBytes: step.downloadBytes, licence: step.licence?.id ?? null,
    })),
    downloadBytes: plan.downloadBytes,
    licences: plan.licences,
    // Said plainly, because an agent that reads "not ready" and reaches for a terminal is the
    // failure this field exists to prevent.
    guidance: report.ready
      ? 'The stack is ready; generation tools will run.'
      : 'Do not install this from the shell. Tell the person to open 3D Studio, which shows the plan and the licences that have to be accepted.',
  });
}

export function modelStudioToolHandler(deps: ModelToolDependencies) {
  const generationTools = ['model_studio_generate', 'model_studio_texture', 'model_studio_cancel_generation'];
  const precondition = [
    'model_studio_edit', 'model_studio_history', 'model_studio_generate', 'model_studio_texture',
  ];

  return async (name: string, args: Record<string, unknown>): Promise<string> => {
    // Checked first, so an unknown name says it is unknown. Falling through to the revision
    // check reported "read the model first and supply its current revision" for a tool that does
    // not exist, which sends an agent round a loop it can never get out of.
    if (!MODEL_STUDIO_TOOL_NAMES.includes(name)) throw new Error(`Unknown 3D Studio tool: ${name}.`);

    if (name === 'model_studio_stack_status') {
      // Answerable without an open document: "can this machine do it at all" is a question
      // someone asks before there is anything to do it to.
      return describeStack(deps.stack.report(), deps.stack.plan());
    }

    deps.assertOpen();
    const id = deps.openDocumentId();
    if (!id) throw new Error('Open or create a model in 3D Studio first.');
    if (precondition.includes(name) && args.expectedDocumentId !== id) {
      throw new Error('The open model changed or its identity was not supplied. Read the model again and use its id as expectedDocumentId.');
    }

    if (name === 'model_studio_read') {
      return describeModel(
        deps.read(id),
        args.offset === undefined ? 0 : args.offset as number,
        args.limit === undefined ? 16 : args.limit as number,
      );
    }

    if (name === 'model_studio_generation_status' || generationTools.includes(name)) {
      if (!deps.generation) throw new Error('3D generation is not available in this build.');
      if (name === 'model_studio_generate') {
        deps.generation.start({
          kind: 'geometry',
          documentId: id,
          prompt: args.prompt as string,
          conceptDataUrl: args.conceptDataUrl as string | undefined,
          seed: args.seed as number | undefined,
          name: args.name as string | undefined,
        });
      } else if (name === 'model_studio_texture') {
        if (typeof args.meshId !== 'string') throw new Error('Supply the meshId of the mesh to texture.');
        // Checked here rather than left to the runner: a job that fails forty seconds in because
        // the mesh was never in the document is a worse answer than an immediate refusal.
        const document = deps.read(id).document;
        if (!document.meshes.some((mesh) => mesh.id === args.meshId)) {
          throw new Error(`This model has no mesh "${args.meshId}". Read the model again for its current meshes.`);
        }
        deps.generation.start({
          kind: 'texture',
          documentId: id,
          meshId: args.meshId,
          prompt: args.prompt as string,
          conceptDataUrl: args.conceptDataUrl as string | undefined,
          seed: args.seed as number | undefined,
        });
      } else if (name === 'model_studio_cancel_generation') {
        const job = deps.generation.state().jobs.find((entry) => entry.id === args.id && entry.documentId === id);
        if (!job) throw new Error('No such generation job belongs to the open model.');
        deps.generation.cancel(job.id);
      }
      const state = deps.generation.state();
      return JSON.stringify({
        profile: state.profile,
        blocked: state.blocked,
        jobs: state.jobs.filter((job) => job.documentId === id),
      });
    }

    if (!Number.isSafeInteger(args.revision) || (args.revision as number) < 0) {
      throw new Error('Read the model first and supply its current revision.');
    }
    const revision = args.revision as number;

    if (name === 'model_studio_edit') {
      if (!Array.isArray(args.edits) || !args.edits.length || args.edits.length > 100) {
        throw new Error('Supply between 1 and 100 edits.');
      }
      return describeModel(deps.edit(id, revision, args.edits as ModelEdit[]));
    }
    if (name === 'model_studio_history') {
      if (args.direction !== 'undo' && args.direction !== 'redo') throw new Error('Direction must be undo or redo.');
      return describeModel(deps[args.direction](id, revision));
    }
    throw new Error(`Unknown 3D Studio tool: ${name}.`);
  };
}

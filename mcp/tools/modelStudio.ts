import { num, str, type ToolDef } from '../types';

const unavailable = async (): Promise<string> => {
  throw new Error('3D Studio tools must run through the Antimatter application.');
};

/**
 * What Atoma can do in the 3D studio.
 *
 * Declared here and transported by MCP; the application owns the transactions, the same way the
 * image and audio editors do. The split matters for one reason in particular: these tools write
 * to the document the person is looking at, so a tool call and a drag in the viewport have to be
 * serialised against each other, and that can only happen where the store is.
 *
 * The shape follows the image editor's on purpose — read, then edit at a revision, with the
 * document id as a precondition — because an agent that has learned one of these has learned all
 * of them. What is new is `model_studio_generate` and `model_studio_texture`: the two-stage
 * pipeline from concept art to a textured asset, which is the thing this studio exists for.
 */
export const modelStudioTools: ToolDef[] = [
  {
    name: 'model_studio_read',
    // Opening the private document store can create directories or tighten their permissions.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description:
      'Read the model open in 3D Studio: its meshes, materials, textures, shaders, notes, view settings and statistics. ' +
      'Read before editing — every edit needs the revision this returns. Meshes carry measured geometry statistics ' +
      '(vertices, triangles, submeshes, UV sets, whether they have normals, tangents or skinning, and their bounds), ' +
      'so a triangle budget can be checked without loading the file. Materials bind texture ids per PBR slot; ' +
      'shaders are the surface models materials are drawn under. Mesh and texture bytes are not returned: ' +
      'this is the document, not the geometry.',
    inputSchema: {
      type: 'object',
      properties: {
        offset: num('Starting mesh offset, default 0.'),
        limit: num('Meshes to read, default 16, maximum 32.'),
      },
    },
    run: unavailable,
  },
  {
    name: 'model_studio_edit',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description:
      'Apply an atomic batch of edits to the open model at the revision from model_studio_read. ' +
      'Supply its document.id as expectedDocumentId — a precondition on the open model, not a selector for another one. ' +
      'A stale revision is refused; read again and reconsider. Locked meshes cannot be changed or removed. ' +
      'Operations, each with an "op" property: set-document {title?,unit?,upAxis?}; set-view {patch}; ' +
      'add-mesh {mesh}; update-mesh {meshId,patch}; remove-mesh {meshId}; reorder-mesh {meshId,beforeId} (null moves last); ' +
      'add-material {material}; update-material {materialId,patch}; remove-material {materialId}; ' +
      'assign-material {meshId,materialId} (null clears); add-texture {texture}; update-texture {textureId,patch}; ' +
      'remove-texture {textureId}; bind-texture {materialId,slot,textureId} (null unbinds); ' +
      'add-shader {shader}; update-shader {shaderId,patch}; remove-shader {shaderId}; apply-shader {materialId,shaderId}; ' +
      'add-note {note}; update-note {noteId,patch}; remove-note {noteId}. ' +
      'Texture slots: baseColor, normal, roughness, metallic, ao, emissive, height, opacity. A texture may only be bound ' +
      'to the slot it was created for. Shader kinds: standard, physical, phong, toon, matcap, unlit, custom; only a ' +
      'custom shader may carry vertexSource or fragmentSource. Materials take baseColor and emissive as #rrggbb, ' +
      'metallic, roughness and opacity from 0 to 1. Frame modes for set-view: shaded, wireframe, shaded-wireframe, ' +
      'normals, uv, depth, matcap, unlit. Notes need a unique id, body, author ("atoma" for yours), createdAt, resolved, ' +
      'and an optional anchor {meshId,point}. This tool cannot attach geometry or image bytes — use the generation ' +
      'tools, or ask the person to import a file.',
    inputSchema: {
      type: 'object',
      properties: {
        expectedDocumentId: str('The document.id from model_studio_read; must still be the open model.'),
        revision: num('Current document revision from model_studio_read.'),
        edits: {
          type: 'array',
          description: 'One to 100 edit operations, applied as one transaction.',
          maxItems: 100,
          items: { type: 'object', properties: { op: str('Edit operation.') }, required: ['op'] },
        },
      },
      required: ['expectedDocumentId', 'revision', 'edits'],
    },
    run: unavailable,
  },
  {
    name: 'model_studio_history',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description:
      'Undo or redo one transaction in the open model, including edits the person made. Use only when undo or redo ' +
      'is what was asked for. Needs the current revision and document.id as expectedDocumentId.',
    inputSchema: {
      type: 'object',
      properties: {
        expectedDocumentId: str('The document.id from model_studio_read; must still be the open model.'),
        revision: num('Current revision.'),
        direction: { type: 'string', enum: ['undo', 'redo'] },
      },
      required: ['expectedDocumentId', 'revision', 'direction'],
    },
    run: unavailable,
  },
  {
    name: 'model_studio_stack_status',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'Report whether this machine can generate 3D assets: the detected GPU, each stack component’s state, and what ' +
      'would be installed to make it ready. Read this before promising a generation — if the stack is not installed, ' +
      'say so and tell the person to open 3D Studio and run its setup. Never attempt to install it yourself through ' +
      'the shell: the installer shows licences that need accepting, including an NVIDIA research-only dependency and ' +
      'a community licence with territorial limits.',
    inputSchema: { type: 'object', properties: {} },
    run: unavailable,
  },
  {
    name: 'model_studio_generate',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    description:
      'Generate geometry from concept art or a description and add it to the open model as a new mesh, with whatever ' +
      'PBR maps the bake produces. Returns a job immediately; poll model_studio_generation_status. One job runs at a ' +
      'time. Concept art is passed as a PNG or JPEG base64 data URL — conditioning on the person’s reference image is ' +
      'what this is for, so use it whenever there is one rather than describing the image back as a prompt. ' +
      'A prompt is still required alongside it: it is what disambiguates the view and the subject. ' +
      'Resolution and the triangle budget come from the workbench’s saved profile, not from this call.',
    inputSchema: {
      type: 'object',
      properties: {
        expectedDocumentId: str('The document.id from model_studio_read; must still be the open model.'),
        prompt: str('What to make, up to 8,000 characters. Required, with or without concept art.'),
        conceptDataUrl: str('Optional PNG or JPEG base64 data URL of the concept art to condition on.'),
        seed: num('Optional uint32 seed, for a repeatable bake.'),
        name: str('Optional name for the resulting mesh.'),
      },
      required: ['expectedDocumentId', 'prompt'],
    },
    run: unavailable,
  },
  {
    name: 'model_studio_texture',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    description:
      'Run a texture pass over a mesh that is already in the open model, producing PBR maps and binding them to its ' +
      'material. Use this to retexture a mesh whose geometry is right, or to texture geometry the person modelled ' +
      'themselves. Returns a job immediately; poll model_studio_generation_status. Needs texture weights installed, ' +
      'which are optional in the stack — check model_studio_stack_status first.',
    inputSchema: {
      type: 'object',
      properties: {
        expectedDocumentId: str('The document.id from model_studio_read; must still be the open model.'),
        meshId: str('The mesh to texture, from model_studio_read.'),
        prompt: str('How the surface should look, up to 8,000 characters.'),
        conceptDataUrl: str('Optional PNG or JPEG base64 data URL of a reference to condition on.'),
        seed: num('Optional uint32 seed.'),
      },
      required: ['expectedDocumentId', 'meshId', 'prompt'],
    },
    run: unavailable,
  },
  {
    name: 'model_studio_generation_status',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'Read the generation profile and recent jobs for the model open in 3D Studio, with each job’s phase, progress ' +
      'and what it produced. A completed job’s mesh and texture ids can be read back with model_studio_read.',
    inputSchema: { type: 'object', properties: {} },
    run: unavailable,
  },
  {
    name: 'model_studio_cancel_generation',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    description: 'Cancel a running generation job for the model open in 3D Studio.',
    inputSchema: {
      type: 'object',
      properties: { id: str('Job id from model_studio_generate, model_studio_texture or model_studio_generation_status.') },
      required: ['id'],
    },
    run: unavailable,
  },
];

export const MODEL_STUDIO_TOOL_NAMES = modelStudioTools.map((tool) => tool.name);

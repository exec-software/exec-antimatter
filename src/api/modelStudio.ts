/**
 * The 3D Studio document: what a model *is* in Antimatter, before anything draws it.
 *
 * The shape here is deliberately not "a glTF file with a UI on top". A generated asset arrives as
 * geometry from one model, textures from a second pass, and a material setup that is nobody's
 * output but a decision — and the person then wants to swap the shader, relight it, and leave a
 * note saying the hands are wrong. A document that was just the file could record none of that,
 * so the file is an *asset* and the document is the editable decisions around it.
 *
 * Four lists, kept apart because they have different lifetimes:
 *
 * - **Meshes** reference immutable geometry assets. Regenerating geometry replaces the asset and
 *   leaves the transform, the material binding and the notes alone, which is the whole point —
 *   "same model, better mesh" must not cost the setup around it.
 * - **Textures** reference image assets and say what channel they are. A texture outlives the
 *   material that used it, because a retexture pass is a new map against the same slot.
 * - **Shaders** are how a surface is lit; **materials** are one surface's parameters under a
 *   shader. Separating them is what makes "apply a different shader" a one-field edit rather
 *   than a rebuild of every material in the scene.
 * - **Notes** are the person's and Atoma's review marks, anchored to a mesh or a point in space.
 *
 * Everything in this module is pure. The store, the IPC layer and the viewport all read these
 * validators, so a document that an agent wrote and a document the panel wrote are checked by
 * exactly the same code.
 */

export const MODEL_DOCUMENT_BYTES = 4 * 1024 * 1024;
/** One mesh asset. Generous: a 1536³ TRELLIS bake with PBR maps is tens of megabytes. */
export const MODEL_MESH_BYTES = 192 * 1024 * 1024;
export const MODEL_TEXTURE_BYTES = 64 * 1024 * 1024;
export const MODEL_NOTE_CHARS = 4000;
export const MODEL_SHADER_SOURCE_CHARS = 32_000;

const MAX_MESHES = 64;
const MAX_MATERIALS = 128;
const MAX_TEXTURES = 256;
const MAX_SHADERS = 64;
const MAX_NOTES = 500;

export interface Vec3 { x: number; y: number; z: number; }

export const MESH_FORMATS = ['glb', 'gltf', 'obj', 'stl', 'ply'] as const;
export type MeshFormat = (typeof MESH_FORMATS)[number];

export const TEXTURE_SLOTS = [
  'baseColor', 'normal', 'roughness', 'metallic', 'ao', 'emissive', 'height', 'opacity',
] as const;
export type TextureSlot = (typeof TEXTURE_SLOTS)[number];

/**
 * Which slots are colour and which are data.
 *
 * Getting this wrong is the single most common way a generated asset looks subtly broken: a
 * normal map decoded as sRGB gives soft, wrong-facing lighting that reads as "the mesh is bad".
 * The document records it per texture so the viewport never has to guess from a file name.
 */
export const SLOT_COLOR_SPACE: Readonly<Record<TextureSlot, 'srgb' | 'linear'>> = Object.freeze({
  baseColor: 'srgb', emissive: 'srgb',
  normal: 'linear', roughness: 'linear', metallic: 'linear', ao: 'linear', height: 'linear', opacity: 'linear',
});

export const SHADER_KINDS = ['standard', 'physical', 'phong', 'toon', 'matcap', 'unlit', 'custom'] as const;
export type ShaderKind = (typeof SHADER_KINDS)[number];

/**
 * How the viewport draws.
 *
 * `shaded-wireframe` is listed separately rather than as a flag because it is the mode people
 * actually work in when judging topology against form, and making it a combination to discover
 * means most people never find it.
 */
export const FRAME_MODES = [
  'shaded', 'wireframe', 'shaded-wireframe', 'normals', 'uv', 'depth', 'matcap', 'unlit',
] as const;
export type FrameMode = (typeof FRAME_MODES)[number];

export const ENVIRONMENTS = ['studio', 'sunset', 'neutral', 'none'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export interface MeshBounds { min: Vec3; max: Vec3; }

/**
 * What the geometry actually contains.
 *
 * Measured when the asset is attached, stored on the mesh, and never recomputed from the
 * document: the panel shows these the instant it opens, before a loader has parsed a 40 MiB GLB,
 * and a budget check in a tool call should not need a GPU.
 */
export interface MeshStats {
  vertices: number;
  triangles: number;
  submeshes: number;
  uvSets: number;
  hasNormals: boolean;
  hasTangents: boolean;
  hasSkin: boolean;
  bounds: MeshBounds;
}

/** Where something came from. Carried on meshes and textures so provenance survives an edit. */
export interface ModelSource {
  kind: 'generated' | 'imported' | 'authored';
  /** The request that produced it, when it was generated. */
  prompt: string | null;
  /** The concept art it was conditioned on, as an asset of this document. */
  conceptAssetId: string | null;
  generator: string | null;
  jobId: string | null;
  createdAt: string;
}

export interface ModelMesh {
  id: string;
  name: string;
  format: MeshFormat;
  assetId: string;
  visible: boolean;
  locked: boolean;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  /** The material this mesh is drawn with, or null to use the asset's own. */
  materialId: string | null;
  stats: MeshStats;
  source: ModelSource | null;
}

export interface ModelTexture {
  id: string;
  name: string;
  assetId: string;
  slot: TextureSlot;
  width: number;
  height: number;
  colorSpace: 'srgb' | 'linear';
  source: ModelSource | null;
}

export interface ModelShader {
  id: string;
  name: string;
  kind: ShaderKind;
  doubleSided: boolean;
  transparent: boolean;
  /** Draw this shader's surfaces as wireframe regardless of the frame mode. */
  wireframe: boolean;
  /** Defaults the material inherits. Numbers, colours as #rrggbb, or flags. */
  uniforms: Record<string, number | string | boolean>;
  /** `custom` only. Held as text so it round-trips a project export unchanged. */
  vertexSource: string | null;
  fragmentSource: string | null;
  note: string;
}

export interface ModelMaterial {
  id: string;
  name: string;
  shaderId: string;
  baseColor: string;
  metallic: number;
  roughness: number;
  emissive: string;
  emissiveIntensity: number;
  opacity: number;
  normalScale: number;
  aoIntensity: number;
  /** Slot to texture id. A slot with no entry is flat, not black. */
  maps: Partial<Record<TextureSlot, string>>;
}

export interface ModelNote {
  id: string;
  body: string;
  author: 'person' | 'atoma';
  createdAt: string;
  /** What the note is about: a mesh, a point in model space, both, or the document as a whole. */
  anchor: { meshId: string | null; point: Vec3 | null } | null;
  resolved: boolean;
}

export interface ModelView {
  frameMode: FrameMode;
  background: string;
  grid: boolean;
  axes: boolean;
  environment: Environment;
  exposure: number;
  autoRotate: boolean;
}

export interface ModelDocument {
  version: 1;
  id: string;
  title: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  /** Real-world scale, so a prop generated at "1 unit tall" can be told what that means. */
  unit: 'meter' | 'centimeter';
  upAxis: 'y' | 'z';
  meshes: ModelMesh[];
  materials: ModelMaterial[];
  textures: ModelTexture[];
  shaders: ModelShader[];
  notes: ModelNote[];
  view: ModelView;
}

export interface ModelDocumentView {
  document: ModelDocument;
  canUndo: boolean;
  canRedo: boolean;
}

export interface ModelDocumentSummary {
  id: string;
  title: string;
  revision: number;
  updatedAt: string;
  meshCount: number;
  triangles: number;
  openNotes: number;
}

export interface ModelCreateOptions {
  title?: string;
  unit?: 'meter' | 'centimeter';
  upAxis?: 'y' | 'z';
}

// ---------------------------------------------------------------------------- identifiers

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function identifier(value: unknown, what: string): string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new Error(`Invalid ${what} id. Use letters, numbers, dot, dash or underscore, up to 64 characters.`);
  }
  return value;
}

export const modelId = (value: unknown): string => identifier(value, 'model document');

/**
 * An asset id is its own content hash, not a free-form name.
 *
 * `asset-<sha256>.<ext>` is 74 characters, which the general identifier rule rejects — and it
 * should stay rejected there, because an id that reaches a file name must not be allowed to be
 * anything a caller fancies. This is the narrower rule for the one case: a fixed prefix, exactly
 * 64 lowercase hex digits, and an extension from the closed set the store writes. It cannot
 * contain a separator or a dot segment, so it cannot walk out of the assets directory.
 */
const ASSET_PATTERN = /^asset-[a-f0-9]{64}\.(?:glb|gltf|obj|stl|ply|png|jpg)$/;

export const isModelAssetId = (value: unknown): value is string =>
  typeof value === 'string' && ASSET_PATTERN.test(value);

export function modelAssetId(value: unknown): string {
  if (!isModelAssetId(value)) {
    throw new Error('Invalid model asset id. Assets are named for their own content hash.');
  }
  return value;
}

function text(value: unknown, what: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string') throw new Error(`${what} must be text.`);
  const trimmed = value.replace(/\0/g, '').trimEnd();
  if (!allowEmpty && !trimmed.trim()) throw new Error(`${what} cannot be empty.`);
  if (trimmed.length > max) throw new Error(`${what} is longer than ${max} characters.`);
  return trimmed;
}

function flag(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${what} must be true or false.`);
  return value;
}

function finite(value: unknown, what: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${what} must be a number from ${min} to ${max}.`);
  }
  return value;
}

function counted(value: unknown, what: string, max: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > max) {
    throw new Error(`${what} must be a whole number from 0 to ${max}.`);
  }
  return value as number;
}

function colour(value: unknown, what: string): string {
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error(`${what} must be a #rrggbb colour.`);
  }
  return value.toLowerCase();
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], what: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new Error(`${what} must be one of: ${allowed.join(', ')}.`);
  }
  return value as T;
}

function timestamp(value: unknown, what: string): string {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new Error(`${what} must be an ISO timestamp.`);
  return value;
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${what} must be an object.`);
  return value as Record<string, unknown>;
}

function vector(value: unknown, what: string, limit = 100_000): Vec3 {
  const source = record(value, what);
  return {
    x: finite(source.x, `${what}.x`, -limit, limit),
    y: finite(source.y, `${what}.y`, -limit, limit),
    z: finite(source.z, `${what}.z`, -limit, limit),
  };
}

const vec3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

// ---------------------------------------------------------------------------- validation

export function validateSource(value: unknown): ModelSource | null {
  if (value === null || value === undefined) return null;
  const source = record(value, 'source');
  return {
    kind: oneOf(source.kind, ['generated', 'imported', 'authored'] as const, 'source.kind'),
    prompt: source.prompt === null || source.prompt === undefined ? null : text(source.prompt, 'source.prompt', 8000, true),
    conceptAssetId: source.conceptAssetId === null || source.conceptAssetId === undefined
      ? null : modelAssetId(source.conceptAssetId),
    generator: source.generator === null || source.generator === undefined ? null : text(source.generator, 'source.generator', 120),
    jobId: source.jobId === null || source.jobId === undefined ? null : text(source.jobId, 'source.jobId', 120),
    createdAt: timestamp(source.createdAt, 'source.createdAt'),
  };
}

export function validateMeshStats(value: unknown): MeshStats {
  const source = record(value, 'stats');
  const bounds = record(source.bounds, 'stats.bounds');
  const min = vector(bounds.min, 'stats.bounds.min');
  const max = vector(bounds.max, 'stats.bounds.max');
  if (max.x < min.x || max.y < min.y || max.z < min.z) throw new Error('stats.bounds.max must not be below its min.');
  return {
    vertices: counted(source.vertices, 'stats.vertices', 200_000_000),
    triangles: counted(source.triangles, 'stats.triangles', 200_000_000),
    submeshes: counted(source.submeshes, 'stats.submeshes', 4096),
    uvSets: counted(source.uvSets, 'stats.uvSets', 8),
    hasNormals: flag(source.hasNormals, 'stats.hasNormals'),
    hasTangents: flag(source.hasTangents, 'stats.hasTangents'),
    hasSkin: flag(source.hasSkin, 'stats.hasSkin'),
    bounds: { min, max },
  };
}

export function validateMesh(value: unknown): ModelMesh {
  const source = record(value, 'mesh');
  return {
    id: identifier(source.id, 'mesh'),
    name: text(source.name, 'mesh.name', 120),
    format: oneOf(source.format, MESH_FORMATS, 'mesh.format'),
    assetId: modelAssetId(source.assetId),
    visible: flag(source.visible, 'mesh.visible'),
    locked: flag(source.locked, 'mesh.locked'),
    position: vector(source.position, 'mesh.position'),
    rotation: vector(source.rotation, 'mesh.rotation', 3600),
    scale: vector(source.scale, 'mesh.scale', 10_000),
    materialId: source.materialId === null || source.materialId === undefined
      ? null : identifier(source.materialId, 'mesh.materialId'),
    stats: validateMeshStats(source.stats),
    source: validateSource(source.source),
  };
}

export function validateTexture(value: unknown): ModelTexture {
  const source = record(value, 'texture');
  const slot = oneOf(source.slot, TEXTURE_SLOTS, 'texture.slot');
  const declared = source.colorSpace === undefined ? SLOT_COLOR_SPACE[slot]
    : oneOf(source.colorSpace, ['srgb', 'linear'] as const, 'texture.colorSpace');
  return {
    id: identifier(source.id, 'texture'),
    name: text(source.name, 'texture.name', 120),
    assetId: modelAssetId(source.assetId),
    slot,
    width: counted(source.width, 'texture.width', 16384),
    height: counted(source.height, 'texture.height', 16384),
    colorSpace: declared,
    source: validateSource(source.source),
  };
}

export function validateShader(value: unknown): ModelShader {
  const source = record(value, 'shader');
  const kind = oneOf(source.kind, SHADER_KINDS, 'shader.kind');
  const uniforms: Record<string, number | string | boolean> = {};
  const declared = source.uniforms === undefined ? {} : record(source.uniforms, 'shader.uniforms');
  const names = Object.keys(declared);
  if (names.length > 64) throw new Error('A shader can declare at most 64 uniforms.');
  for (const name of names) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,47}$/.test(name)) throw new Error(`Invalid uniform name "${name}".`);
    const entry = declared[name];
    if (typeof entry === 'number') uniforms[name] = finite(entry, `uniform ${name}`, -1e6, 1e6);
    else if (typeof entry === 'boolean') uniforms[name] = entry;
    else uniforms[name] = text(entry, `uniform ${name}`, 64, true);
  }
  const custom = kind === 'custom';
  const shaderSource = (field: 'vertexSource' | 'fragmentSource') => {
    const entry = source[field];
    if (entry === null || entry === undefined) return null;
    if (!custom) throw new Error(`Only a custom shader can carry ${field}.`);
    return text(entry, `shader.${field}`, MODEL_SHADER_SOURCE_CHARS, true);
  };
  return {
    id: identifier(source.id, 'shader'),
    name: text(source.name, 'shader.name', 120),
    kind,
    doubleSided: flag(source.doubleSided, 'shader.doubleSided'),
    transparent: flag(source.transparent, 'shader.transparent'),
    wireframe: flag(source.wireframe, 'shader.wireframe'),
    uniforms,
    vertexSource: shaderSource('vertexSource'),
    fragmentSource: shaderSource('fragmentSource'),
    note: source.note === undefined ? '' : text(source.note, 'shader.note', 600, true),
  };
}

export function validateMaterial(value: unknown): ModelMaterial {
  const source = record(value, 'material');
  const maps: Partial<Record<TextureSlot, string>> = {};
  const declared = source.maps === undefined ? {} : record(source.maps, 'material.maps');
  for (const slot of Object.keys(declared)) {
    const key = oneOf(slot, TEXTURE_SLOTS, 'material.maps key');
    const entry = declared[slot];
    if (entry === null || entry === undefined) continue;
    maps[key] = identifier(entry, `material.maps.${key}`);
  }
  return {
    id: identifier(source.id, 'material'),
    name: text(source.name, 'material.name', 120),
    shaderId: identifier(source.shaderId, 'material.shaderId'),
    baseColor: colour(source.baseColor, 'material.baseColor'),
    metallic: finite(source.metallic, 'material.metallic', 0, 1),
    roughness: finite(source.roughness, 'material.roughness', 0, 1),
    emissive: colour(source.emissive, 'material.emissive'),
    emissiveIntensity: finite(source.emissiveIntensity, 'material.emissiveIntensity', 0, 64),
    opacity: finite(source.opacity, 'material.opacity', 0, 1),
    normalScale: finite(source.normalScale, 'material.normalScale', -8, 8),
    aoIntensity: finite(source.aoIntensity, 'material.aoIntensity', 0, 4),
    maps,
  };
}

export function validateNote(value: unknown): ModelNote {
  const source = record(value, 'note');
  let anchor: ModelNote['anchor'] = null;
  if (source.anchor !== null && source.anchor !== undefined) {
    const declared = record(source.anchor, 'note.anchor');
    anchor = {
      meshId: declared.meshId === null || declared.meshId === undefined ? null : identifier(declared.meshId, 'note.anchor.meshId'),
      point: declared.point === null || declared.point === undefined ? null : vector(declared.point, 'note.anchor.point'),
    };
    if (!anchor.meshId && !anchor.point) anchor = null;
  }
  return {
    id: identifier(source.id, 'note'),
    body: text(source.body, 'note.body', MODEL_NOTE_CHARS),
    author: oneOf(source.author, ['person', 'atoma'] as const, 'note.author'),
    createdAt: timestamp(source.createdAt, 'note.createdAt'),
    anchor,
    resolved: flag(source.resolved, 'note.resolved'),
  };
}

export function validateView(value: unknown): ModelView {
  const source = record(value, 'view');
  return {
    frameMode: oneOf(source.frameMode, FRAME_MODES, 'view.frameMode'),
    background: colour(source.background, 'view.background'),
    grid: flag(source.grid, 'view.grid'),
    axes: flag(source.axes, 'view.axes'),
    environment: oneOf(source.environment, ENVIRONMENTS, 'view.environment'),
    exposure: finite(source.exposure, 'view.exposure', 0, 8),
    autoRotate: flag(source.autoRotate, 'view.autoRotate'),
  };
}

function uniqueIds(entries: readonly { id: string }[], what: string): void {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.id)) throw new Error(`Duplicate ${what} id "${entry.id}".`);
    seen.add(entry.id);
  }
}

function list<T>(value: unknown, what: string, max: number, validate: (entry: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new Error(`${what} must be a list.`);
  if (value.length > max) throw new Error(`A model document holds at most ${max} ${what}.`);
  return value.map(validate);
}

/**
 * Check a whole document, including the references between its lists.
 *
 * The cross-checks are the part that matters. A material pointing at a shader that was deleted,
 * or a map pointing at a texture that never existed, draws as magenta or as nothing — a failure
 * that surfaces as "the viewport is broken" three steps after the edit that caused it. Refusing
 * the edit instead means the bad state cannot be written, by the panel or by a tool call.
 */
export function validateModelDocument(value: unknown): ModelDocument {
  const source = record(value, 'model document');
  if (source.version !== 1) throw new Error('This model document uses an unsupported version.');
  const meshes = list(source.meshes, 'meshes', MAX_MESHES, validateMesh);
  const materials = list(source.materials, 'materials', MAX_MATERIALS, validateMaterial);
  const textures = list(source.textures, 'textures', MAX_TEXTURES, validateTexture);
  const shaders = list(source.shaders, 'shaders', MAX_SHADERS, validateShader);
  const notes = list(source.notes, 'notes', MAX_NOTES, validateNote);
  uniqueIds(meshes, 'mesh');
  uniqueIds(materials, 'material');
  uniqueIds(textures, 'texture');
  uniqueIds(shaders, 'shader');
  uniqueIds(notes, 'note');

  const shaderIds = new Set(shaders.map((shader) => shader.id));
  const textureIds = new Set(textures.map((texture) => texture.id));
  const materialIds = new Set(materials.map((material) => material.id));
  const meshIds = new Set(meshes.map((mesh) => mesh.id));
  for (const material of materials) {
    if (!shaderIds.has(material.shaderId)) {
      throw new Error(`Material "${material.id}" uses shader "${material.shaderId}", which this document does not have.`);
    }
    for (const [slot, textureId] of Object.entries(material.maps)) {
      if (textureId && !textureIds.has(textureId)) {
        throw new Error(`Material "${material.id}" binds ${slot} to texture "${textureId}", which this document does not have.`);
      }
    }
  }
  for (const mesh of meshes) {
    if (mesh.materialId && !materialIds.has(mesh.materialId)) {
      throw new Error(`Mesh "${mesh.id}" uses material "${mesh.materialId}", which this document does not have.`);
    }
  }
  for (const note of notes) {
    if (note.anchor?.meshId && !meshIds.has(note.anchor.meshId)) {
      throw new Error(`Note "${note.id}" is anchored to mesh "${note.anchor.meshId}", which this document does not have.`);
    }
  }

  return {
    version: 1,
    id: modelId(source.id),
    title: text(source.title, 'title', 200),
    revision: counted(source.revision, 'revision', Number.MAX_SAFE_INTEGER),
    createdAt: timestamp(source.createdAt, 'createdAt'),
    updatedAt: timestamp(source.updatedAt, 'updatedAt'),
    unit: oneOf(source.unit, ['meter', 'centimeter'] as const, 'unit'),
    upAxis: oneOf(source.upAxis, ['y', 'z'] as const, 'upAxis'),
    meshes, materials, textures, shaders, notes,
    view: validateView(source.view),
  };
}

// ---------------------------------------------------------------------------- construction

export const emptyMeshStats = (): MeshStats => ({
  vertices: 0, triangles: 0, submeshes: 0, uvSets: 0,
  hasNormals: false, hasTangents: false, hasSkin: false,
  bounds: { min: vec3(0, 0, 0), max: vec3(0, 0, 0) },
});

/**
 * The shader every new document starts with.
 *
 * A document with no shader cannot hold a material, and a material is what a generated mesh needs
 * the moment its first texture arrives. Shipping one means the texture pass never has to invent
 * a surface model, and "apply a different shader" has something to be different *from*.
 */
export const defaultShader = (): ModelShader => ({
  id: 'shader-standard',
  name: 'Standard PBR',
  kind: 'standard',
  doubleSided: false,
  transparent: false,
  wireframe: false,
  uniforms: {},
  vertexSource: null,
  fragmentSource: null,
  note: 'Metallic-roughness, the surface model glTF and every generator here already speak.',
});

export const defaultMaterial = (shaderId = 'shader-standard'): ModelMaterial => ({
  id: 'material-default',
  name: 'Default surface',
  shaderId,
  baseColor: '#cccccc',
  metallic: 0,
  roughness: 0.65,
  emissive: '#000000',
  emissiveIntensity: 0,
  opacity: 1,
  normalScale: 1,
  aoIntensity: 1,
  maps: {},
});

export const defaultView = (): ModelView => ({
  frameMode: 'shaded',
  background: '#1a1a1f',
  grid: true,
  axes: false,
  environment: 'studio',
  exposure: 1,
  autoRotate: false,
});

export function emptyModelDocument(id: string, options: ModelCreateOptions = {}): ModelDocument {
  const now = new Date().toISOString();
  const shader = defaultShader();
  return {
    version: 1,
    id: modelId(id),
    title: options.title === undefined ? 'Untitled model' : text(options.title, 'title', 200),
    revision: 0,
    createdAt: now,
    updatedAt: now,
    unit: options.unit === undefined ? 'meter' : oneOf(options.unit, ['meter', 'centimeter'] as const, 'unit'),
    upAxis: options.upAxis === undefined ? 'y' : oneOf(options.upAxis, ['y', 'z'] as const, 'upAxis'),
    meshes: [],
    materials: [defaultMaterial(shader.id)],
    textures: [],
    shaders: [shader],
    notes: [],
    view: defaultView(),
  };
}

export function newMesh(id: string, name: string, format: MeshFormat, assetId: string, stats?: Partial<MeshStats>): ModelMesh {
  return {
    id: identifier(id, 'mesh'),
    name: text(name, 'mesh.name', 120),
    format,
    assetId: modelAssetId(assetId),
    visible: true,
    locked: false,
    position: vec3(0, 0, 0),
    rotation: vec3(0, 0, 0),
    scale: vec3(1, 1, 1),
    materialId: null,
    stats: { ...emptyMeshStats(), ...stats, bounds: stats?.bounds ?? emptyMeshStats().bounds },
    source: null,
  };
}

// ---------------------------------------------------------------------------- edits

export type ModelEdit =
  | { op: 'set-document'; title?: string; unit?: 'meter' | 'centimeter'; upAxis?: 'y' | 'z' }
  | { op: 'set-view'; patch: Partial<ModelView> }
  | { op: 'add-mesh'; mesh: ModelMesh }
  | { op: 'update-mesh'; meshId: string; patch: Partial<Omit<ModelMesh, 'id'>> }
  | { op: 'remove-mesh'; meshId: string }
  | { op: 'reorder-mesh'; meshId: string; beforeId: string | null }
  | { op: 'add-material'; material: ModelMaterial }
  | { op: 'update-material'; materialId: string; patch: Partial<Omit<ModelMaterial, 'id'>> }
  | { op: 'remove-material'; materialId: string }
  | { op: 'assign-material'; meshId: string; materialId: string | null }
  | { op: 'add-texture'; texture: ModelTexture }
  | { op: 'update-texture'; textureId: string; patch: Partial<Omit<ModelTexture, 'id' | 'assetId'>> }
  | { op: 'remove-texture'; textureId: string }
  | { op: 'bind-texture'; materialId: string; slot: TextureSlot; textureId: string | null }
  | { op: 'add-shader'; shader: ModelShader }
  | { op: 'update-shader'; shaderId: string; patch: Partial<Omit<ModelShader, 'id'>> }
  | { op: 'remove-shader'; shaderId: string }
  | { op: 'apply-shader'; materialId: string; shaderId: string }
  | { op: 'add-note'; note: ModelNote }
  | { op: 'update-note'; noteId: string; patch: Partial<Pick<ModelNote, 'body' | 'resolved' | 'anchor'>> }
  | { op: 'remove-note'; noteId: string };

function find<T extends { id: string }>(entries: T[], id: string, what: string): T {
  const entry = entries.find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`This document has no ${what} "${id}".`);
  return entry;
}

function replace<T extends { id: string }>(entries: T[], id: string, next: T): T[] {
  return entries.map((entry) => (entry.id === id ? next : entry));
}

function applyEdit(document: ModelDocument, edit: ModelEdit): ModelDocument {
  switch (edit.op) {
    case 'set-document':
      return {
        ...document,
        title: edit.title === undefined ? document.title : text(edit.title, 'title', 200),
        unit: edit.unit === undefined ? document.unit : oneOf(edit.unit, ['meter', 'centimeter'] as const, 'unit'),
        upAxis: edit.upAxis === undefined ? document.upAxis : oneOf(edit.upAxis, ['y', 'z'] as const, 'upAxis'),
      };
    case 'set-view':
      return { ...document, view: validateView({ ...document.view, ...record(edit.patch, 'view patch') }) };

    case 'add-mesh': {
      const mesh = validateMesh(edit.mesh);
      if (document.meshes.some((entry) => entry.id === mesh.id)) throw new Error(`Mesh "${mesh.id}" already exists.`);
      return { ...document, meshes: [...document.meshes, mesh] };
    }
    case 'update-mesh': {
      const mesh = find(document.meshes, identifier(edit.meshId, 'mesh'), 'mesh');
      if (mesh.locked) throw new Error(`Mesh "${mesh.id}" is locked. Unlock it before changing it.`);
      const next = validateMesh({ ...mesh, ...record(edit.patch, 'mesh patch'), id: mesh.id });
      return { ...document, meshes: replace(document.meshes, mesh.id, next) };
    }
    case 'remove-mesh': {
      const mesh = find(document.meshes, identifier(edit.meshId, 'mesh'), 'mesh');
      if (mesh.locked) throw new Error(`Mesh "${mesh.id}" is locked. Unlock it before removing it.`);
      return {
        ...document,
        meshes: document.meshes.filter((entry) => entry.id !== mesh.id),
        // A note about a mesh that is gone is a note about nothing, and keeping it would fail
        // the document's own reference check on the next read.
        notes: document.notes.filter((note) => note.anchor?.meshId !== mesh.id),
      };
    }
    case 'reorder-mesh': {
      const mesh = find(document.meshes, identifier(edit.meshId, 'mesh'), 'mesh');
      const rest = document.meshes.filter((entry) => entry.id !== mesh.id);
      if (edit.beforeId === null || edit.beforeId === undefined) return { ...document, meshes: [...rest, mesh] };
      const target = identifier(edit.beforeId, 'mesh');
      const index = rest.findIndex((entry) => entry.id === target);
      if (index === -1) throw new Error(`This document has no mesh "${target}" to order before.`);
      return { ...document, meshes: [...rest.slice(0, index), mesh, ...rest.slice(index)] };
    }

    case 'add-material': {
      const material = validateMaterial(edit.material);
      if (document.materials.some((entry) => entry.id === material.id)) throw new Error(`Material "${material.id}" already exists.`);
      return { ...document, materials: [...document.materials, material] };
    }
    case 'update-material': {
      const material = find(document.materials, identifier(edit.materialId, 'material'), 'material');
      const patch = record(edit.patch, 'material patch');
      const maps = 'maps' in patch ? { ...material.maps, ...record(patch.maps, 'material.maps') } : material.maps;
      return {
        ...document,
        materials: replace(document.materials, material.id, validateMaterial({ ...material, ...patch, maps, id: material.id })),
      };
    }
    case 'remove-material': {
      const material = find(document.materials, identifier(edit.materialId, 'material'), 'material');
      if (document.materials.length === 1) throw new Error('A model keeps at least one material.');
      return {
        ...document,
        materials: document.materials.filter((entry) => entry.id !== material.id),
        meshes: document.meshes.map((mesh) => (mesh.materialId === material.id ? { ...mesh, materialId: null } : mesh)),
      };
    }
    case 'assign-material': {
      const mesh = find(document.meshes, identifier(edit.meshId, 'mesh'), 'mesh');
      if (mesh.locked) throw new Error(`Mesh "${mesh.id}" is locked.`);
      const materialId = edit.materialId === null || edit.materialId === undefined
        ? null : find(document.materials, identifier(edit.materialId, 'material'), 'material').id;
      return { ...document, meshes: replace(document.meshes, mesh.id, { ...mesh, materialId }) };
    }

    case 'add-texture': {
      const texture = validateTexture(edit.texture);
      if (document.textures.some((entry) => entry.id === texture.id)) throw new Error(`Texture "${texture.id}" already exists.`);
      return { ...document, textures: [...document.textures, texture] };
    }
    case 'update-texture': {
      const texture = find(document.textures, identifier(edit.textureId, 'texture'), 'texture');
      const patch = record(edit.patch, 'texture patch');
      return {
        ...document,
        textures: replace(document.textures, texture.id,
          validateTexture({ ...texture, ...patch, id: texture.id, assetId: texture.assetId })),
      };
    }
    case 'remove-texture': {
      const texture = find(document.textures, identifier(edit.textureId, 'texture'), 'texture');
      return {
        ...document,
        textures: document.textures.filter((entry) => entry.id !== texture.id),
        materials: document.materials.map((material) => {
          const maps = { ...material.maps };
          let touched = false;
          for (const slot of TEXTURE_SLOTS) {
            if (maps[slot] === texture.id) { delete maps[slot]; touched = true; }
          }
          return touched ? { ...material, maps } : material;
        }),
      };
    }
    case 'bind-texture': {
      const material = find(document.materials, identifier(edit.materialId, 'material'), 'material');
      const slot = oneOf(edit.slot, TEXTURE_SLOTS, 'slot');
      const maps = { ...material.maps };
      if (edit.textureId === null || edit.textureId === undefined) delete maps[slot];
      else {
        const texture = find(document.textures, identifier(edit.textureId, 'texture'), 'texture');
        // A roughness map in the base-colour slot is a silent visual bug, not an error the
        // person will trace back to this call, so the slot has to agree with the texture.
        if (texture.slot !== slot) {
          throw new Error(`Texture "${texture.id}" is a ${texture.slot} map and cannot be bound to ${slot}. Change its slot first if that is wrong.`);
        }
        maps[slot] = texture.id;
      }
      return { ...document, materials: replace(document.materials, material.id, { ...material, maps }) };
    }

    case 'add-shader': {
      const shader = validateShader(edit.shader);
      if (document.shaders.some((entry) => entry.id === shader.id)) throw new Error(`Shader "${shader.id}" already exists.`);
      return { ...document, shaders: [...document.shaders, shader] };
    }
    case 'update-shader': {
      const shader = find(document.shaders, identifier(edit.shaderId, 'shader'), 'shader');
      const patch = record(edit.patch, 'shader patch');
      const uniforms = 'uniforms' in patch ? { ...shader.uniforms, ...record(patch.uniforms, 'shader.uniforms') } : shader.uniforms;
      return {
        ...document,
        shaders: replace(document.shaders, shader.id, validateShader({ ...shader, ...patch, uniforms, id: shader.id })),
      };
    }
    case 'remove-shader': {
      const shader = find(document.shaders, identifier(edit.shaderId, 'shader'), 'shader');
      if (document.shaders.length === 1) throw new Error('A model keeps at least one shader.');
      const used = document.materials.filter((material) => material.shaderId === shader.id);
      if (used.length) {
        throw new Error(`Shader "${shader.id}" is still used by ${used.map((material) => `"${material.id}"`).join(', ')}. Apply another shader to them first.`);
      }
      return { ...document, shaders: document.shaders.filter((entry) => entry.id !== shader.id) };
    }
    case 'apply-shader': {
      const material = find(document.materials, identifier(edit.materialId, 'material'), 'material');
      const shader = find(document.shaders, identifier(edit.shaderId, 'shader'), 'shader');
      return { ...document, materials: replace(document.materials, material.id, { ...material, shaderId: shader.id }) };
    }

    case 'add-note': {
      const note = validateNote(edit.note);
      if (document.notes.some((entry) => entry.id === note.id)) throw new Error(`Note "${note.id}" already exists.`);
      if (note.anchor?.meshId) find(document.meshes, note.anchor.meshId, 'mesh');
      return { ...document, notes: [...document.notes, note] };
    }
    case 'update-note': {
      const note = find(document.notes, identifier(edit.noteId, 'note'), 'note');
      const next = validateNote({ ...note, ...record(edit.patch, 'note patch'), id: note.id });
      if (next.anchor?.meshId) find(document.meshes, next.anchor.meshId, 'mesh');
      return { ...document, notes: replace(document.notes, note.id, next) };
    }
    case 'remove-note': {
      const note = find(document.notes, identifier(edit.noteId, 'note'), 'note');
      return { ...document, notes: document.notes.filter((entry) => entry.id !== note.id) };
    }

    default:
      throw new Error(`Unknown model edit operation "${(edit as { op?: string }).op ?? ''}".`);
  }
}

/**
 * Apply a batch of edits as one transaction.
 *
 * All or nothing, and validated as a whole at the end: a batch that adds a texture and binds it
 * is two edits that are only legal together, and a batch that half-applied would leave a document
 * that its own validator rejects.
 */
export function applyModelEdits(document: ModelDocument, edits: readonly ModelEdit[]): ModelDocument {
  if (!Array.isArray(edits) || !edits.length) throw new Error('Supply at least one edit.');
  if (edits.length > 100) throw new Error('Supply at most 100 edits in one transaction.');
  let next = document;
  for (const edit of edits) next = applyEdit(next, record(edit, 'edit') as unknown as ModelEdit);
  return validateModelDocument({
    ...next,
    revision: document.revision + 1,
    updatedAt: new Date().toISOString(),
  });
}

// ---------------------------------------------------------------------------- reporting

export const documentTriangles = (document: ModelDocument): number =>
  document.meshes.reduce((total, mesh) => total + mesh.stats.triangles, 0);

export const documentVertices = (document: ModelDocument): number =>
  document.meshes.reduce((total, mesh) => total + mesh.stats.vertices, 0);

export function summarizeModelDocument(document: ModelDocument): ModelDocumentSummary {
  return {
    id: document.id,
    title: document.title,
    revision: document.revision,
    updatedAt: document.updatedAt,
    meshCount: document.meshes.length,
    triangles: documentTriangles(document),
    openNotes: document.notes.filter((note) => !note.resolved).length,
  };
}

/**
 * Everything the panel's statistics strip shows, computed once.
 *
 * `missingMaps` is the one worth explaining: a metallic-roughness material with no roughness map
 * is legal and common, but a *generated* asset that came back without one usually means the
 * texture pass failed rather than that flat roughness was intended. Surfacing it as a count is
 * how someone notices before they ship the prop.
 */
export interface ModelStatistics {
  meshes: number;
  visibleMeshes: number;
  vertices: number;
  triangles: number;
  submeshes: number;
  materials: number;
  textures: number;
  shaders: number;
  textureMegapixels: number;
  openNotes: number;
  missingMaps: number;
  meshesWithoutUvs: number;
  meshesWithoutNormals: number;
  bounds: MeshBounds | null;
}

export function modelStatistics(document: ModelDocument): ModelStatistics {
  const visible = document.meshes.filter((mesh) => mesh.visible);
  let bounds: MeshBounds | null = null;
  for (const mesh of visible) {
    // Transform-aware only in scale and offset: a rotated bound would need the eight corners and
    // the figure is a working estimate for a budget strip, not a physics AABB.
    const min = {
      x: mesh.stats.bounds.min.x * mesh.scale.x + mesh.position.x,
      y: mesh.stats.bounds.min.y * mesh.scale.y + mesh.position.y,
      z: mesh.stats.bounds.min.z * mesh.scale.z + mesh.position.z,
    };
    const max = {
      x: mesh.stats.bounds.max.x * mesh.scale.x + mesh.position.x,
      y: mesh.stats.bounds.max.y * mesh.scale.y + mesh.position.y,
      z: mesh.stats.bounds.max.z * mesh.scale.z + mesh.position.z,
    };
    bounds = bounds === null ? { min, max } : {
      min: { x: Math.min(bounds.min.x, min.x), y: Math.min(bounds.min.y, min.y), z: Math.min(bounds.min.z, min.z) },
      max: { x: Math.max(bounds.max.x, max.x), y: Math.max(bounds.max.y, max.y), z: Math.max(bounds.max.z, max.z) },
    };
  }
  const used = new Set(document.meshes.map((mesh) => mesh.materialId).filter((id): id is string => Boolean(id)));
  const inUse = document.materials.filter((material) => used.has(material.id) || used.size === 0);
  const missingMaps = inUse.reduce((total, material) => {
    const absent = (['baseColor', 'normal', 'roughness'] as const).filter((slot) => !material.maps[slot]);
    return total + absent.length;
  }, 0);
  return {
    meshes: document.meshes.length,
    visibleMeshes: visible.length,
    vertices: documentVertices(document),
    triangles: documentTriangles(document),
    submeshes: document.meshes.reduce((total, mesh) => total + mesh.stats.submeshes, 0),
    materials: document.materials.length,
    textures: document.textures.length,
    shaders: document.shaders.length,
    textureMegapixels: Math.round(
      document.textures.reduce((total, texture) => total + (texture.width * texture.height) / 1e6, 0) * 100,
    ) / 100,
    openNotes: document.notes.filter((note) => !note.resolved).length,
    missingMaps,
    meshesWithoutUvs: document.meshes.filter((mesh) => mesh.stats.uvSets === 0).length,
    meshesWithoutNormals: document.meshes.filter((mesh) => !mesh.stats.hasNormals).length,
    bounds,
  };
}

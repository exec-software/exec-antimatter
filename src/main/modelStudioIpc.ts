import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { MODEL_MESH_BYTES, MODEL_TEXTURE_BYTES, type MeshFormat, type ModelCreateOptions, type ModelEdit, type TextureSlot } from '../api/modelStudio';
import type { ModelDocumentStore } from './modelDocuments';
import type { ModelStackService } from './modelStack';
import type { ModelGenerationService } from './modelGeneration';

interface Dependencies {
  authorize(event: IpcMainInvokeEvent, writing: boolean): void;
  window(): BrowserWindow | null;
  documents: ModelDocumentStore;
  stack: ModelStackService;
  generation: ModelGenerationService;
  changed(id: string | null): void;
  beforeRemove?(id: string): void;
}

const MESH_EXTENSIONS: Readonly<Record<string, MeshFormat>> = Object.freeze({
  '.glb': 'glb', '.gltf': 'gltf', '.obj': 'obj', '.stl': 'stl', '.ply': 'ply',
});

/**
 * Read a chosen file without following a link out of where the person pointed.
 *
 * The same guard the image importer uses, with a mesh-sized limit. `O_NOFOLLOW` after the `lstat`
 * rather than instead of it: the stat tells us what was chosen, the flag stops a race between the
 * two from substituting something else.
 */
function boundedFile(path: string, limit: number): Buffer {
  const selected = lstatSync(path);
  if (!selected.isFile() || selected.isSymbolicLink()) throw new Error('Choose a file rather than a symbolic link.');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) throw new Error('The selected file is not a supported size.');
    const bytes = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const received = readSync(fd, bytes, count, bytes.length - count, null);
      if (received === 0) break;
      count += received;
    }
    if (count !== stat.size) throw new Error('The selected file changed while it was being read.');
    return bytes.subarray(0, count);
  } finally { closeSync(fd); }
}

export function registerModelStudioIpc(deps: Dependencies): void {
  const { documents, stack, generation } = deps;
  const settle = (view: ReturnType<ModelDocumentStore['read']>) => { deps.changed(view.document.id); return view; };

  const choose = async (title: string, name: string, extensions: string[]) => {
    const options = { title, properties: ['openFile' as const], filters: [{ name, extensions }] };
    const parent = deps.window();
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : result.filePaths[0] ?? null;
  };
  const save = async (title: string, name: string, extension: string, bytes: string | Buffer) => {
    const options = {
      title,
      defaultPath: `${basename(name).replace(/[^a-zA-Z0-9 _.-]/g, '_').slice(0, 120) || 'Model'}.${extension}`,
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    };
    const parent = deps.window();
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return false;
    const temporary = join(dirname(result.filePath), `.antimatter-export-${randomUUID()}.tmp`);
    try {
      writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
      renameSync(temporary, result.filePath);
    } finally { rmSync(temporary, { force: true }); }
    return true;
  };

  // -------------------------------------------------------------------------- documents

  ipcMain.handle('model-studio:list', (event) => { deps.authorize(event, false); return documents.list(); });
  ipcMain.handle('model-studio:read', (event, id: string) => { deps.authorize(event, false); return documents.read(id); });
  ipcMain.handle('model-studio:create', (event, options: unknown) => {
    deps.authorize(event, true); return settle(documents.create(options as ModelCreateOptions));
  });
  ipcMain.handle('model-studio:edit', (event, id: string, revision: number, edits: unknown) => {
    deps.authorize(event, true); return settle(documents.edit(id, revision, edits as ModelEdit[]));
  });
  for (const direction of ['undo', 'redo'] as const) {
    ipcMain.handle(`model-studio:${direction}`, (event, id: string, revision: number) => {
      deps.authorize(event, true); return settle(documents[direction](id, revision));
    });
  }
  ipcMain.handle('model-studio:remove', (event, id: string) => {
    deps.authorize(event, true);
    deps.beforeRemove?.(id);
    const list = documents.remove(id);
    deps.changed(null);
    return list;
  });

  /**
   * Import a mesh the person chose.
   *
   * The statistics come from the renderer, which is the only place with a glTF parser — and that
   * is why they are re-bounded by the document validator rather than trusted: a renderer-supplied
   * triangle count reaches a budget check, and a budget check that can be told any number is not
   * a check. The bytes themselves are read in main from the path the dialog returned.
   */
  ipcMain.handle('model-studio:importMesh', async (event, id: string, revision: number, stats: unknown) => {
    deps.authorize(event, true);
    documents.read(id);
    const path = await choose('Import a mesh', 'Mesh files', ['glb', 'gltf', 'obj', 'stl', 'ply']);
    if (!path) return null;
    deps.authorize(event, true);
    const format = MESH_EXTENSIONS[extname(path).toLowerCase()];
    if (!format) throw new Error('Choose a .glb, .gltf, .obj, .stl or .ply file.');
    const bytes = boundedFile(path, MODEL_MESH_BYTES);
    return settle(documents.importMesh(id, revision, {
      name: basename(path),
      format,
      bytes,
      stats: stats as never,
    }));
  });

  ipcMain.handle('model-studio:importMeshBytes', (event, id: string, revision: number, mesh: unknown) => {
    deps.authorize(event, true);
    const source = (mesh && typeof mesh === 'object' ? mesh : {}) as {
      name?: unknown; format?: unknown; bytes?: unknown; stats?: unknown;
    };
    if (!(source.bytes instanceof Uint8Array)) throw new Error('Supply the mesh as bytes.');
    return settle(documents.importMesh(id, revision, {
      name: typeof source.name === 'string' ? source.name : 'Mesh',
      format: source.format as MeshFormat,
      bytes: source.bytes,
      stats: source.stats as never,
    }));
  });

  ipcMain.handle('model-studio:importTexture', async (event, id: string, revision: number, slot: unknown, size: unknown) => {
    deps.authorize(event, true);
    documents.read(id);
    const path = await choose('Import a texture', 'Image files', ['png', 'jpg', 'jpeg']);
    if (!path) return null;
    deps.authorize(event, true);
    const dimensions = (size && typeof size === 'object' ? size : {}) as { width?: number; height?: number };
    return settle(documents.importTexture(id, revision, {
      name: basename(path),
      slot: slot as TextureSlot,
      bytes: boundedFile(path, MODEL_TEXTURE_BYTES),
      width: Number(dimensions.width ?? 0),
      height: Number(dimensions.height ?? 0),
    }));
  });

  ipcMain.handle('model-studio:readAsset', (event, id: string, assetId: string) => {
    deps.authorize(event, false);
    const { bytes, extension } = documents.readAsset(id, assetId);
    // Returned as bytes, not a data URL. The viewport hands these straight to a loader, and
    // base64 would be a third again as much over IPC for no benefit.
    return { bytes: new Uint8Array(bytes), extension };
  });

  ipcMain.handle('model-studio:exportProject', async (event, id: string) => {
    deps.authorize(event, false);
    const view = documents.read(id);
    return save('Export model project', view.document.title, 'antimodel', documents.exportDocument(id));
  });
  ipcMain.handle('model-studio:importProject', async (event) => {
    deps.authorize(event, true);
    const path = await choose('Open Antimatter model project', 'Model projects', ['antimodel']);
    if (!path) return null;
    deps.authorize(event, true);
    return settle(documents.importDocument(boundedFile(path, 16 * 1024 * 1024).toString('utf8')));
  });
  ipcMain.handle('model-studio:exportMesh', async (event, id: string, meshId: unknown) => {
    deps.authorize(event, false);
    const view = documents.read(id);
    const mesh = view.document.meshes.find((entry) => entry.id === meshId);
    if (!mesh) throw new Error('That mesh is not in this model.');
    const { bytes } = documents.readAsset(id, mesh.assetId);
    return save('Export mesh', mesh.name, mesh.format, bytes);
  });

  // -------------------------------------------------------------------------- the stack

  ipcMain.handle('model-studio:stackReport', (event, refresh: unknown) => {
    deps.authorize(event, false);
    return stack.report({ refresh: refresh === true });
  });
  ipcMain.handle('model-studio:stackPlan', (event, includeTextures: unknown) => {
    deps.authorize(event, false);
    return stack.plan({ includeTextures: includeTextures !== false });
  });
  ipcMain.handle('model-studio:stackProgress', (event) => { deps.authorize(event, false); return stack.state(); });
  ipcMain.handle('model-studio:stackInstall', async (event, includeTextures: unknown) => {
    // A write, and the heaviest one in the application: gigabytes of downloads whose licences the
    // person has to have seen. The renderer shows them; this is the gate that the action was
    // theirs and came from a trusted frame.
    deps.authorize(event, true);
    return stack.install({ includeTextures: includeTextures !== false });
  });
  ipcMain.handle('model-studio:stackCancel', (event) => { deps.authorize(event, true); return stack.cancel(); });
  ipcMain.handle('model-studio:stackRemove', (event) => { deps.authorize(event, true); return stack.removeAll(); });

  // -------------------------------------------------------------------------- generation

  ipcMain.handle('model-studio:generationState', (event) => { deps.authorize(event, false); return generation.state(); });
  ipcMain.handle('model-studio:configureGeneration', (event, profile: unknown) => {
    deps.authorize(event, true); return generation.configure(profile);
  });
  ipcMain.handle('model-studio:generate', (event, request: unknown) => {
    deps.authorize(event, true);
    return generation.start(request as Parameters<ModelGenerationService['start']>[0]);
  });
  ipcMain.handle('model-studio:cancelGeneration', (event, id: string) => {
    deps.authorize(event, true); return generation.cancel(id);
  });
}

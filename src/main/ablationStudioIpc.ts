import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { basename } from 'node:path';
import {
  ABLATION_REPORT_BYTES,
  parseAblationReport,
  type AblationLoadedReport,
} from '../api/ablationStudio';

interface Dependencies {
  authorize(event: IpcMainInvokeEvent): void;
  window(): BrowserWindow | null;
}

/**
 * Read a chosen file within a bound.
 *
 * The same shape as the image editor's reader, for the same reasons: no symlinks, no file
 * that grew into a directory between the dialog and the read, no file that changes under the
 * read, and nothing past the limit ever loaded. An evaluation report is small; anything that
 * is not is the wrong file.
 */
function boundedFile(path: string, limit: number): Buffer {
  const selected = lstatSync(path);
  if (!selected.isFile() || selected.isSymbolicLink()) {
    throw new Error('Choose an evaluation report file rather than a symbolic link.');
  }
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      throw new Error('That path is not a file.');
    }
    if (stat.size > limit) {
      throw new Error(
        `That file is ${Math.round(stat.size / 1024)} KiB; this studio reads reports up to ${Math.floor(limit / 1024)} KiB.`
      );
    }
    const bytes = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const received = readSync(fd, bytes, count, bytes.length - count, null);
      if (received === 0) break;
      count += received;
    }
    if (count !== stat.size) {
      throw new Error('The selected file changed while it was being read.');
    }
    return bytes.subarray(0, count);
  } finally {
    closeSync(fd);
  }
}

/**
 * The studio's file boundary.
 *
 * Main owns the dialog and the read, exactly as the image and audio editors do: the renderer
 * asks for a report and receives a validated one, or a sentence explaining why not. Nothing
 * else about the report is acted upon — no path is retained, no setting is applied, and the
 * parsed document never reaches a model or an inference route.
 */
export function registerAblationStudioIpc(deps: Dependencies): void {
  ipcMain.handle('ablation-studio:choose', async (event) => {
    deps.authorize(event);
    const options = {
      title: 'Import an ablation evaluation report',
      properties: ['openFile' as const],
      filters: [{ name: 'Ablation evaluation report', extensions: ['json'] }],
    };
    const parent = deps.window();
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    // Authorize again after the dialog: the person may have switched universe while it was up.
    deps.authorize(event);
    const path = result.filePaths[0];
    const bytes = boundedFile(path, ABLATION_REPORT_BYTES);
    const report = parseAblationReport(bytes.toString('utf8'));
    const provenance: AblationLoadedReport['provenance'] = {
      fileName: basename(path),
      byteSize: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      importedAt: new Date().toISOString(),
      origin: 'file',
    };
    return { report, provenance } satisfies AblationLoadedReport;
  });
}

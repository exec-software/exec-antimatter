import React from 'react';
import { createRoot } from 'react-dom/client';
import { EditorView } from '@codemirror/view';
import { diagnosticCount } from '@codemirror/lint';
import { EnvironmentPage } from '../../renderer/src/environment/EnvironmentPage';
import { actions, useEnvironment, type EnvironmentState } from '../../renderer/src/environment/store';
import { initializeAppearance } from '../../renderer/src/appearance';
import { DEFAULT_APPEARANCE } from '../../src/api/appearance';
import type { NyBuildResult } from '../../src/api/ny';

initializeAppearance({ initial: DEFAULT_APPEARANCE, get: async () => DEFAULT_APPEARANCE, update: async () => DEFAULT_APPEARANCE, onChanged: () => () => {} });
const files: Record<string, string> = {
  'src/main.ny': 'module demo\nfn main() -> i32\n    return 0\nend fn',
  'src/helper.ny': 'pub fn helper() -> i32\n    return 42\nend fn',
};
let root = '/synthetic/empty', serial = 1;
let state: EnvironmentState;
let saveFailure = false, compilerFailure = false, held = false, sdk = true;
let resolveBuild: ((value: NyBuildResult) => void) | null = null;
const calls = { create: [] as string[], write: [] as string[], check: [] as string[], build: [] as string[], inspect: [] as string[], run: [] as string[], custom: [] as string[], cancel: 0 };
const status = () => ({ available: sdk, lsp: sdk, compiler: sdk, debugger: sdk, interpreter: sdk, sdkPath: sdk ? '/synthetic/ny-sdk' : null, configuredPath: '', message: sdk ? 'Ny SDK ready' : 'Choose the Ny SDK to enable language tools' });
const result = (): NyBuildResult => compilerFailure ? { success: false, output: 'Compiler error', artifact: null,
  diagnostics: [{ path: 'src/main.ny', range: { start: { line: 2, character: 4 }, end: { line: 2, character: 10 } }, message: 'Synthetic compiler error', severity: 1 }] } : { success: true, output: '', artifact: null, diagnostics: [] };
const run = (command: string) => ({ id: `fixture-${serial++}`, spec: { command, args: [], cwd: root, label: command }, startedAt: 1, pid: 42, exit: { code: 0 } });
window.electronAPI = {
  environment: {
    open: async (directory: string | null) => { root = directory ?? root; return { root, entries: [] }; },
    read: async (path: string) => ({ path, text: path.endsWith('.nil') ? '' : files[path], modified: serial, binary: path.endsWith('.nil') }),
    unchanged: async () => true,
    write: async (path: string, text: string) => { if (saveFailure) throw new Error('Synthetic save failure'); calls.write.push(path); files[path] = text; return { path, text, modified: ++serial, binary: false }; },
    suggestCommand: async (path: string) => `ny run ${JSON.stringify(path)}`,
    debuggable: async () => true,
    run: async (command: string) => { calls.custom.push(command); return run(command); },
    stop: async () => {}, resize: async () => {}, input: async () => {},
  },
  ny: {
    status: async () => status(),
    restart: async () => status(),
    chooseSdk: async () => { sdk = !sdk; return status(); },
    createProject: async (name: string) => { calls.create.push(name); return { root: '/synthetic/generated/ny-demo', entry: 'src/main.ny' }; },
    check: async (path: string) => { calls.check.push(path); return held ? await new Promise<NyBuildResult>((resolve) => { resolveBuild = resolve; }) : result(); },
    build: async (path: string) => { calls.build.push(path); const next = result(); return next.success ? { ...next, artifact: '.ny-build/main.nil' } : next; },
    run: async (path: string) => { calls.run.push(path); if (compilerFailure) throw new Error('Synthetic compile failure'); return run('nyinterpreter'); },
    cancel: async () => { calls.cancel++; resolveBuild?.({ success: false, output: 'Cancelled', artifact: null, diagnostics: [] }); resolveBuild = null; },
    completion: async () => [], hover: async () => null, definition: async () => [],
    symbols: async () => [],
    inspectNil: async (path: string) => {
      calls.inspect.push(path);
      return { path, modified: serial, format: 'binary', version: 5, flags: 0, byteLength: 200, moduleName: 'demo', library: false, debugInfo: true,
        functions: [{ name: 'main', parameters: [], generics: [], returnType: 'i32', inline: false, test: false, declarationLine: 2, annotations: [],
          instructions: [{ offset: 0, opcode: 'RET', operands: ['0'], debugLine: 3, source: { path: '/synthetic/generated/ny-demo/src/main.ny', workspacePath: 'src/main.ny', line: 3 } }] }],
        constants: [], types: [], tests: [], embeddedSources: [], dependencies: [], warnings: [] };
    },
  },
  onEnvironmentExit: () => () => {}, onEnvironmentOutput: () => () => {}, onDebugState: () => () => {},
} as unknown as typeof window.electronAPI;

function Fixture() {
  state = useEnvironment();
  return <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}><EnvironmentPage onLeave={() => {}} /></div>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
const view = () => { const editor = document.querySelector('.cm-editor'); return editor ? EditorView.findFromDOM(editor as HTMLElement) : null; };
Object.assign(window, { nyWorkflowSmoke: {
  click: (label: string) => {
    const button = [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === label);
    if (!button || button.disabled) throw new Error(`Button unavailable: ${label}`);
    button.click();
  },
  name: (text: string) => {
    const input = document.querySelector('[aria-label="Ny project name"]') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  },
  compilerFailure: (value: boolean) => { compilerFailure = value; },
  saveFailure: (value: boolean) => { saveFailure = value; },
  hold: (value: boolean) => { held = value; },
  release: () => { resolveBuild?.(result()); resolveBuild = null; },
  edit: (path: string) => { actions.edit(path, (state.files.find((file) => file.path === path)?.text ?? '') + '\n// unsaved'); },
  openFile: actions.openFile, open: actions.open, setCommand: actions.setCommand,
  snapshot: () => ({ state, calls, diagnostics: view() ? diagnosticCount(view()!.state) : 0,
    text: document.body.textContent, commandInput: (document.querySelector('input[placeholder="command to run"]') as HTMLInputElement | null)?.value,
    buttons: [...document.querySelectorAll('button')].map((button) => ({ text: button.textContent?.trim(), disabled: button.disabled })) }),
} });

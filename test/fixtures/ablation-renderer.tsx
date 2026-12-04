import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { UniversePage } from '../../renderer/src/components/universes/UniversePage';
import { initializeAppearance } from '../../renderer/src/appearance';
import { DEFAULT_APPEARANCE } from '../../src/api/appearance';
import { BUILT_IN_UNIVERSES } from '../../src/api/universeCatalog';
import { emptyLayout, type UniverseLayoutPatch } from '../../src/api/universes';
import {
  EXAMPLE_ABLATION_PAIR,
  type AblationLoadedReport,
  type AblationReport,
} from '../../src/api/ablationStudio';
import type { ProviderConfig } from '../../renderer/src/types';

initializeAppearance({ initial: DEFAULT_APPEARANCE, get: async () => DEFAULT_APPEARANCE,
  update: async (patch) => ({ ...DEFAULT_APPEARANCE, ...patch }), onChanged: () => () => {} });
const clone = <T,>(value: T): T => structuredClone(value);
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const layouts = Object.fromEntries(BUILT_IN_UNIVERSES.map((entry) => [entry.id, emptyLayout(entry.id)]));
const entitlement = (id: string) => ({ universeId: id, state: 'granted' as const, reason: 'Included', grant: null, daysRemaining: null });

/** A candidate report whose temperature differs from the example baseline: four of six metrics stay comparable. */
const incompatibleLoaded = (): AblationLoadedReport => {
  const report = clone(EXAMPLE_ABLATION_PAIR.candidate.report);
  report.settings.extra['generation.temperature'] = '0.2';
  return {
    report,
    provenance: {
      fileName: 'candidate-terse.json',
      byteSize: JSON.stringify(report).length,
      sha256: 'f'.repeat(64),
      importedAt: '2026-01-16T09:00:00.000Z',
      origin: 'file',
    },
  };
};

type ChooseStep = () => Promise<AblationLoadedReport | null>;
const chooseQueue: ChooseStep[] = [];
const pushChoose = (step: ChooseStep) => chooseQueue.push(step);

const api = {
  providers: { list: async (): Promise<ProviderConfig[]> => [] },
  onProvidersChanged: () => () => undefined,
  universes: {
    list: async () => BUILT_IN_UNIVERSES.map((manifest) =>
      clone({ manifest, layout: layouts[manifest.id], entitlement: entitlement(manifest.id), root: '/fixture/universes' })),
    layout: async (id: string, patch: UniverseLayoutPatch) => {
      const current = layouts[id];
      layouts[id] = { ...current, ...clone(patch),
        open: { ...current.open, ...patch.open }, regions: { ...current.regions, ...patch.regions }, sizes: { ...current.sizes, ...patch.sizes } };
      return clone(layouts[id]);
    },
    entitlements: async () => BUILT_IN_UNIVERSES.map((entry) => entitlement(entry.id)),
    installLicence: async (text: string) => entitlement(text.includes('heretic') ? 'heretic-ablation' : 'movie'),
    removeLicence: async (id: string) => ({ ...entitlement(id), state: 'expired' as const }),
    generators: async () => [],
    jobs: async () => ({ revision: 0, jobs: [], oneOffs: [] }),
    onQueueChanged: () => () => undefined,
  },
  movie: {
    list: async () => [],
    onChanged: () => () => undefined,
  },
  ablationStudio: {
    choose: async (): Promise<AblationLoadedReport | null> => {
      const step = chooseQueue.shift();
      if (!step) throw new Error('No fixture import was queued for this click.');
      return step();
    },
  },
};
window.electronAPI = api as unknown as typeof window.electronAPI;

let navigated = '';

function Fixture() {
  return (
    <div className="flex h-screen min-h-0 flex-col bg-surface text-ink">
      <UniversePage onLeave={() => {}} onOpenPage={(page) => { navigated = page; }} />
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);

Object.assign(window, { ablationSmoke: {
  /** Queue the next import dialog: a file, a cancellation, or a sentence from main. */
  chooseFile: (loaded: AblationLoadedReport) => pushChoose(async () => { await delay(180); return clone(loaded); }),
  chooseCancel: () => pushChoose(async () => { await delay(180); return null; }),
  chooseFail: (message: string) => pushChoose(async () => { await delay(180); throw new Error(message); }),
  chooseIncompatible: () => pushChoose(async () => { await delay(180); return incompatibleLoaded(); }),
  queuedImports: () => chooseQueue.length,
  click: (label: string) => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('button,summary')];
    const button = buttons.find((entry) => entry.getAttribute('aria-label') === label || entry.title === label || entry.textContent?.trim() === label);
    if (!button || button.disabled) throw new Error(`Button unavailable: ${label}`);
    button.click();
  },
  openSwitcher: () => {
    const button = document.querySelector<HTMLButtonElement>('button[aria-expanded]');
    if (!button) throw new Error('Universe switcher unavailable');
    button.click();
  },
  chooseUniverse: (name: string) => {
    const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find((entry) => entry.textContent?.trim().startsWith(name) && entry.querySelector('span span'));
    if (!button) throw new Error(`Universe unavailable: ${name}`); button.click();
  },
  switcherEntries: () => [...document.querySelectorAll('button')].filter((entry) => entry.querySelector('span span'))
    .map((entry) => ({ name: entry.textContent?.trim() ?? '', icons: [...entry.querySelectorAll('svg')].map((svg) => svg.getAttribute('class') ?? '') })),
  reachable: (label: string) => {
    const element = [...document.querySelectorAll<HTMLElement>('button, a, input, textarea, select')].find((entry) =>
      entry.getAttribute('aria-label') === label || entry.title === label || entry.id === label ||
      entry.textContent?.trim() === label || entry.getAttribute('href') === label);
    if (!element) throw new Error(`Control unavailable: ${label}`);
    element.scrollIntoView({ block: 'center', inline: 'nearest' });
    const rect = element.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { label, visible: rect.width > 0 && rect.height > 0 && x >= 0 && x < innerWidth && y >= 0 && y < innerHeight && !!hit && element.contains(hit) };
  },
  snapshot: () => ({
    text: document.body.innerText,
    navigated,
    statuses: [...document.querySelectorAll('[role="status"]')].map((entry) => entry.textContent?.trim() ?? ''),
    alerts: [...document.querySelectorAll('[role="alert"]')].map((entry) => entry.textContent?.trim() ?? ''),
    links: [...document.querySelectorAll('a')].map((entry) => ({ text: entry.textContent?.trim() ?? '', href: entry.getAttribute('href') })),
    flaskIcons: [...document.querySelectorAll('svg')].filter((svg) => (svg.getAttribute('class') ?? '').includes('lucide-flask-conical')).length,
    aside: !!document.querySelector('aside[aria-label="Licences"]'),
    metricRows: [...document.querySelectorAll('tbody tr')].map((row) => row.textContent?.trim() ?? ''),
    viewport: { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth },
  }),
} });

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { libraryOf } from '../../lambda/core/library';
import type { Lattice } from '../../lambda/core/lattice';
import { CellView, SelectionProvider } from '../../lambda/ui/Cells';
import { LatticeProvider, useLatticeStore } from '../../lambda/ui/lattice-state';

const mode = new URLSearchParams(location.search).get('mode');
const layout: Lattice = {
  version: 1, id: 'fixture', name: 'Fixture', revision: 0,
  root: mode === 'split' ? {
    kind: 'split', id: 'root', direction: 'row',
    children: [0.3, 0.3, 0.4].map((fraction, index) => ({
      fraction, cell: { kind: 'field', id: `pane-${index}`, placements: [] },
    })),
  } : {
    kind: 'field', id: 'root', placements: [
      {
        x: 0.30, y: 0.15, width: 0.45, height: 0.55, z: 1,
        molecule: { id: 'moving', title: 'Moving', atoms: [{ id: 'moving-atom', atom: 'fixture', props: {} }] },
      },
      {
        x: 0.05, y: 0.25, width: 0.10, height: 0.20, z: 2,
        molecule: { id: 'target', title: 'Target', atoms: [{ id: 'target-atom', atom: 'fixture', props: {} }] },
      },
    ],
  },
};

localStorage.setItem('antimatter.lambda.views', JSON.stringify(libraryOf(layout)));

function Fixture() {
  const store = useLatticeStore();
  Object.assign(window, { pointerStore: store });
  return (
    <SelectionProvider value={{ selected: null, onSelect: () => {}, card: null, onCard: () => {}, snapMode: mode === 'snap' }}>
      <CellView cell={store.lattice.root} />
    </SelectionProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><LatticeProvider><Fixture /></LatticeProvider></StrictMode>,
);

/**
 * The stage: what is full screen.
 *
 * Full screen here is not the exclusive thing a window manager gives an application. The staged
 * card fills the surface and loses its border, but it does not own the display: a card marked
 * `above` still draws over it, the way you can raise a window over a full-screen one rather than
 * being locked out until you quit. That is deliberate, and it is the whole reason this is a layer
 * and not a mode -- on Anomalous an application that goes full screen must not be able to hide the
 * system from you, or to hide an alert from you.
 *
 * More than one card can be here at once. `split` gives each an equal column; `pip` gives the
 * first the surface and insets the rest. Both are arrangements of the same layer rather than
 * separate features, which is why adding a second card to a `single` stage simply splits it.
 */
import type { Lattice, Molecule } from '../core/lattice';
import { findMolecule } from '../core/lattice';
import { stageRects } from '../core/stage';
import { useLatticeStore } from './lattice-state';
import { MoleculeView } from './Cells';

/** The ids currently on the stage, which the page must not draw a second time. */
export function stagedIds(lattice: Lattice): ReadonlySet<string> {
  return new Set(lattice.stage?.molecules ?? []);
}

function Staged({ molecule, rect, onLeave }: {
  molecule: Molecule;
  rect: { x: number; y: number; width: number; height: number };
  onLeave(): void;
}) {
  return (
    <div
      className="group absolute overflow-hidden"
      style={{
        left: `${rect.x * 100}%`, top: `${rect.y * 100}%`,
        width: `${rect.width * 100}%`, height: `${rect.height * 100}%`,
        background: 'rgb(var(--lam-field))',
        // An inset card needs an edge to read against the one behind it. A full one does not.
        border: rect.width < 1 ? '1px solid rgb(var(--lam-line) / 0.4)' : 'none',
      }}
    >
      <MoleculeView molecule={molecule} />
      <button
        type="button"
        onClick={onLeave}
        title="Leave full screen (esc)"
        className="absolute right-2 top-2 z-10 px-2 py-1 text-[10px] opacity-0 transition-opacity group-hover:opacity-100 lam-dim hover:text-[rgb(var(--lam-accent))]"
        style={{ background: 'rgb(var(--lam-field))', border: '1px solid rgb(var(--lam-line) / 0.4)' }}
      >
        leave full screen &middot; esc
      </button>
    </div>
  );
}

/**
 * Sits at a z of its own, between the page's cards and any card raised above it. The page keeps
 * rendering underneath: leaving the stage is a change of layer, not a rebuild of the surface.
 */
export function Stage() {
  const { lattice, dispatch } = useLatticeStore();
  const stage = lattice.stage;
  if (!stage?.molecules.length) return null;

  const found = stage.molecules
    .map((id) => findMolecule(lattice, id)?.molecule)
    .filter((molecule): molecule is Molecule => !!molecule);
  if (!found.length) return null;

  const rects = stageRects(found.length, stage.mode);
  return (
    <div
      className="absolute inset-0"
      style={{ zIndex: 50, background: 'rgb(var(--lam-field))' }}
      data-lam-stage={stage.mode}
      data-preview-occluder="stacked"
    >
      {found.map((molecule, index) => (
        <Staged
          key={molecule.id}
          molecule={molecule}
          rect={rects[index] ?? rects[0]}
          onLeave={() => dispatch({ kind: 'unstage-molecule', molecule: molecule.id })}
        />
      ))}
    </div>
  );
}

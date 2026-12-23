/**
 * Adopting the application's own screens.
 *
 * A registration module, not a components module: see LAM-0006, and `registry.tsx`, which does
 * the same job for plugin tool windows.
 *
 * The host declares its pages on the surface contract and this turns each one into an atom, so
 * a screen the application grew yesterday is in the launcher today without Lambda being told
 * about it. Nothing here names a page: a list of expected screens would be wrong the first time
 * the application added one, and wrong in the direction that is hardest to notice -- silently
 * missing rather than visibly broken.
 */
import type { HostPage } from '../../renderer/src/chatSurface';
import { packages, install, uninstall, type Package } from '../core/packages';
import { HostPageCard } from './atoms/pages';
import { registerAtom } from './registry';

/** One id scheme, in one place, because the card and the registration must agree. */
export const atomIdForPage = (page: string): string => `antimatter.page.${page}`;

const PACKAGE_ID = 'antimatter.screens';

/**
 * How big a screen wants to be.
 *
 * Generous, and deliberately not per page: these were written to own a window, so anything small
 * enough to be tidy would open them cramped and the first thing a person did would be to resize.
 * A page that genuinely wants less can say so when pages learn to.
 */
const SIZE = { width: 0.56, height: 0.68, minPixels: { width: 320, height: 240 } };

export function adoptHostPages(pages: readonly HostPage[]): void {
  for (const page of pages) {
    registerAtom(
      {
        id: atomIdForPage(page.id),
        title: page.title,
        description: page.says,
        keywords: ['page', 'screen', 'antimatter', page.id],
        category: 'Antimatter',
        origin: 'adapted',
        accepts: {},
        size: SIZE,
        // A screen holds the application's own state, so two of them would be two views
        // competing over one thing. Same rule as an adapted panel.
        repeatable: false,
      },
      ({ instance }) => <HostPageCard page={page.id} instance={instance} />,
    );
  }
  installScreenPackage(pages);
}

/**
 * The screens, as a package.
 *
 * Derived rather than written down, for the reason the plugin packages are (`plugin-packages.ts`):
 * the host already declares what each screen is called and what it is for, which is most of a
 * package, and a hand-written copy would be a second description free to disagree with the first.
 *
 * Its own package rather than blocks added to Antimatter's, because Antimatter's package is the
 * chat taken apart -- pieces you wire together -- and these are whole screens you place. Filing
 * them together would make one list that answers two questions.
 */
function installScreenPackage(pages: readonly HostPage[]): void {
  if (pages.length === 0) {
    if (packages().some((entry) => entry.id === PACKAGE_ID)) uninstall(PACKAGE_ID);
    return;
  }
  const pack: Package = {
    id: PACKAGE_ID,
    title: 'Antimatter screens',
    by: 'Antimatter',
    says: "The application's own screens, each one placeable as a card.",
    version: '1.0.0',
    blocks: pages.map((page) => ({
      id: `screen.${page.id}`,
      atom: atomIdForPage(page.id),
      title: page.title,
      does: page.says,
    })),
    views: [],
  };
  install(pack);
}

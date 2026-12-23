/**
 * The application's own screens, as cards.
 *
 * Components only -- registration is in `../host-pages.tsx`. See LAM-0006.
 *
 * Scope: application. Antimatter is more than its chat: Settings, the model library, the
 * whiteboard, the security review, the workspace. In the legacy shell each of those is a route
 * -- the main area stops being the conversation and becomes that screen instead. Lambda has no
 * routes and no main area, so until there was an adapter every one of those screens was simply
 * unreachable from the new interface. That is not a missing feature, it is the application
 * missing.
 *
 * The host declares them (`renderer/src/chatSurface.tsx`) and renders them; this places them.
 * Same argument as the transcript and the composer, and the same consequence: a fix to Settings
 * lands in both interfaces at once, because there is one Settings.
 *
 * ## What a page gets that a route gave it
 *
 * `leave` and `open`. A page closes itself by calling `leave`, which in a shell with routes
 * means going back to the chat and here means closing the card it is in -- the page does not
 * need to know which. `open` is how a page reaches another page: Security opening the workspace
 * at a file, Settings opening the bot channels. In the legacy shell that changes the route; here
 * it puts a second card on the desktop, beside the first, where both are visible at once. That
 * is the whole argument of this interface arriving for free on a screen written years before it.
 */
import { useChatSurface } from '../../../renderer/src/chatSurface';
import { findAtom, firstFieldOf } from '../../core/lattice';
import { useLatticeStore } from '../lattice-state';
import { atomIdForPage } from '../host-pages';

/** Shown when Lambda is mounted without a host: a fixture, a detached window, a standalone run. */
function Unhosted({ what }: { what: string }) {
  return (
    <div className="flex h-full items-center justify-center p-3 text-center text-[11px] lam-dim">
      {what} needs the application around it, and this surface is running on its own.
    </div>
  );
}

export function HostPageCard({ page, instance }: { page: string; instance: { id: string } }) {
  const chat = useChatSurface();
  const { lattice, dispatch } = useLatticeStore();
  const found = chat?.pages?.find((entry) => entry.id === page);

  if (!chat) return <Unhosted what="This screen" />;
  if (!found) {
    // The host no longer offers it: a saved arrangement outliving a screen that was removed.
    return (
      <div className="flex h-full items-center justify-center p-3 text-center text-[11px] lam-dim">
        This install has no {page} screen any more.
      </div>
    );
  }

  return (
    /*
      `lam-hosted` because the page is the application's own markup in the application's own
      language, and the surface does not restyle it -- see the chat atoms, which made the same
      call for the same reason. What Lambda owns is the frame around it.
    */
    <div className="lam-hosted flex h-full min-h-0 w-full min-w-0 flex-col overflow-auto">
      {found.render({
        leave: () => {
          const here = findAtom(lattice, instance.id);
          if (here) dispatch({ kind: 'remove-molecule', molecule: here.molecule.id });
        },
        open: (id) => {
          // Beside this card rather than over it: two screens at once is the thing the old shell
          // could not do, and a page that opens another should get the benefit of it.
          const here = findAtom(lattice, instance.id);
          const cell = (here && here.cell.kind === 'field' ? here.cell.id : null) ?? firstFieldOf(lattice);
          if (!cell) return;
          const stamp = Math.random().toString(36).slice(2, 7);
          dispatch({
            kind: 'place-molecule',
            cell,
            molecule: {
              id: `m-page-${id}-${stamp}`,
              title: chat.pages?.find((entry) => entry.id === id)?.title ?? id,
              atoms: [{ id: `a-page-${id}-${stamp}`, atom: atomIdForPage(id), props: {} }],
            },
            at: { x: 0.25, y: 0.18, width: 0.5, height: 0.6 },
          });
        },
      })}
    </div>
  );
}

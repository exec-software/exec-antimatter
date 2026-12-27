/**
 * What is behind the page.
 *
 * Scope: universal. Here it is the backdrop of the main content frame; on Anomalous the same
 * choice is the desktop image, because there the page is the desktop. Either way it is a
 * *living* thing rather than a picture: a video, a running page, a treated display. The reason is
 * not decoration -- a surface that is one flat colour forever is a surface nobody believes is on,
 * and an operating system whose desktop cannot be made yours is an operating system you are
 * borrowing.
 *
 * Two rules keep it a background rather than a second thing to deal with:
 *
 * It never takes the pointer. Not the video, and especially not the live page -- an interactive
 * background under a page of cards would eat clicks meant for the cards, and the only way to tell
 * which was which would be to look at what is underneath, which is the opposite of a background.
 * It moves, and that is all it does.
 *
 * It is held back. A photograph at full strength is a photograph you are looking at, and then the
 * page is the thing in the way.
 *
 * Scope: desktop, and the reason this is built as a source rather than a setting -- on Anomalous
 * a module can have this surface when it is not showing the idle display: live reports, real-time
 * agent output, anything that wants to be ambient rather than attended to. No space is wasted.
 * The largest continuously visible region of a screen has been decorative for forty years and
 * there is no reason for it to also be the least informative. A live page is the first source
 * here that is a running program rather than a file, which is the case that generalises.
 */
import { useEffect, useState } from 'react';
import type { BackgroundChoice, LambdaBackgroundAPI } from '../../src/api/lambdaBackground';
import { NO_BACKGROUND } from '../../src/api/lambdaBackground';

export const backgroundApi = () =>
  (window.electronAPI as { lambdaBackground?: LambdaBackgroundAPI } | undefined)?.lambdaBackground;

/** Changed in Settings, read here. One event rather than polling, because it changes rarely. */
const CHANGED = 'lambda:background-changed';
export const announceBackground = (choice: BackgroundChoice) =>
  window.dispatchEvent(new CustomEvent<BackgroundChoice>(CHANGED, { detail: choice }));

export function useBackground(): BackgroundChoice {
  const [choice, setChoice] = useState<BackgroundChoice>(NO_BACKGROUND);

  useEffect(() => {
    let alive = true;
    let changed = false;
    // No API at all is the Anomalous case and every test fixture: no background, no error.
    const onChanged = (event: Event) => {
      changed = true;
      setChoice((event as CustomEvent<BackgroundChoice>).detail);
    };
    window.addEventListener(CHANGED, onChanged);
    void backgroundApi()?.get().then((next) => { if (alive && !changed) setChoice(next); }).catch(() => {});
    return () => { alive = false; window.removeEventListener(CHANGED, onChanged); };
  }, []);

  return choice;
}

/**
 * The CRT treatment.
 *
 * A property of the imagined display rather than of what is being displayed, so it goes over
 * everything -- the background, the page, the cards -- and applies just as well to no background
 * at all. Scan lines, the slight bloom of a phosphor that is never quite off, a vignette from a
 * tube that was curved, and a flicker slow enough to be felt rather than watched. No curvature
 * distortion: bending the actual text is where this stops being a treatment and starts being a
 * costume.
 */
function CRT() {
  return (
    <div className="pointer-events-none absolute inset-0 z-[70] lam-crt" aria-hidden="true">
      <div className="absolute inset-0 lam-crt-lines" />
      <div className="absolute inset-0 lam-crt-glow" />
    </div>
  );
}

export function Background() {
  const choice = useBackground();
  const hidden = { pointerEvents: 'none' as const, userSelect: 'none' as const };

  return (
    <>
      {choice.source !== 'none' && (
        <div
          className="absolute inset-0 overflow-hidden"
          // Behind everything in the frame, including static cell contents, which a zero would
          // paint over. The frame isolates, so this cannot slip behind the window itself.
          style={{ ...hidden, zIndex: -1 }}
          aria-hidden="true"
        >
          {choice.source === 'image' && (
            <div
              className="h-full w-full"
              style={{
                backgroundImage: `url("${choice.url}")`,
                backgroundSize: choice.fit,
                backgroundPosition: 'center',
                backgroundRepeat: 'no-repeat',
              }}
            />
          )}
          {choice.source === 'video' && (
            <video
              className="h-full w-full"
              style={{ objectFit: choice.fit }}
              src={choice.url}
              autoPlay
              loop
              muted
              playsInline
            />
          )}
          {choice.source === 'web' && (
            /*
             * A live page, sandboxed without same-origin, so it has an opaque origin: it cannot
             * reach this document, cannot read cookies or storage for its own site, and cannot
             * be navigated into by anything here. It runs scripts, because a splash that does not
             * run is a screenshot.
             */
            <iframe
              title="Background"
              src={choice.url}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              className="h-full w-full border-0"
              style={{ colorScheme: 'normal' }}
            />
          )}
          {/* The hold-back, over the source and under everything else. */}
          <div
            className="absolute inset-0"
            style={{ background: 'rgb(var(--lam-field))', opacity: choice.dim }}
          />
        </div>
      )}
      {choice.treatment === 'crt' && <CRT />}
    </>
  );
}

import type { WebContents } from 'electron';

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/** Only ordinary web and email links may cross from untrusted transcript content to the OS. */
export function isAllowedExternalUrl(value: string): boolean {
  try {
    return ALLOWED_EXTERNAL_PROTOCOLS.has(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** Keep pages loaded with the application preload on the reviewed renderer entry points. */
export function protectAppNavigation(
  contents: Pick<WebContents, 'on' | 'setWindowOpenHandler'>,
  isAppPage: (url: string) => boolean,
  openExternal: (url: string) => Promise<void>,
): void {
  contents.on('will-navigate', (event) => {
    if (!isAppPage(event.url)) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame && !isAppPage(event.url)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void openExternal(url).catch(() => console.warn('[window] could not open the external link.'));
    }
    return { action: 'deny' };
  });
}

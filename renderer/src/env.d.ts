/**
 * Vite import forms that have no ambient types in this tree. Declared once here so any
 * renderer entry can use them without pulling the whole vite/client package into scope.
 */
declare module '*?raw' {
  const content: string;
  export default content;
}

/**
 * The development server's hot-update handle.
 *
 * Declared here rather than by referencing `vite/client`, for the reason above and one more: this
 * is the only part of the bundler's surface that Lambda touches, deliberately. Hot swapping is a
 * system feature here (LAM-0006) and the transport is meant to be replaceable, so the narrower
 * the window onto Vite, the less there is to unpick when the transport is Anomalous's own.
 *
 * Undefined in a production build, which is why every caller treats it as optional.
 */
interface ImportMeta {
  /**
   * Vite's build-time flag. Declared narrowly rather than by pulling in `vite/client`, which
   * this tree deliberately avoids -- see the note on `hot` below.
   */
  readonly env?: { readonly DEV?: boolean };
  readonly hot?: {
    accept(callback: (module: unknown) => void): void;
    accept(): void;
    dispose(callback: () => void): void;
    /** Transport events -- vite:error above all, which is what the person sees as an overlay. */
    on(event: string, callback: (payload: unknown) => void): void;
    data: Record<string, unknown>;
  };
}

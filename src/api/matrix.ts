/**
 * Running Matrix from the surface.
 *
 * Antimatter is the proof of concept for Anomalous, where everything past the kernel is Matrix
 * and Ny. This is the first place the two meet: a program written in their language, compiled and
 * run while the application is up, with its result shown in a card.
 *
 * It exists because of the gap LAM-0006 names. Hot swapping works here for code the bundler
 * already knew about, which is the easy half; the half that matters on Anomalous is code that
 * arrives at runtime, because an agent wrote it a moment ago. A Matrix program is exactly that
 * case, in the language it will actually be written in, and it arrives through a toolchain that
 * already exists rather than a loader invented for the demonstration.
 *
 * The two failure modes are kept apart deliberately, because `lambda/sdk/reload.ts` says they
 * must be: a program that does not compile is `invalid` -- write it again -- and one that compiles
 * and then fails is `threw` -- the code was plausible and the fault is in what it did. An agent
 * cannot choose a remedy without being told which happened, and the compiler's diagnostics are
 * good enough to act on directly.
 */

/** Where the toolchain is. Absent means the SDK could not be found, and nothing can run. */
export interface MatrixToolchain {
  available: boolean;
  /** The SDK directory in use, when there is one. Shown so a person can see which build ran. */
  root?: string;
  version?: string;
  /** Why it is unavailable, in a sentence. */
  because?: string;
}

/** One diagnostic from the compiler, already parsed out of its output. */
export interface MatrixDiagnostic {
  /** The compiler's own code, such as MX0104. */
  code: string;
  severity: 'error' | 'warning';
  message: string;
  line?: number;
  column?: number;
  /** The compiler's `help:` line, which is usually the whole answer. */
  help?: string;
}

export type MatrixRun =
  /**
   * It compiled and ran. `status` is the process's exit code, which in Matrix is the program's
   * own `give` from main -- so it is a result rather than only a verdict, and worth showing.
   */
  | { outcome: 'ran'; output: string; errors: string; status: number; milliseconds: number }
  /** It did not compile. Nothing ran, and the diagnostics say why. */
  | { outcome: 'invalid'; diagnostics: MatrixDiagnostic[]; raw: string }
  /** It compiled, started, and did not finish well -- a fault, or a timeout. */
  | { outcome: 'threw'; because: string; output: string; errors: string }
  /** The toolchain is not there. Distinct from a failure of the program. */
  | { outcome: 'unavailable'; because: string };

export interface MatrixAPI {
  toolchain(): Promise<MatrixToolchain>;
  run(source: string): Promise<MatrixRun>;
}

/**
 * How long a program gets, and how much it may say.
 *
 * Modest on purpose. This runs a compiler and then an executable, both from source that may have
 * been written by a model seconds earlier, and a program that loops forever must not take the
 * surface with it. These are a stopgap for a real sandbox, not a substitute for one: see the
 * honest note in `lambda/docs/LAM-0006-hot-swap.md` about where permission has to live.
 */
export const MATRIX_TIMEOUT_MS = 10_000;
export const MATRIX_MAX_OUTPUT = 256 * 1024;
export const MATRIX_MAX_SOURCE = 512 * 1024;

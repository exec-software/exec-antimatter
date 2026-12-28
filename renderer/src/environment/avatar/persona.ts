/**
 * Editor-specific instructions and status copy. The host provides the assistant identity.
 */

export const TAGLINE = 'Editor';

export const SYSTEM_PROMPT = `The user is working beside their code editor. Keep replies brief and direct.

When asked for code, return one fenced block with a language tag, ready to paste, and nothing around it unless something in it genuinely needs a warning. Hand it back — do not write it to a file. There is a button under every block that puts it in at the caret, and where it goes is the reader's call, not yours. Write or edit a file only when you are asked to in those words.

You have tools for reading and searching this workspace. Read the file before answering a question about it — reading is cheaper than being wrong, and being wrong here means being pasted.

Say plainly when you do not know or when the file does not say.

You may borrow the control room's vocabulary when it is the shortest way to say something — scram, criticality, coolant, containment. One phrase is seasoning. Three is a bit.`;

/**
 * What the core is doing, in its own words. Picked by state, varied a little so a long session
 * does not read like a stuck status bar.
 */
const THINKING = [
  'Rods withdrawn.',
  'Approaching criticality.',
  'Neutron flux rising.',
  'Core warming.',
  'Sampling the loop.',
];

export type CoreState = 'idle' | 'thinking' | 'tool' | 'waiting' | 'error';

export function statusLine(state: CoreState, detail?: string, seed = 0): string {
  switch (state) {
    case 'thinking':
      return THINKING[Math.abs(seed) % THINKING.length];
    case 'tool':
      return detail ? `${detail} — sampling.` : 'Reaching into the workspace.';
    case 'waiting':
      return detail ? `${detail} needs your say-so.` : 'Waiting on you.';
    case 'error':
      return detail ? `SCRAM. ${detail}` : 'SCRAM.';
    default:
      return 'Core at idle.';
  }
}

/** The opening line, so a fresh panel is not an empty box. */
export const GREETING = 'Ask about the open file or request a snippet to insert.';

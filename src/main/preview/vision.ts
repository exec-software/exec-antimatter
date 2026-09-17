/**
 * Giving the model eyes.
 *
 * Qwen3-Coder-Next reads and writes code better than anything else we run, and cannot see. Asked
 * for a GIMP clone it will write the whole tkinter application, launch it, and then debug the
 * layout by reading its own source again — because that is the only sense it has. It reaches for
 * screenshots on its own; what it lacked was somewhere to send them.
 *
 * So the picture never enters the conversation. A tool takes it to a model that can see, asks the
 * question the coder wrote, and brings back a paragraph of text — which is a tool result like any
 * other. That keeps `Message.content` a string, keeps carbons and transcripts as they are, and
 * means the coder needs no vision of its own: it gets a colleague who has some.
 *
 * The request is built here and nowhere else, because two servers disagree about it. beholdd v1
 * proxies the body straight through to llama-server, so a content array survives; beholdd v2
 * deserializes strictly and rejects one. The model that can see is on mimic, reached directly.
 */

/** What a look costs at most. Long enough for a real description, short enough to stay a step. */
const DEFAULT_MAX_TOKENS = 800;

/** A look that has not answered by now is not going to; the turn should not hang on it. */
const DEFAULT_TIMEOUT_MS = 180_000;

/**
 * What the seeing model is told it is for.
 *
 * Written for the coder on the other end rather than for a person: it is about to act on this,
 * so a missed detail is a wrong edit. Verbatim text matters most — a traceback in a terminal or a
 * label on a button is the answer, and a paraphrase of it is not.
 */
export const VISION_BRIEF = [
  'You are the eyes of a programmer who cannot see the screen and is about to change code based',
  'on what you say. Describe what is actually in the image, not what it ought to be.',
  '',
  'Read every piece of text you can make out, exactly as written — error messages, labels,',
  'menu items, paths, numbers. Say where things are in relation to each other, and give sizes',
  'and positions when they matter. Call out anything broken or wrong: overlapping widgets, a',
  'control off the edge, an empty area that should hold something, clipped text, a stack trace.',
  '',
  'If the image does not show what the question assumes, say so plainly rather than inventing it.',
  'If some text is too small or blurred to read, say that instead of guessing at it.',
].join('\n');

export interface VisionSource {
  /** The OpenAI-compatible base, up to and including /v1. */
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface LookRequest extends VisionSource {
  image: Buffer;
  /** `image/png`, `image/jpeg`, `image/webp` — whatever the file actually is. */
  mediaType: string;
  /** What the caller wants to know. Empty asks for a plain description. */
  question: string;
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * The chat body for one look.
 *
 * Exported for its own sake: this shape is the whole integration, and it is worth being able to
 * assert on it without a server.
 */
export function lookBody(request: Omit<LookRequest, 'signal' | 'timeoutMs'>): Record<string, unknown> {
  const asked = request.question.trim() || 'Describe this image.';
  return {
    model: request.model,
    messages: [
      { role: 'system', content: VISION_BRIEF },
      {
        role: 'user',
        content: [
          { type: 'text', text: asked },
          {
            type: 'image_url',
            image_url: { url: `data:${request.mediaType};base64,${request.image.toString('base64')}` },
          },
        ],
      },
    ],
    max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
    temperature: 0,
    stream: false,
  };
}

/** The answer out of an OpenAI-shaped reply, whichever of the two places it is in. */
export function answerOf(payload: unknown): string {
  const choice = (payload as { choices?: { message?: { content?: unknown }; text?: unknown }[] })?.choices?.[0];
  if (!choice) return '';
  const content = choice.message?.content;
  if (typeof content === 'string') return content.trim();
  // Some servers answer a content-array request with a content array.
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : ((part as { text?: unknown })?.text ?? '')))
      .filter((part): part is string => typeof part === 'string')
      .join('')
      .trim();
  }
  return typeof choice.text === 'string' ? choice.text.trim() : '';
}

/** The useful half of an OpenAI error envelope, for a message someone can act on. */
function failureText(status: number, body: string): string {
  try {
    const error = (JSON.parse(body) as { error?: { message?: string } | string })?.error;
    const message = typeof error === 'string' ? error : error?.message;
    if (message) return message;
  } catch {
    // Not JSON; the body itself is the best we have.
  }
  const trimmed = body.trim();
  return trimmed ? trimmed.slice(0, 400) : `HTTP ${status}`;
}

/**
 * Ask the seeing model about one image.
 *
 * A server without a projector loaded answers this with an error rather than a description, and
 * that error is worth passing through verbatim: "this model does not support images" is the one
 * sentence that explains the whole failure, and summarising it would lose it.
 */
export async function look(request: LookRequest): Promise<string> {
  const url = `${request.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const stopWithCaller = () => timeout.abort();
  request.signal?.addEventListener('abort', stopWithCaller, { once: true });

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(request.apiKey ? { authorization: `Bearer ${request.apiKey}` } : {}),
      },
      body: JSON.stringify(lookBody(request)),
      signal: timeout.signal,
    });

    if (!response.ok) {
      throw new Error(`${request.model} could not look at it: ${failureText(response.status, await response.text())}`);
    }

    const answer = answerOf(await response.json());
    if (!answer) throw new Error(`${request.model} returned an empty answer.`);
    return answer;
  } catch (error) {
    if (timeout.signal.aborted && !request.signal?.aborted) {
      throw new Error(
        `${request.model} did not answer within ${Math.round((request.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000)}s. ` +
          'A large image on a cold model can take a while; try again, or ask about a smaller crop.'
      );
    }
    if (error instanceof Error && /fetch failed|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/.test(error.message)) {
      throw new Error(`Could not reach the seeing model at ${request.baseUrl}: ${error.message}`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    request.signal?.removeEventListener('abort', stopWithCaller);
  }
}

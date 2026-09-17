import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { insideWorkspace } from '../../../mcp/workspace';
import type { McpTool, ToolCallResult } from '../mcp';
import type { ToolRuntime } from '../toolLoop';
import * as capture from './capture';
import { previewableUrl, READABLE_IMAGES } from './targets';
import { look, type VisionSource } from './vision';

/**
 * Preview: the model's hands for showing things, and its eyes for seeing them.
 *
 * Everything the conversation could show until now was text. A model that had just written an
 * HTML page could describe it; a model that had just launched a GUI could only re-read its own
 * source. These four tools close both halves of that: `preview_image` and `preview_url` put
 * something in front of the person, `screenshot` takes a picture of what is actually on screen,
 * and `look_at_image` sends a picture to a model that can see and brings back words.
 *
 * They are served by the app rather than by an MCP server for the same reason the agent tools
 * are: they need the window, the desktop capturer and the configured sources, none of which
 * exist in a stdio child. A picture also never enters the transcript — the tools deal in paths
 * and the renderer fetches pixels when it draws them — so carbons stay readable text.
 */

export const SERVER_ID = 'antimatter.preview';
export const SERVER_NAME = 'Preview';
export const PREVIEW_IMAGE = 'preview_image';
export const PREVIEW_URL = 'preview_url';
export const SCREENSHOT = 'screenshot';
export const LOOK_AT_IMAGE = 'look_at_image';

export const PREVIEW_TOOLS = [PREVIEW_IMAGE, PREVIEW_URL, SCREENSHOT, LOOK_AT_IMAGE];

/** Where a screenshot lands when the model does not say. Overwritten, so a loop leaves one file. */
const DEFAULT_SHOT = 'screenshot.png';

/** What the person is looking at in the Preview section. */
export interface PreviewItem {
  id: string;
  kind: 'image' | 'page';
  /** Workspace-relative path for an image; an absolute http(s) URL for a page. */
  target: string;
  title: string;
  at: number;
}

export interface PreviewContext {
  workspace: string;
  /** Whether a person nominated this directory; a screenshot writes a file into it. */
  workspaceConfirmed: boolean;
  /** Puts it in front of the person, live. The list itself is rebuilt from the transcript. */
  show(item: PreviewItem): void;
  /**
   * The source and model that can see, or null when none is configured.
   *
   * Resolved per call rather than held: a source can be added, and a projector loaded, while a
   * conversation is open, and a model told once that nothing can see would go on believing it.
   */
  eyes(): Promise<VisionSource | null>;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** The part of a preview the transcript keeps, so the section can be rebuilt from the calls. */
const ref = (item: PreviewItem) => ({ kind: item.kind, target: item.target, title: item.title });

/** How the path reads back to a model that gave it relative to the workspace. */
const shown = (workspace: string, target: string): string => relative(workspace, target) || target;

export function definitions(): McpTool[] {
  return [
    {
      name: PREVIEW_IMAGE,
      description:
        'Show an image from the workspace to the user. It appears in the conversation where you call this, ' +
        'and in the Preview section beside it. Use it whenever you have made or found a picture worth ' +
        'seeing — a chart, a screenshot, a rendered design — instead of only saying that the file exists. ' +
        'This shows it to the user; it does not let you see it. Use look_at_image for that.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: `Path to a ${READABLE_IMAGES} file, relative to the workspace root.` },
          caption: { type: 'string', description: 'One line saying what it is, shown under the image.' },
        },
        required: ['path'],
      },
      enabled: true,
    },
    {
      name: PREVIEW_URL,
      description:
        'Open a web page in the Preview section beside the conversation. Use it to show the user something ' +
        'running — a dev server you have just started, a page you have just written, documentation you are ' +
        'working from. Give the whole URL including the scheme. The page is live and the user can click ' +
        'around in it; you cannot see it, so take a screenshot of it if you need to look.',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'An http or https URL, for example http://localhost:5173.' },
          title: { type: 'string', description: 'A short label for the tab, six words or fewer.' },
        },
        required: ['url'],
      },
      enabled: true,
    },
    {
      name: SCREENSHOT,
      description:
        'Take a picture of a window that is open on the screen, and save it in the workspace. Name the ' +
        'window and only that window is photographed; leave it out and the whole screen is, which is put ' +
        'to the user whatever the permissions because it catches everything else that is on it. Use this ' +
        'after launch_program to see what a program you started actually drew. The picture is shown to the ' +
        'user, and the call returns its path — pass that to look_at_image to be told what is in it.',
      inputSchema: {
        type: 'object',
        properties: {
          window: {
            type: 'string',
            description:
              "Part of the window's title, for example \"GIMP Clone\". Matched loosely and case-insensitively.",
          },
          path: { type: 'string', description: `Where to save it, relative to the workspace. Default ${DEFAULT_SHOT}.` },
        },
        required: [],
      },
      enabled: true,
    },
    {
      name: LOOK_AT_IMAGE,
      description:
        'Ask a model that can see about an image in the workspace, and get its answer as text. This is how ' +
        'you look at a screenshot of a program you have written, a chart you have plotted, or a design you ' +
        'have been given. Ask something specific — "is the toolbar overlapping the canvas?", "what does the ' +
        'error dialog say?" — and you get a specific answer; ask nothing and you get a description. The ' +
        'answer is another model\'s reading of the picture, so treat it as a careful report rather than as ' +
        'something you saw yourself.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path to the image, relative to the workspace root.' },
          question: {
            type: 'string',
            description: 'What you want to know about it. Leave out for a plain description.',
          },
        },
        required: ['path'],
      },
      enabled: true,
    },
  ];
}

export function withPreview(runtime: ToolRuntime, context: PreviewContext): ToolRuntime {
  const announce = (kind: PreviewItem['kind'], target: string, title: string): PreviewItem => {
    const item: PreviewItem = { id: randomUUID(), kind, target, title, at: Date.now() };
    context.show(item);
    return item;
  };

  const previewImage = (args: Record<string, unknown>): ToolCallResult => {
    const path = text(args.path);
    if (!path) return { ok: false, text: 'preview_image needs the path of an image in the workspace.', attempted: false };

    const target = insideWorkspace(context.workspace, path);
    const image = capture.loadImage(target);
    const where = shown(context.workspace, target);
    const item = announce('image', where, text(args.caption) || where);
    return {
      ok: true,
      text: `Showing ${where} (${image.width}×${image.height}) to the user.`,
      attempted: true,
      preview: ref(item),
    };
  };

  const previewUrl = (args: Record<string, unknown>): ToolCallResult => {
    const url = previewableUrl(text(args.url));
    const item = announce('page', url, text(args.title) || new URL(url).host);
    return {
      ok: true,
      text:
        `Opened ${url} in Preview. The user can see it and click around in it. You cannot: ` +
        'take a screenshot of the Antimatter window and use look_at_image if you need to see how it came out.',
      attempted: true,
      preview: ref(item),
    };
  };

  const screenshot = async (args: Record<string, unknown>): Promise<ToolCallResult> => {
    const window = text(args.window);
    const shot = await capture.capture(window ? { window } : {});
    const target = insideWorkspace(context.workspace, text(args.path) || DEFAULT_SHOT);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, shot.bytes);

    const where = shown(context.workspace, target);
    const item = announce('image', where, `${shot.name} · ${where}`);
    return {
      ok: true,
      text:
        `Photographed "${shot.name}" (${shot.width}×${shot.height}) and saved it to ${where}. ` +
        `It is shown to the user. Call look_at_image with path "${where}" to be told what is in it.`,
      attempted: true,
      preview: ref(item),
    };
  };

  const lookAtImage = async (args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolCallResult> => {
    const path = text(args.path);
    if (!path) return { ok: false, text: 'look_at_image needs the path of an image in the workspace.', attempted: false };

    const source = await context.eyes();
    if (!source) {
      return {
        ok: false,
        attempted: false,
        text:
          'No model that can see is configured, so there is nothing to look at this with. The user needs to ' +
          'add a source serving a vision model — one whose server reports it can take images — in Settings › ' +
          'Sources. Tell them that, and carry on without the picture.',
      };
    }

    const target = insideWorkspace(context.workspace, path);
    const image = capture.loadImage(target);
    // Downscaled for the look only: the file on disk keeps every pixel it had.
    const sent = capture.fit(image.bytes, capture.LOOK_LONG_EDGE);
    const answer = await look({
      ...source,
      image: sent.bytes,
      mediaType: sent.mediaType,
      question: text(args.question),
      signal,
    });

    const where = shown(context.workspace, target);
    const scaled = sent.width === image.width ? '' : `, shown to it at ${sent.width}×${sent.height}`;
    return {
      ok: true,
      text: `${source.model} on ${where} (${image.width}×${image.height}${scaled}):\n\n${answer}`,
      attempted: true,
    };
  };

  return {
    enabledTools: () => [
      ...runtime.enabledTools(),
      ...definitions().map((tool) => ({ serverId: SERVER_ID, serverName: SERVER_NAME, tool })),
    ],
    callTool: async (serverId, toolName, args, options) => {
      if (serverId !== SERVER_ID) return runtime.callTool(serverId, toolName, args, options);
      try {
        if (toolName === PREVIEW_IMAGE) return previewImage(args);
        if (toolName === PREVIEW_URL) return previewUrl(args);
        if (toolName === SCREENSHOT) return await screenshot(args);
        if (toolName === LOOK_AT_IMAGE) return await lookAtImage(args, options?.signal);
        return { ok: false, text: `Antimatter has no preview tool named ${toolName}.`, attempted: false };
      } catch (error) {
        // A refused path, an undecodable file, a server that would not answer: all of these are
        // things the model can act on, and none of them should end the turn.
        return { ok: false, text: (error as Error).message, attempted: true };
      }
    },
    connectionErrors: () => runtime.connectionErrors?.() ?? [],
  };
}

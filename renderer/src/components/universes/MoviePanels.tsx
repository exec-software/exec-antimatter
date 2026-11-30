import { useEffect, useMemo, useRef, useState } from 'react';
import { flushMovieFields, useBufferedMovieField } from './movieDrafts';
import { readFormDraft, writeFormDraft } from '../../lib/formDrafts';
import {
  Clapperboard,
  Film,
  GripVertical,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  SHOT_SIZES,
  cutSeconds,
  entrySeconds,
  shotPrompt,
  timecode,
  type MovieBoard,
  type MovieShot,
  type Production,
  type ProductionEdit,
  type ShotSize,
} from '../../../../src/api/movie';
import type { UniverseGeneratorView, UniversePanelKind } from '../../../../src/api/universes';
import {
  isActiveJob,
  type GeneratorCapabilities,
  type GeneratorJob,
  type GeneratorOrder,
  type GeneratorQueueState,
  type GeneratorResolution,
} from '../../../../src/api/generators';

/**
 * The Movie universe's panels.
 *
 * All of them in one file because they are one surface: every panel is a view of the same
 * production document and they share the selection, the edit function and the vocabulary.
 * Splitting them into eight files would mean eight copies of the same five props and a shared
 * types module nobody reads.
 *
 * The thing worth knowing while reading these: a shot with no takes is not an empty slot. It has
 * a length, it sits in the cut, it plays as a slug, and the timeline is meaningful before
 * anything has been rendered. Every panel here is written so that state looks deliberate rather
 * than broken — because for most of the work, it is. The reasoning is in src/api/movie.ts.
 */

/**
 * Everything the Movie panels share.
 *
 * `production` is nullable here, and that is the interesting part: Quick generate and the render
 * queue work with no production open at all. Most of what anyone does with a video model is ask
 * for one clip, and a workbench that demanded a film first would send those people to a
 * different tool and lose them there.
 */
export interface MovieSurface {
  production: Production | null;
  /** The production id for media URLs, or `one-offs` for renders that belong to no film. */
  productionId: string | null;
  edit: (edits: ProductionEdit[]) => Promise<Production | null>;
  selectedShotId: string | null;
  onSelectShot: (id: string | null) => void;
  generators: UniverseGeneratorView[];
  /** Opens this universe's settings, where a generator is configured. */
  onConfigureGenerators: () => void;
  queue: GeneratorQueueState;
  onQueue: (order: GeneratorOrder) => Promise<boolean>;
  onAdoptOneOff: (takeId: string, productionId: string) => Promise<Production | null>;
  onCancelJob: (jobId: string) => void;
  onClearFinished: () => void;
  onRemoveOneOff: (takeId: string) => void;
}

export interface MoviePanelProps extends MovieSurface {
  kind: UniversePanelKind;
}

/** A panel that only means anything with a production open. The guard is in `MoviePanel`. */
type DocumentPanelProps = MovieSurface & { production: Production };

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** The URL a take or still is drawn from. See the media scheme in src/main/index.ts. */
export const mediaUrl = (productionId: string, path: string): string =>
  `antimatter-media://movie/${encodeURIComponent(productionId)}/${path.split('/').map(encodeURIComponent).join('/')}`;

/** Binds a buffered field to an input or textarea. */
const bind = (field: ReturnType<typeof useBufferedMovieField>) => ({
  value: field.value,
  onChange: (event: { target: { value: string } }) => field.onChange(event.target.value),
  onBlur: field.onBlur,
  'aria-invalid': !!field.error,
  title: field.error || undefined,
});

const fieldClass =
  'w-full rounded-md border border-line bg-surface-3 px-2.5 py-2 text-xs text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none';
const labelClass = 'mb-1 block text-[10px] font-medium uppercase tracking-wide text-ink-3';

const resolutionKey = (size: GeneratorResolution): string => `${size.width}x${size.height}`;
const resolutionSummary = (capabilities: GeneratorCapabilities): string => capabilities.resolutions?.length
  ? capabilities.resolutions.map((size) => `${size.width}×${size.height}`).join(' or ')
  : `Up to ${capabilities.maxWidth}×${capabilities.maxHeight}`;

function ResolutionPicker({ label, options, value, onChange }: {
  label: string;
  options: readonly GeneratorResolution[];
  value: string;
  onChange(value: string): void;
}) {
  return <label className="block">
    <span className={labelClass}>Resolution</span>
    <select aria-label={label} className={fieldClass} value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map((size) => <option key={resolutionKey(size)} value={resolutionKey(size)}>
        {size.width > size.height ? 'Landscape' : size.height > size.width ? 'Portrait' : 'Square'} · {size.width}×{size.height}
      </option>)}
    </select>
  </label>;
}

/** A panel's own frame, so every region looks like the same workbench. */
export function Pane({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center justify-between border-b border-line bg-surface-2 px-3 py-1.5">
        <h2 className="text-[11px] font-medium uppercase tracking-wide text-ink-3">{title}</h2>
        {action}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </section>
  );
}

/** The brief: the thing everything else in the production is an attempt at. */
function BriefPanel({ production, edit }: DocumentPanelProps) {
  const title = useBufferedMovieField(production.id, 'title', production.title, (next) => edit([{ op: 'set', patch: { title: next } }]));
  const brief = useBufferedMovieField(production.id, 'brief', production.brief, (next) => edit([{ op: 'set', patch: { brief: next } }]));
  const look = useBufferedMovieField(production.id, 'lookbook', production.lookbook, (next) => edit([{ op: 'set', patch: { lookbook: next } }]));
  const aspect = useBufferedMovieField(production.id, 'aspect', production.aspect, (next) => edit([{ op: 'set', patch: { aspect: next } }]));
  return (
    <Pane title="Brief">
      <div className="space-y-3 p-3">
        <div>
          <label className={labelClass} htmlFor="movie-title">Title</label>
          <input id="movie-title" className={fieldClass} {...bind(title)} />
        </div>
        <div>
          <label className={labelClass} htmlFor="movie-brief">What this film is</label>
          <textarea
            id="movie-brief"
            rows={6}
            className={`${fieldClass} resize-y`}
            placeholder="A sentence or a page. Written for a person, not for a model."
            {...bind(brief)}
          />
        </div>
        <div>
          {/* Prepended to every generated shot. Kept apart from the brief because one is for
              people and one is sent to a model; conflating them is how house style ends up
              half-applied, present in the shots written after someone edited the brief. */}
          <label className={labelClass} htmlFor="movie-look">Look — sent with every shot</label>
          <textarea
            id="movie-look"
            rows={4}
            className={`${fieldClass} resize-y`}
            placeholder="35mm, handheld, overcast, muted palette…"
            {...bind(look)}
          />
        </div>
        <div className="flex gap-3">
          <div className="flex-1">
            <label className={labelClass} htmlFor="movie-aspect">Aspect</label>
            <input id="movie-aspect" className={fieldClass} {...bind(aspect)} />
          </div>
          <div className="w-24">
            <label className={labelClass} htmlFor="movie-fps">fps</label>
            <input
              id="movie-fps"
              type="number"
              min={1}
              max={120}
              className={fieldClass}
              value={production.fps}
              onChange={(event) => edit([{ op: 'set', patch: { fps: Number(event.target.value) || 24 } }])}
            />
          </div>
        </div>
      </div>
    </Pane>
  );
}

/** Beats, before they are shots. One beat commonly becomes three. */
function BoardsPanel({ production, edit }: DocumentPanelProps) {
  const addBoard = () =>
    edit([
      {
        op: 'add-board',
        board: { id: newId('beat'), title: 'New beat', summary: '', author: { kind: 'person' }, at: new Date().toISOString() },
      },
    ]);

  /**
   * A beat becomes a shot, carrying its words across.
   *
   * The link is kept so the shot knows where it came from, which is what lets the storyboard
   * still mean something after the shot list has been rewritten around it.
   */
  const toShot = (boardId: string, title: string, summary: string) =>
    edit([
      {
        op: 'add-shot',
        shot: {
          id: newId('shot'),
          slug: title,
          intent: summary,
          prompt: '',
          seconds: 4,
          boardId,
          takes: [],
          author: { kind: 'person' },
          at: new Date().toISOString(),
        },
      },
    ]);

  return (
    <Pane
      title="Storyboard"
      action={
        <button type="button" onClick={addBoard} className="rounded p-1 text-ink-3 hover:bg-surface-3 hover:text-ink" title="Add a beat">
          <Plus size={13} />
        </button>
      }
    >
      {!production.boards.length ? (
        <p className="p-3 text-xs text-ink-3">
          Beats are the story before it is shots. Add a few, shuffle them until the shape is right, then turn each one
          into the shots it needs.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {production.boards.map((board) => {
            const shots = production.shots.filter((shot) => shot.boardId === board.id).length;
            return (
              <li key={board.id} className="group p-3">
                <BeatFields productionId={production.id} board={board} edit={edit} />
                <div className="mt-1 flex items-center gap-2 text-[10px] text-ink-3">
                  <span>{shots ? `${shots} shot${shots === 1 ? '' : 's'}` : 'no shots yet'}</span>
                  <button
                    type="button"
                    onClick={() => toShot(board.id, board.title, board.summary)}
                    className="ml-auto rounded px-1.5 py-0.5 text-primary opacity-0 transition group-hover:opacity-100 hover:bg-primary/10"
                  >
                    Make a shot
                  </button>
                  <button
                    type="button"
                    onClick={() => edit([{ op: 'remove-board', id: board.id }])}
                    className="rounded p-0.5 text-ink-3 opacity-0 transition group-hover:opacity-100 hover:text-danger"
                    title="Remove this beat"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Pane>
  );
}

/** A beat's own text, buffered, so typing into one is not a round trip per keystroke. */
function BeatFields({ board, edit, productionId }: { productionId: string; board: MovieBoard; edit: MovieSurface['edit'] }) {
  const title = useBufferedMovieField(productionId, `board:${board.id}:title`, board.title, (next) => edit([{ op: 'update-board', id: board.id, patch: { title: next } }]));
  const summary = useBufferedMovieField(productionId, `board:${board.id}:summary`, board.summary, (next) => edit([{ op: 'update-board', id: board.id, patch: { summary: next } }]));
  return (
    <>
      <input className="w-full bg-transparent text-xs font-medium text-ink focus:outline-none" {...bind(title)} />
      <textarea
        rows={2}
        placeholder="What happens here."
        className="mt-1 w-full resize-y bg-transparent text-[11px] text-ink-2 placeholder:text-ink-3 focus:outline-none"
        {...bind(summary)}
      />
    </>
  );
}

/** Every shot, whether or not it has footage. */
function ShotsPanel({ production, edit, selectedShotId, onSelectShot }: DocumentPanelProps) {
  const inCut = useMemo(() => new Set(production.cut.map((entry) => entry.shotId)), [production.cut]);

  const addShot = () => {
    const id = newId('shot');
    edit([
      {
        op: 'add-shot',
        shot: {
          id,
          slug: 'New shot',
          intent: '',
          prompt: '',
          seconds: 4,
          takes: [],
          author: { kind: 'person' },
          at: new Date().toISOString(),
        },
      },
      // Straight into the cut: a shot nobody put anywhere is a shot you have to remember to
      // place, and the whole point of slugs is that the cut exists from the first one.
      { op: 'cut-insert', shotId: id, before: null },
    ]);
    onSelectShot(id);
  };

  return (
    <Pane
      title="Shots"
      action={
        <button type="button" onClick={addShot} className="rounded p-1 text-ink-3 hover:bg-surface-3 hover:text-ink" title="Add a shot">
          <Plus size={13} />
        </button>
      }
    >
      {!production.shots.length ? (
        <p className="p-3 text-xs text-ink-3">
          No shots yet. A shot does not need footage to be real — give it a slug and a length and it will hold its place
          in the cut until you have something to put in it.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {production.shots.map((shot, index) => (
            <li key={shot.id}>
              <button
                type="button"
                onClick={() => onSelectShot(shot.id)}
                className={`flex w-full items-start gap-2 px-3 py-2 text-left transition ${
                  selectedShotId === shot.id ? 'bg-surface-3' : 'hover:bg-surface-3/60'
                }`}
              >
                <span className="mt-0.5 w-6 shrink-0 font-mono text-[10px] text-ink-3">{index + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-ink">{shot.slug}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-ink-3">
                    <span>{shot.seconds}s</span>
                    {shot.size && <span>· {shot.size}</span>}
                    <span>
                      ·{' '}
                      {shot.takes.length
                        ? `${shot.takes.length} take${shot.takes.length === 1 ? '' : 's'}`
                        : 'slug'}
                    </span>
                    {!inCut.has(shot.id) && <span className="text-warning">· not in the cut</span>}
                  </span>
                </span>
                {/* The one piece of state worth a colour: whether this shot has footage chosen. */}
                <span
                  aria-hidden
                  className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${shot.selectedTakeId ? 'bg-primary' : 'bg-ink-3/40'}`}
                />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Pane>
  );
}

/** The selected shot, at size: its footage if it has any, its intent if it does not. */
function ViewerPanel({ production, selectedShotId }: DocumentPanelProps) {
  const shot = production.shots.find((entry) => entry.id === selectedShotId) ?? null;
  const take = shot?.takes.find((entry) => entry.id === shot.selectedTakeId) ?? null;

  return (
    <Pane title={shot ? shot.slug : 'Viewer'}>
      <div className="flex h-full min-h-0 items-center justify-center bg-surface p-4">
        {!shot ? (
          <p className="max-w-sm text-center text-xs text-ink-3">
            Pick a shot to see it here.
          </p>
        ) : take ? (
          <video
            key={take.id}
            src={mediaUrl(production.id, take.path)}
            controls
            className="max-h-full max-w-full rounded border border-line bg-black"
          />
        ) : (
          /* The slug. Shown as a frame rather than an error, because for most of the work this
             is what a shot correctly looks like. */
          <div className="flex aspect-video w-full max-w-2xl flex-col items-center justify-center gap-2 rounded border border-dashed border-line bg-surface-2 p-6 text-center">
            <Film size={22} className="text-ink-3" />
            <p className="text-sm text-ink">{shot.slug}</p>
            {shot.intent && <p className="max-w-md text-xs text-ink-2">{shot.intent}</p>}
            <p className="text-[10px] uppercase tracking-wide text-ink-3">
              {shot.seconds}s slug · no footage yet
            </p>
          </div>
        )}
      </div>
    </Pane>
  );
}

/** Everything about the selected shot, including what it would be rendered from. */
function InspectorPanel(props: DocumentPanelProps) {
  const { production, selectedShotId } = props;
  const shot = production.shots.find((entry) => entry.id === selectedShotId) ?? null;
  if (!shot) {
    return (
      <Pane title="Shot">
        <p className="p-3 text-xs text-ink-3">Pick a shot to work on it.</p>
      </Pane>
    );
  }
  // Keyed on the shot so its buffered fields are rebuilt when the selection moves, rather than
  // carrying one shot's half-typed slug onto the next.
  return (
    <ShotInspector
      key={shot.id}
      shot={shot}
      production={production}
      edit={props.edit}
      generators={props.generators}
      onConfigureGenerators={props.onConfigureGenerators}
      queue={props.queue}
      onQueue={props.onQueue}
    />
  );
}

function ShotInspector({
  shot,
  production,
  edit,
  generators,
  onConfigureGenerators,
  queue,
  onQueue,
}: {
  shot: MovieShot;
  production: Production;
  edit: MovieSurface['edit'];
  generators: MovieSurface['generators'];
  onConfigureGenerators: () => void;
  queue: GeneratorQueueState;
  onQueue: MovieSurface['onQueue'];
}) {
  const video = generators.filter((entry) => entry.spec.kind === 'video');
  const usable = video.filter((entry) => !entry.problem);
  const [generatorId, setGeneratorId] = useState('');
  const [resolution, setResolution] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const mounted = useRef(true);
  const [renderError, setRenderError] = useState('');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const chosenGenerator = usable.find((entry) => entry.spec.id === generatorId) ?? usable[0];
  const resolutions = chosenGenerator?.spec.capabilities.resolutions ?? [];
  const chosenResolution = resolutions.find((size) => resolutionKey(size) === resolution) ?? resolutions[0];
  /** A render already asked for on this shot, so the button does not invite a second by mistake. */
  const pending = queue.jobs.find((job) => job.productionId === production.id && job.shotId === shot.id && isActiveJob(job)) ?? null;
  /** The most recent failure for this shot, which is the only one worth repeating on screen. */
  const lastFailure = queue.jobs.find((job) => job.productionId === production.id && job.shotId === shot.id && job.state === 'failed') ?? null;

  const patch = (value: Partial<Omit<MovieShot, 'id' | 'takes' | 'author' | 'at'>>) =>
    edit([{ op: 'update-shot', id: shot.id, patch: value }]);

  const slug = useBufferedMovieField(production.id, `shot:${shot.id}:slug`, shot.slug, (next) => patch({ slug: next }));
  const intent = useBufferedMovieField(production.id, `shot:${shot.id}:intent`, shot.intent, (next) => patch({ intent: next }));
  const prompt = useBufferedMovieField(production.id, `shot:${shot.id}:prompt`, shot.prompt, (next) => patch({ prompt: next }));

  const render = async () => {
    if (!chosenGenerator || pending || submittingRef.current) return;
    submittingRef.current = true; setSubmitting(true); setRenderError('');
    try {
      if (!await flushMovieFields(production.id)) throw new Error('Save the production fields before rendering. Your drafts are preserved.');
      const current = await window.electronAPI.movie.read(production.id);
      const currentShot = current.shots.find((entry) => entry.id === shot.id);
      if (!currentShot) throw new Error('This shot was removed. Select another shot to render.');
      if (!mounted.current) return;
      await onQueue({ generatorId: chosenGenerator.spec.id, productionId: current.id, shotId: currentShot.id,
        prompt: shotPrompt(current, currentShot), negative: currentShot.negative ?? '',
        seconds: currentShot.seconds, label: currentShot.slug, ...chosenResolution });
    } catch (cause) {
      if (mounted.current) setRenderError(cause instanceof Error ? cause.message : 'This shot could not be rendered.');
    } finally {
      submittingRef.current = false;
      if (mounted.current) setSubmitting(false);
    }
  };

  return (
    <Pane title="Shot">
      <div className="space-y-3 p-3">
        <div>
          <label className={labelClass} htmlFor="shot-slug">Slug</label>
          <input id="shot-slug" className={fieldClass} {...bind(slug)} />
        </div>
        <div>
          <label className={labelClass} htmlFor="shot-intent">What it is for</label>
          <textarea
            id="shot-intent"
            rows={3}
            className={`${fieldClass} resize-y`}
            placeholder="Why this shot exists in the film."
            {...bind(intent)}
          />
        </div>
        <div className="flex gap-3">
          <div className="flex-1">
            <label className={labelClass} htmlFor="shot-size">Size</label>
            <select
              id="shot-size"
              className={fieldClass}
              value={shot.size ?? ''}
              onChange={(event) => patch({ size: (event.target.value || undefined) as ShotSize | undefined })}
            >
              <option value="">unspecified</option>
              {SHOT_SIZES.map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
          </div>
          <div className="w-24">
            <label className={labelClass} htmlFor="shot-seconds">Seconds</label>
            <input
              id="shot-seconds"
              type="number"
              min={0.5}
              step={0.5}
              className={fieldClass}
              value={shot.seconds}
              onChange={(event) => patch({ seconds: Number(event.target.value) || 1 })}
            />
          </div>
        </div>
        <div>
          <label className={labelClass} htmlFor="shot-prompt">Prompt — what a generator is sent</label>
          <textarea
            id="shot-prompt"
            rows={4}
            className={`${fieldClass} resize-y`}
            placeholder="Left empty, the shot's intent is sent instead."
            {...bind(prompt)}
          />
          {/* Shown in full because the look is prepended invisibly, and a prompt you cannot see
              is a prompt you cannot debug when the render comes back wrong. */}
          {production.lookbook && (
            <p className="mt-1 rounded bg-surface-3/60 p-2 font-mono text-[10px] leading-relaxed text-ink-3">
              {shotPrompt(production, shot)}
            </p>
          )}
        </div>

        <div className="border-t border-line pt-3">
          <h3 className={labelClass}>Takes</h3>
          {!shot.takes.length ? (
            <p className="text-[11px] text-ink-3">Nothing rendered or imported yet.</p>
          ) : (
            <ul className="space-y-1">
              {shot.takes.map((take, index) => (
                <li key={take.id} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => edit([{ op: 'select-take', shotId: shot.id, takeId: take.id }])}
                    className={`flex-1 rounded px-2 py-1 text-left text-[11px] transition ${
                      shot.selectedTakeId === take.id ? 'bg-primary/10 text-primary' : 'text-ink-2 hover:bg-surface-3'
                    }`}
                  >
                    Take {index + 1}
                    <span className="ml-1.5 text-ink-3">
                      {take.width}×{take.height} · {take.seconds}s{take.seed !== undefined ? ` · seed ${take.seed}` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => edit([{ op: 'remove-take', shotId: shot.id, takeId: take.id }])}
                    className="rounded p-1 text-ink-3 hover:text-danger"
                    title="Delete this take"
                  >
                    <Trash2 size={12} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/*
          Generating. The control reports the real state rather than offering an action that
          cannot happen: with nothing configured it says so and points at where to fix it, which
          is more useful than a button that fails on press.
        */}
        <div className="border-t border-line pt-3">
          <h3 className={labelClass}>Render</h3>
          {!usable.length ? (
            <div className="space-y-2">
              <p className="text-[11px] text-ink-3">
                {video.length
                  ? video[0].problem
                  : 'No video generator is available in this release.'}
              </p>
              <button
                type="button"
                onClick={onConfigureGenerators}
                className="rounded-md border border-line px-2.5 py-1.5 text-[11px] text-ink-2 transition hover:border-primary/60 hover:text-ink"
              >
                Set up a generator
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {usable.length > 1 && (
                <select
                  aria-label="Which generator to render with"
                  className={fieldClass}
                  value={chosenGenerator?.spec.id ?? ''}
                  onChange={(event) => setGeneratorId(event.target.value)}
                >
                  {usable.map((entry) => (
                    <option key={entry.spec.id} value={entry.spec.id}>{entry.spec.name}</option>
                  ))}
                </select>
              )}
              {chosenResolution && <ResolutionPicker label="Shot render resolution" options={resolutions}
                value={resolutionKey(chosenResolution)} onChange={setResolution} />}
              <button
                type="button"
                disabled={!!pending || submitting}
                onClick={() => void render()}
                className="flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-[11px] text-on-primary transition disabled:opacity-40"
              >
                <Sparkles size={12} />
                {submitting ? 'Preparing render…' : shot.takes.length ? 'Render another take' : 'Render this shot'}
              </button>
              {/* The queue is one job at a time, so saying where this one is in line is the
                  difference between "nothing happened" and "it is third". */}
              {renderError && <p role="alert" className="text-[10px] text-danger">{renderError}</p>}
              {pending && (
                <p className="text-[10px] text-primary">
                  {pending.state === 'running'
                    ? `Rendering${pending.progress >= 0 ? ` — ${Math.round(pending.progress * 100)}%` : '…'}`
                    : 'Queued behind another render.'}
                </p>
              )}
              {lastFailure && !pending && (
                <p className="text-[10px] text-danger">{lastFailure.error}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </Pane>
  );
}

/** How a job reads at a glance: one line, one state, one thing you can do about it. */
function JobRow({ job, onCancel }: { job: GeneratorJob; onCancel: (id: string) => void }) {
  const tone =
    job.state === 'done'
      ? 'text-primary'
      : job.state === 'failed'
        ? 'text-danger'
        : job.state === 'cancelled'
          ? 'text-ink-3'
          : 'text-ink-2';
  return (
    <li className="rounded border border-line p-2">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1 truncate text-[11px] text-ink" title={job.request.prompt}>
          {job.label}
        </span>
        <span className={`shrink-0 text-[10px] ${tone}`}>{job.state}</span>
        {isActiveJob(job) && (
          <button
            type="button"
            onClick={() => onCancel(job.id)}
            title="Stop this render"
            className="shrink-0 rounded p-0.5 text-ink-3 hover:text-danger"
          >
            <X size={11} />
          </button>
        )}
      </div>
      {job.state === 'running' && (
        <div className="mt-1.5 h-1 overflow-hidden rounded bg-surface-3">
          {/* A backend that reports no progress gets a moving bar rather than a bar stuck at
              zero, which reads as broken. */}
          <div
            className={`h-full bg-primary ${job.progress < 0 ? 'w-1/3 animate-pulse' : ''}`}
            style={job.progress >= 0 ? { width: `${Math.round(job.progress * 100)}%` } : undefined}
          />
        </div>
      )}
      <p className="mt-1 text-[10px] text-ink-3">
        {job.outputInfo?.width ?? job.request.width}×{job.outputInfo?.height ?? job.request.height} · {job.outputInfo?.seconds ?? job.request.seconds}s
        {job.seed !== null ? ` · seed ${job.seed}` : ''}
        {job.productionId ? '' : ' · one-off'}
      </p>
      {job.state === 'running' && job.activity && <p className="mt-1 text-[10px] text-primary">{job.activity}</p>}
      {job.error && <p className="mt-1 text-[10px] text-danger">{job.error}</p>}
      {/* What the generator changed about the request, said where the result is, not where the
          request was: this is the moment someone finds out they did not get 2K. */}
      {job.state === 'done' && job.notes.map((note) => (
        <p key={note} className="mt-1 text-[10px] text-ink-3">{note}</p>
      ))}
    </li>
  );
}

/**
 * Quick generate: one thing, with no film behind it.
 *
 * Deliberately not a shrunken version of the shot inspector. There is no slug, no intent and no
 * place in a cut, because none of that exists yet — this is for the far commoner case of wanting
 * a clip. What it does keep is the route onward: a one-off can become a shot in the open
 * production without being re-rendered, so starting here does not mean starting over.
 */
function GeneratePanel({
  production,
  generators,
  queue,
  onQueue,
  onConfigureGenerators,
  onRemoveOneOff,
  onAdoptOneOff,
  onSelectShot,
}: MovieSurface) {
  const usable = generators.filter((entry) => entry.spec.kind === 'video' && !entry.problem);
  const [draft, setDraft] = useState(() => readFormDraft('movie-quick-generate', (value): value is {
    generatorId: string; prompt: string; seconds: number; resolution?: string;
  } => {
    const saved = value as { generatorId?: unknown; prompt?: unknown; seconds?: unknown; resolution?: unknown } | null;
    return !!saved && typeof saved.generatorId === 'string' && typeof saved.prompt === 'string'
      && typeof saved.seconds === 'number' && Number.isFinite(saved.seconds)
      && (saved.resolution === undefined || typeof saved.resolution === 'string');
  }) ?? { generatorId: '', prompt: '', seconds: 4 });
  const { generatorId, prompt, seconds } = draft;
  const changeDraft = (patch: Partial<typeof draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next); writeFormDraft('movie-quick-generate', next);
  };
  const spec = usable.find((entry) => entry.spec.id === generatorId)?.spec ?? usable[0]?.spec ?? null;
  const resolutions = spec?.capabilities.resolutions ?? [];
  const chosenResolution = resolutions.find((size) => resolutionKey(size) === draft.resolution) ?? resolutions[0];
  const active = queue.jobs.filter((job) => !job.productionId && isActiveJob(job));

  const [submitting, setSubmitting] = useState(false);
  const [visibleOneOffs, setVisibleOneOffs] = useState(12);
  const submittingRef = useRef(false);
  const [adopting, setAdopting] = useState<string | null>(null);
  const adoptingRef = useRef(false);
  const currentProduction = useRef(production?.id);
  currentProduction.current = production?.id;
  const intoProduction = async (takeId: string) => {
    if (!production || adoptingRef.current) return;
    adoptingRef.current = true; setAdopting(takeId);
    try {
      const next = await onAdoptOneOff(takeId, production.id);
      if (next && currentProduction.current === next.id) {
        const shot = next.shots[next.shots.length - 1];
        if (shot) onSelectShot(shot.id);
      }
    } finally { adoptingRef.current = false; setAdopting(null); }
  };

  return (
    <Pane title="Quick generate">
      <div className="space-y-3 p-3">
        {!usable.length ? (
          <div className="space-y-2">
            <p className="text-[11px] text-ink-3">
              {generators.find((entry) => entry.spec.kind === 'video')?.problem ??
                'No video generator is available in this release.'}
            </p>
            <button
              type="button"
              onClick={onConfigureGenerators}
              className="rounded-md border border-line px-2.5 py-1.5 text-[11px] text-ink-2 transition hover:border-primary/60 hover:text-ink"
            >
              Set up a generator
            </button>
          </div>
        ) : (
          <>
            <textarea
              rows={3}
              aria-label="Video prompt"
              value={prompt}
              onChange={(event) => changeDraft({ prompt: event.target.value })}
              placeholder="A lighthouse at dusk, slow push in."
              className={`${fieldClass} resize-y`}
            />
            <div className="flex gap-2">
              {usable.length > 1 && (
                <select
                  aria-label="Generator"
                  className={fieldClass}
                  value={spec?.id ?? ''}
                  onChange={(event) => changeDraft({ generatorId: event.target.value })}
                >
                  {usable.map((entry) => (
                    <option key={entry.spec.id} value={entry.spec.id}>{entry.spec.name}</option>
                  ))}
                </select>
              )}
              <div className="w-24 shrink-0">
                <input
                  type="number"
                  aria-label="Seconds"
                  min={1}
                  max={spec?.capabilities.maxSeconds ?? 5}
                  value={seconds}
                  onChange={(event) => changeDraft({ seconds: Number(event.target.value) || 1 })}
                  className={fieldClass}
                />
              </div>
            </div>
            {chosenResolution && <ResolutionPicker label="Video resolution" options={resolutions}
              value={resolutionKey(chosenResolution)} onChange={(resolution) => changeDraft({ resolution })} />}
            <button
              type="button"
              disabled={!prompt.trim() || !spec || submitting}
              onClick={async () => {
                if (!spec || submittingRef.current) return;
                submittingRef.current = true; setSubmitting(true);
                try { await onQueue({ generatorId: spec.id, prompt: prompt.trim(), seconds, ...chosenResolution }); }
                finally { submittingRef.current = false; setSubmitting(false); }
                // The prompt is kept, not cleared: the normal next move is to change two words
                // and ask again, and clearing it would make that retyping.
              }}
              className="flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-[11px] text-on-primary transition disabled:opacity-40"
            >
              <Sparkles size={12} />
              Generate
            </button>
            {spec && (
              <p className="text-[10px] text-ink-3">
                {spec.name} · {resolutionSummary(spec.capabilities)},{' '}
                {spec.capabilities.maxSeconds}s{spec.capabilities.audio ? ', with audio' : ', silent'}.
              </p>
            )}
          </>
        )}

        {active.length > 0 && (
          <ul className="space-y-1.5 border-t border-line pt-3">
            {active.map((job) => (
              <li key={job.id} className="text-[10px] text-primary">
                {job.state === 'running'
                  ? `${job.activity ?? 'Rendering'} "${job.label}"${job.progress >= 0 ? ` — ${Math.round(job.progress * 100)}%` : '…'}`
                  : `Queued: "${job.label}"`}
              </li>
            ))}
          </ul>
        )}

        {queue.oneOffs.length > 0 && (
          <div className="border-t border-line pt-3">
            <h3 className={labelClass}>Recent</h3>
            <ul className="space-y-2">
              {queue.oneOffs.slice(0, visibleOneOffs).map((take) => (
                <li key={take.id} data-one-off-id={take.id} className="group">
                  <video
                    aria-label={`Generated clip ${take.label}`}
                    src={mediaUrl('one-offs', take.path)}
                    controls
                    className="w-full rounded border border-line bg-black"
                  />
                  <div className="mt-1 flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[10px] text-ink-3" title={take.prompt}>
                      {take.label}
                    </span>
                    {production && (
                      <button
                        type="button"
                        disabled={adopting !== null}
                        onClick={() => void intoProduction(take.id)}
                        title="Add this to the open production as a shot"
                        className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-primary opacity-0 transition group-hover:opacity-100 hover:bg-primary/10"
                      >
                        Make a shot
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveOneOff(take.id)}
                      title="Delete this render"
                      className="shrink-0 rounded p-0.5 text-ink-3 opacity-0 transition group-hover:opacity-100 hover:text-danger"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {queue.oneOffs.length > visibleOneOffs && (
              <button
                type="button"
                onClick={() => setVisibleOneOffs((count) => count + 12)}
                className="mt-3 rounded-md border border-line px-2.5 py-1.5 text-[11px] text-ink-2 hover:border-primary/60 hover:text-ink"
              >
                Show more clips ({queue.oneOffs.length - visibleOneOffs} remaining)
              </button>
            )}
          </div>
        )}
      </div>
    </Pane>
  );
}

/** What has been asked of the generators, and how far along it is. */
function QueuePanel({ generators, onConfigureGenerators, queue, onCancelJob, onClearFinished }: MovieSurface) {
  const finished = queue.jobs.filter((job) => !isActiveJob(job)).length;
  return (
    <Pane
      title={`Renders${queue.jobs.filter(isActiveJob).length ? ` — ${queue.jobs.filter(isActiveJob).length} working` : ''}`}
      action={
        finished ? (
          <button type="button" onClick={onClearFinished} className="rounded px-1.5 py-0.5 text-[10px] text-ink-3 hover:text-ink">
            Clear {finished}
          </button>
        ) : undefined
      }
    >
      <div className="space-y-3 p-3">
        {queue.jobs.length > 0 && (
          <ul className="space-y-2">
            {queue.jobs.slice(0, 40).map((job) => (
              <JobRow key={job.id} job={job} onCancel={onCancelJob} />
            ))}
          </ul>
        )}

        <div className="border-t border-line pt-3">
          <h3 className={labelClass}>Generators</h3>
          <ul className="space-y-2">
            {generators.map((entry) => (
              <li key={entry.spec.id} className="rounded border border-line p-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-ink">{entry.spec.name}</span>
                  <span
                    className={`ml-auto rounded px-1.5 py-0.5 text-[10px] ${
                      entry.problem ? 'bg-surface-3 text-ink-3' : 'bg-primary/10 text-primary'
                    }`}
                  >
                    {entry.problem ? 'not set up' : 'configured'}
                  </span>
                </div>
                <p className="mt-1 text-[10px] leading-relaxed text-ink-3">{entry.spec.note}</p>
                <p className="mt-1 text-[10px] text-ink-3">
                  {resolutionSummary(entry.spec.capabilities)},{' '}
                  {entry.spec.capabilities.maxSeconds}s, {entry.spec.capabilities.fps}fps
                  {entry.spec.capabilities.audio ? ', with audio' : ', silent'}.
                </p>
                {entry.spec.weights && (
                  <p className="mt-1 text-[10px] text-ink-3">
                    {entry.spec.weights.repoId} — {entry.spec.weights.licence}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={onConfigureGenerators}
            className="mt-2 rounded-md border border-line px-2.5 py-1.5 text-[11px] text-ink-2 transition hover:border-primary/60 hover:text-ink"
          >
            Configure generators
          </button>
        </div>
      </div>
    </Pane>
  );
}

/** Notes that belong to the production rather than to any one conversation. */
function NotesPanel({ production, edit }: DocumentPanelProps) {
  const notes = useBufferedMovieField(production.id, 'notes', production.notes, (next) => edit([{ op: 'set', patch: { notes: next } }]));
  return (
    <Pane title="Notes">
      <textarea
        rows={14}
        className="h-full w-full resize-none bg-transparent p-3 text-xs text-ink placeholder:text-ink-3 focus:outline-none"
        placeholder="Anything that is about the film but not about one shot."
        {...bind(notes)}
      />
    </Pane>
  );
}

/**
 * The cut.
 *
 * Shots in order, each as wide as it is long, so the rhythm of the film is visible before any of
 * it has been rendered. Dragging reorders; a shot with no footage draws as a slug rather than a
 * gap, which is the whole point.
 */
function TimelinePanel({ production, edit, selectedShotId, onSelectShot }: DocumentPanelProps) {
  const [dragging, setDragging] = useState<string | null>(null);
  const total = cutSeconds(production);
  /** Pixels per second, picked so a short film is readable without scrolling forever. */
  const scale = 26;

  const loose = production.shots.filter((shot) => !production.cut.some((entry) => entry.shotId === shot.id));

  return (
    <Pane
      title={`Timeline — ${production.cut.length} shot${production.cut.length === 1 ? '' : 's'}, ${timecode(total)}`}
      action={
        loose.length ? (
          <button
            type="button"
            onClick={() => edit(loose.map((shot) => ({ op: 'cut-insert' as const, shotId: shot.id, before: null })))}
            className="rounded px-1.5 py-0.5 text-[10px] text-primary hover:bg-primary/10"
          >
            Add {loose.length} loose shot{loose.length === 1 ? '' : 's'}
          </button>
        ) : undefined
      }
    >
      {!production.cut.length ? (
        <p className="p-3 text-xs text-ink-3">
          Nothing in the cut yet. Add shots and they will line up here — slugs included, so you can feel the pacing
          before you spend a GPU-hour on it.
        </p>
      ) : (
        <div className="flex items-stretch gap-1 overflow-x-auto p-3">
          {production.cut.map((entry) => {
            const shot = production.shots.find((candidate) => candidate.id === entry.shotId);
            if (!shot) return null;
            const seconds = entrySeconds(production, entry);
            const take = shot.takes.find((candidate) => candidate.id === shot.selectedTakeId);
            return (
              <div
                key={entry.shotId}
                draggable
                onDragStart={() => setDragging(entry.shotId)}
                onDragEnd={() => setDragging(null)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (!dragging || dragging === entry.shotId) return;
                  // Remove then re-insert: the cut is an order, and moving within it is exactly
                  // those two operations. Doing it in one edit keeps it a single document write.
                  edit([
                    { op: 'cut-remove', shotId: dragging },
                    { op: 'cut-insert', shotId: dragging, before: entry.shotId },
                  ]);
                  setDragging(null);
                }}
                onClick={() => onSelectShot(shot.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelectShot(shot.id);
                  }
                }}
                style={{ width: Math.max(72, seconds * scale) }}
                className={`group relative flex shrink-0 cursor-grab flex-col justify-between rounded border p-1.5 text-left transition ${
                  selectedShotId === shot.id ? 'border-primary bg-primary/10' : 'border-line bg-surface-2 hover:border-primary/40'
                } ${dragging === entry.shotId ? 'opacity-40' : ''}`}
              >
                <span className="flex items-center gap-1">
                  <GripVertical size={10} className="shrink-0 text-ink-3" />
                  <span className="truncate text-[10px] text-ink">{shot.slug}</span>
                </span>
                <span className="flex items-center justify-between text-[9px] text-ink-3">
                  <span>{seconds.toFixed(1)}s</span>
                  {take ? <Film size={9} /> : <span className="italic">slug</span>}
                </span>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    edit([{ op: 'cut-remove', shotId: shot.id }]);
                  }}
                  title="Take out of the cut"
                  className="absolute right-0.5 top-0.5 rounded p-0.5 text-ink-3 opacity-0 transition group-hover:opacity-100 hover:text-danger"
                >
                  <X size={9} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </Pane>
  );
}

/** A library of what the production holds. Placed last because it is the least load-bearing. */
function LibraryPanel({ production }: DocumentPanelProps) {
  const takes = production.shots.flatMap((shot) => shot.takes.map((take) => ({ shot, take })));
  return (
    <Pane title={`Library — ${takes.length} take${takes.length === 1 ? '' : 's'}`}>
      {!takes.length ? (
        <p className="p-3 text-xs text-ink-3">Nothing rendered or imported yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {takes.map(({ shot, take }) => (
            <li key={take.id} className="flex items-center gap-2 px-3 py-2 text-[11px]">
              <Clapperboard size={12} className="shrink-0 text-ink-3" />
              <span className="min-w-0 flex-1 truncate text-ink-2">{shot.slug}</span>
              <span className="shrink-0 text-ink-3">{take.seconds}s</span>
            </li>
          ))}
        </ul>
      )}
    </Pane>
  );
}

/**
 * Panels that work with nothing open.
 *
 * Quick generate and the render queue are about the generators, not about a film, so they are
 * useful before a production exists — and someone who only ever wants single clips never has to
 * make one. The split is a type, not a convention: a panel in the other map cannot be rendered
 * without a production, because its props do not permit it.
 */
const FREE_PANELS: Partial<Record<UniversePanelKind, (props: MovieSurface) => JSX.Element>> = {
  generate: GeneratePanel,
  queue: QueuePanel,
};

const DOCUMENT_PANELS: Partial<Record<UniversePanelKind, (props: DocumentPanelProps) => JSX.Element>> = {
  brief: BriefPanel,
  boards: BoardsPanel,
  shots: ShotsPanel,
  viewer: ViewerPanel,
  inspector: InspectorPanel,
  notes: NotesPanel,
  timeline: TimelinePanel,
  library: LibraryPanel,
};

/**
 * One panel, chosen by kind.
 *
 * An unknown kind draws an honest placeholder rather than nothing: a manifest from a newer
 * expansion than this release can name a panel this build has never heard of, and a blank region
 * would read as a bug in the workbench rather than a version mismatch.
 */
export function MoviePanel({ kind, ...surface }: MoviePanelProps) {
  const Free = FREE_PANELS[kind];
  if (Free) return <Free {...surface} />;

  const Panel = DOCUMENT_PANELS[kind];
  if (!Panel) {
    return (
      <Pane title="Unavailable">
        <p className="p-3 text-xs text-ink-3">
          This panel needs a newer version of Antimatter than the one you are running.
        </p>
      </Pane>
    );
  }
  if (!surface.production) {
    return (
      <Pane title="Nothing open">
        <p className="p-3 text-xs text-ink-3">
          Open or create a production to work in — or use Quick generate, which needs no film behind it.
        </p>
      </Pane>
    );
  }
  return <Panel key={surface.production.id} {...surface} production={surface.production} />;
}

/**
 * Chat, as atoms.
 *
 * Scope: application. Antimatter is a chat application, so this is the parity that matters: not
 * that Lambda *can* host chat but that chat in Lambda is the real one -- same transcript, same
 * composer, same conversations, same streaming.
 *
 * Three atoms rather than one, because they are three things and the test for an atom is whether
 * it splits into pieces that are useful on their own (LAM-0001). These do: a transcript with no
 * composer is a reading view, a composer on its own is a quick-ask box on a page of something
 * else entirely, and a conversation list is a conversation list. One "chat" atom would have been
 * a window with a name.
 *
 * Which is the argument of the whole interface, tested on the application's own centrepiece: the
 * person decides what chat looks like, by arranging it, and nobody has to ship a layout for the
 * cases they did not think of.
 *
 * Components only -- registration is in `../atoms.tsx`. See LAM-0006: a module that exports a
 * component and something else cannot be hot replaced, and chat is the last thing on this
 * surface that should need a reload to restyle.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link2, PanelRight } from 'lucide-react';
import { useChatSurface, type ChatEntry } from '../../../renderer/src/chatSurface';
import { clearNotice, raiseNotice } from '../attention';
import { findAtom } from '../../core/lattice';
import { publish, useInput } from '../flow';
import { useLatticeStore } from '../lattice-state';

/*
  These atoms declare ports, so they have to honour them.

  A port that is declared and never published is worse than no port at all: the launcher offers
  it, the wiring layer draws it, somebody connects it, and then nothing arrives -- and the thing
  they conclude is that the wiring does not work, not that this one atom is lying. Each of the
  three keeps its half of the bargain below.
*/

/** Shown when Lambda is mounted without a host: a fixture, a detached window, a standalone run. */
function Unhosted({ what }: { what: string }) {
  return (
    <div className="flex h-full items-center justify-center p-3 text-center text-[11px] lam-dim">
      {what} needs the application around it, and this surface is running on its own.
    </div>
  );
}

export function Transcript({ instance }: { instance: { id: string } }) {
  const chat = useChatSurface();
  /* Which card this is, so a notice about the turn can live on it rather than in a corner. */
  const { lattice } = useLatticeStore();
  const molecule = findAtom(lattice, instance.id)?.molecule.id;
  /*
    Hooks before the early return, which is not negotiable in React and is also the right shape
    here: an unhosted transcript still has an identity and still has ports, it just has nothing
    to show.
  */
  const asked = useInput<string>(instance.id, 'conversation');
  const handledSelection = useRef<string>();
  useEffect(() => {
    if (!chat || chat.ready === false || asked === handledSelection.current) return;
    handledSelection.current = asked;
    // A held value is a request when it arrives. Replaying it on every host render can switch
    // back to the previous chat while the rail is still publishing the new selection.
    if (asked && asked !== chat.active && chat.conversations.some((entry) => entry.id === asked)) chat.select(asked);
  }, [asked, chat]);
  /*
    A failed turn, on the card it failed in.

    In the legacy shell the error lives in the chat header, which Lambda does not draw. Without
    this a turn could fail and the surface would say nothing at all -- the one failure mode a
    chat application cannot have. The notice is keyed per conversation, so the same failure
    recurring is one notice rather than a pile, and it is cleared when the error clears.

    `subject` is the molecule, which is what makes the card itself go amber rather than a corner
    message that leaves you working out which card it meant (LAM-0002).
  */
  const failed = chat?.error;
  useEffect(() => {
    const key = `chat.turn.${instance.id}`;
    if (!failed) { clearNotice(key); return; }
    raiseNotice({ key, level: 'alert', message: failed, subject: molecule });
  }, [failed, instance.id, molecule]);

  /* The last reply, for anything downstream -- a log, a note, a program. */
  useEffect(() => {
    if (!chat) return;
    const last = [...chat.conversations].find((entry) => entry.id === chat.active);
    if (last?.title) publish(instance.id, 'reply', last.title);
  }, [chat?.active, chat?.streaming, instance.id, chat]);

  if (!chat) return <Unhosted what="The transcript" />;
  const view = chat.view;
  const activity = chat.activityPanel;
  const coordination = chat.coordination;
  const activityLabel = `${activity?.open ? 'Hide' : 'Show'} outputs, subagents and sources`;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/*
        The five readings of one conversation, where the legacy shell keeps them: at the top of
        the transcript, because that is what they are about. The transcript handed over is
        already drawn in the chosen mode, so without this control Lambda showed one reading and
        hid the other four -- it had the modes and no way to ask for one.

        A strip rather than the menu the old header uses. There are five, they are one word
        each, and a card wide enough to read a conversation in is wide enough to show them.
      */}
      {(coordination || activity || (view && view.modes.length > 1)) && (
        <div className="flex shrink-0 flex-wrap items-baseline gap-2 px-2 py-1">
          {view && view.modes.length > 1 && view.modes.map((mode) => (
            <button
              key={mode.id}
              type="button"
              className={`text-[10px] uppercase transition-colors ${
                mode.id === view.mode ? 'lam-accent' : 'lam-dim hover:text-[rgb(var(--lam-accent))]'}`}
              style={{ letterSpacing: '0.12em' }}
              title={mode.description}
              aria-pressed={mode.id === view.mode}
              onClick={() => view.set(mode.id)}
            >
              {mode.label}
            </button>
          ))}
          {(coordination || activity) && <div className="ml-auto flex items-center gap-2 self-center">
            {coordination && <button
              type="button"
              aria-label={`Connected chats${coordination.pending ? `, ${coordination.pending} queued ${coordination.pending === 1 ? 'note' : 'notes'}` : ''}`}
              aria-expanded={coordination.open}
              aria-haspopup="dialog"
              onClick={coordination.onToggle}
              className={`inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px] focus-visible:outline ${coordination.open ? 'lam-accent' : 'lam-dim hover:text-[rgb(var(--lam-accent))]'}`}
            >
              <Link2 size={14} aria-hidden="true" />
              Connected chats
              {coordination.pending > 0 && <span aria-hidden="true" className="rounded border px-1 text-[10px] lam-accent">{coordination.pending > 99 ? '99+' : coordination.pending}</span>}
            </button>}
            {activity && <button type="button" title={activityLabel} aria-label={activityLabel}
              aria-pressed={activity.open} onClick={activity.toggle}
              className={`p-0.5 ${activity.open ? 'lam-accent' : 'lam-dim hover:text-[rgb(var(--lam-accent))]'}`}>
              <PanelRight size={14} />
            </button>}
          </div>}
        </div>
      )}
      {/*
        Positioned, so that what the host hands over is contained by this box rather than by the
        card. The conversation views fill their container absolutely -- in the legacy shell the
        container is the whole chat area -- and without this the transcript drew over the strip
        above it, which looked like the strip was missing rather than covered.
      */}
      <div className="lam-hosted relative flex min-h-0 flex-1 flex-col overflow-hidden">{chat.transcript}</div>
    </div>
  );
}

/**
 * What the application is saying about the current turn.
 *
 * Rendered by the host: it is dense, numeric and changes several times a second, and a second
 * telemetry display derived in the surface would be free to disagree with the first.
 *
 * A card of its own rather than chrome above the transcript, because that is what this
 * interface does with chrome -- and because on a desktop you can put it where you want it, or
 * nowhere, which is the honest answer for a readout most people glance at twice a day.
 */
export function Status() {
  const chat = useChatSurface();
  if (!chat) return <Unhosted what="The turn readout" />;
  if (!chat.status) return <div className="p-3 text-[11px] lam-dim">This host reports nothing about its turns.</div>;
  return <div className="lam-hosted relative h-full min-h-0 overflow-auto">{chat.status}</div>;
}

/**
 * The application's own conversation tree, with its projects.
 *
 * Beside the light list, not instead of it. The list is for finding a conversation, which is
 * most of what anyone does with one; this is for filing it, which is rarer and has no honest
 * reinterpretation -- a project manager rebuilt in the surface would be a second answer to
 * "where is this conversation" and the wrong one half the time.
 */
export function Tree() {
  const chat = useChatSurface();
  if (!chat) return <Unhosted what="The conversation tree" />;
  if (!chat.tree) return <div className="p-3 text-[11px] lam-dim">This host files its conversations elsewhere.</div>;
  return <div className="lam-hosted relative h-full min-h-0 overflow-hidden">{chat.tree}</div>;
}

export function Composer() {
  const chat = useChatSurface();
  if (!chat) return <Unhosted what="The composer" />;
  return <div className="lam-hosted flex h-full min-h-0 flex-col justify-end overflow-hidden">{chat.composer}</div>;
}

/**
 * One conversation, with what can be done to it.
 *
 * The controls appear on hover and only when the host offers them: a list that drew a delete
 * button for a host with no delete would be a button that does nothing, which teaches a person
 * that the list is broken rather than that this host is simple.
 */
function Entry({ entry, active, editing, onSelect, onEdit, onRename, onPin, onRemove }: {
  entry: ChatEntry;
  active: boolean;
  editing: boolean;
  onSelect(): void;
  onEdit(editing: boolean): void;
  onRename?(title: string): void;
  onPin?(pinned: boolean): void;
  onRemove?(): void;
}) {
  if (editing && onRename) {
    return (
      <input
        autoFocus
        defaultValue={entry.title}
        className="block w-full bg-transparent px-2 py-1 text-[11px] outline-none lam-ink"
        style={{ borderLeft: '1px solid rgb(var(--lam-accent))' }}
        onBlur={(event) => { onRename(event.target.value); onEdit(false); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { onRename(event.currentTarget.value); onEdit(false); }
          if (event.key === 'Escape') onEdit(false);
        }}
      />
    );
  }

  return (
    <div
      className="group/chat flex items-center"
      style={active
        ? { borderLeft: '1px solid rgb(var(--lam-accent))' }
        : { borderLeft: '1px solid transparent' }}
    >
      <button
        type="button"
        onClick={onSelect}
        onDoubleClick={() => { if (onRename) onEdit(true); }}
        className="min-w-0 flex-1 truncate px-2 py-1 text-left text-[11px] hover:text-[rgb(var(--lam-accent))]"
        style={active ? { color: 'rgb(var(--lam-accent))' } : undefined}
        aria-current={active ? 'true' : undefined}
        title={onRename ? 'Open it; double-click to rename' : 'Open it'}
      >
        {entry.pinned && <span aria-hidden="true" className="mr-1 lam-dim">·</span>}
        {entry.title}
      </button>
      <span className="flex shrink-0 items-center gap-1 pr-1 opacity-0 transition-opacity group-hover/chat:opacity-100">
        {onPin && (
          <button
            type="button"
            className="text-[9px] uppercase lam-dim hover:text-[rgb(var(--lam-accent))]"
            style={{ letterSpacing: '0.1em' }}
            onClick={() => onPin(!entry.pinned)}
            title={entry.pinned ? 'Unpin' : 'Pin'}
          >
            {entry.pinned ? 'unpin' : 'pin'}
          </button>
        )}
        {onRemove && (
          <button
            type="button"
            className="text-[9px] uppercase lam-dim hover:text-[rgb(var(--lam-accent))]"
            style={{ letterSpacing: '0.1em' }}
            onClick={onRemove}
            title="Delete this conversation"
          >
            del
          </button>
        )}
      </span>
    </div>
  );
}

export function Conversations({ instance }: { instance: { id: string } }) {
  const chat = useChatSurface();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const active = chat?.active;
  const ready = chat?.ready !== false;
  /* Which one is being shown, so anything else can follow along. */
  useEffect(() => {
    if (ready && active) publish(instance.id, 'chosen', active);
  }, [active, instance.id, ready]);

  /*
    Searching, pinning and filing, which the rail in the current interface has always had and
    this list did not. A conversation list that can only be scrolled is fine with twenty
    conversations and unusable with four hundred, and four hundred is what a real install has.

    Pinned first, then by group, then as the host ordered them. The host's order is left alone
    inside a group on purpose: it knows what "recent" means here and this does not.
  */
  const shown = useMemo(() => {
    if (!chat) return [];
    const wanted = query.trim().toLowerCase();
    const matching = wanted
      ? chat.conversations.filter((entry) => entry.title.toLowerCase().includes(wanted))
      : chat.conversations;
    const pinned = matching.filter((entry) => entry.pinned);
    const rest = matching.filter((entry) => !entry.pinned);
    const groups = new Map<string, ChatEntry[]>();
    for (const entry of rest) {
      const name = entry.group ?? '';
      const found = groups.get(name);
      if (found) found.push(entry);
      else groups.set(name, [entry]);
    }
    return [
      ...(pinned.length ? [{ name: 'Pinned', entries: pinned }] : []),
      ...[...groups.entries()].map(([name, entries]) => ({ name, entries })),
    ];
  }, [chat, query]);

  if (!chat) return <Unhosted what="The conversation list" />;

  const total = chat.conversations.length;
  const found = shown.reduce((count, group) => count + group.entries.length, 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <button
        type="button"
        onClick={chat.create}
        className="shrink-0 px-2 py-1 text-left text-[10px] uppercase lam-dim hover:text-[rgb(var(--lam-accent))]"
        style={{ letterSpacing: '0.16em' }}
      >
        New conversation
      </button>
      {/* The box earns its row once there is enough to look through. */}
      {total > 8 && (
        <input
          value={query}
          placeholder="search"
          className="mx-2 mb-1 shrink-0 bg-transparent pb-0.5 text-[11px] outline-none lam-ink"
          style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.35)' }}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Escape') setQuery(''); }}
        />
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {found === 0 && (
          <p className="px-2 py-1 text-[10px] lam-dim">Nothing matches &ldquo;{query}&rdquo;.</p>
        )}
        {shown.map((group) => (
          <section key={group.name || 'ungrouped'}>
            {group.name && (
              <h3
                className="px-2 pb-0.5 pt-2 text-[9px] uppercase lam-dim"
                style={{ letterSpacing: '0.16em' }}
              >
                {group.name}
              </h3>
            )}
            {group.entries.map((entry) => (
              <Entry
                key={entry.id}
                entry={entry}
                active={entry.id === chat.active}
                editing={editing === entry.id}
                onSelect={() => chat.select(entry.id)}
                onEdit={(on) => setEditing(on ? entry.id : null)}
                onRename={chat.rename && ((title) => { if (title.trim()) chat.rename!(entry.id, title.trim()); })}
                onPin={chat.pin && ((pinned) => chat.pin!(entry.id, pinned))}
                onRemove={chat.remove && (() => chat.remove!(entry.id))}
              />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

/**
 * Registered on request rather than on import, as the other atoms are: the surface decides when
 * its catalogue is built, and an import with a side effect decides for it.
 */

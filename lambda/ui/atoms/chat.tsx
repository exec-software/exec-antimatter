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
import { useEffect } from 'react';
import { useChatSurface, type ChatEntry } from '../../../renderer/src/chatSurface';
import { publish, useInput } from '../flow';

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
  /*
    Hooks before the early return, which is not negotiable in React and is also the right shape
    here: an unhosted transcript still has an identity and still has ports, it just has nothing
    to show.
  */
  const asked = useInput<string>(instance.id, 'conversation');
  useEffect(() => {
    if (asked && chat && asked !== chat.active) chat.select(asked);
  }, [asked, chat]);
  /* The last reply, for anything downstream -- a log, a note, a program. */
  useEffect(() => {
    if (!chat) return;
    const last = [...chat.conversations].find((entry) => entry.id === chat.active);
    if (last?.title) publish(instance.id, 'reply', last.title);
  }, [chat?.active, chat?.streaming, instance.id, chat]);

  if (!chat) return <Unhosted what="The transcript" />;
  return <div className="lam-hosted h-full min-h-0 overflow-auto">{chat.transcript}</div>;
}

export function Composer() {
  const chat = useChatSurface();
  if (!chat) return <Unhosted what="The composer" />;
  return <div className="lam-hosted flex h-full min-h-0 flex-col justify-end overflow-hidden">{chat.composer}</div>;
}

function Entry({ entry, active, onSelect }: { entry: ChatEntry; active: boolean; onSelect(): void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="block w-full truncate px-2 py-1 text-left text-[11px] hover:text-[rgb(var(--lam-accent))]"
      style={active
        ? { color: 'rgb(var(--lam-accent))', borderLeft: '1px solid rgb(var(--lam-accent))' }
        : { borderLeft: '1px solid transparent' }}
      aria-current={active ? 'true' : undefined}
    >
      {entry.pinned && <span aria-hidden="true" className="mr-1 lam-dim">·</span>}
      {entry.title}
    </button>
  );
}

export function Conversations({ instance }: { instance: { id: string } }) {
  const chat = useChatSurface();
  /* Which one is being shown, so anything else can follow along. */
  useEffect(() => {
    if (chat?.active) publish(instance.id, 'chosen', chat.active);
  }, [chat?.active, instance.id, chat]);

  if (!chat) return <Unhosted what="The conversation list" />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <button
        type="button"
        onClick={chat.create}
        className="mb-1 shrink-0 px-2 py-1 text-left text-[10px] uppercase lam-dim hover:text-[rgb(var(--lam-accent))]"
        style={{ letterSpacing: '0.16em' }}
      >
        New conversation
      </button>
      <div className="min-h-0 flex-1 overflow-auto">
        {chat.conversations.map((entry) => (
          <Entry
            key={entry.id}
            entry={entry}
            active={entry.id === chat.active}
            onSelect={() => chat.select(entry.id)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Registered on request rather than on import, as the other atoms are: the surface decides when
 * its catalogue is built, and an import with a side effect decides for it.
 */

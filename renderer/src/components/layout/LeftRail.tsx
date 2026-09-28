import { Atom, BookOpen, Bot, Brain, CircleArrowUp, Clock, GitPullRequest, MessagesSquare, PackageSearch, Plus, Puzzle, Search, Settings, SlidersHorizontal, Sparkles, SquareTerminal, Waypoints, Wrench } from 'lucide-react';
import type { AppPage, Draft, PinnedConversation, Project, Thread } from '../../types';
import Sidebar from '../Sidebar/Sidebar';
import { FileTree } from '../../environment/FileTree';
import { useHubDownloads } from '../hub/presentation';
import { sidebarNotice, useUpdateState } from '../../lib/updates';

interface Props {
  onImportChats?: (source: import('../../../../src/api/chatImports').ChatImportSource) => void;
  threads: Thread[];
  projects: Project[];
  pinned: PinnedConversation[];
  activeProjectId: string;
  activeThreadId: string | null;
  search: string;
  page: AppPage;
  onSearchChange: (value: string) => void;
  onSelectThread: (id: string) => void;
  onSelectProject: (id: string) => void;
  onOpenPinned: (entry: PinnedConversation) => void;
  onUnpin: (id: string) => void;
  onDeleteThread: (id: string) => void;
  onRenameThread: (id: string, title: string) => void;
  onPinThread: (id: string, pinned: boolean) => void;
  onNewThread: () => void;
  onChangePage: (page: AppPage) => void;
  /** Opens the update details without restarting or installing from the sidebar. */
  onOpenUpdates?: () => void;
  /** Opens a tool window by id, so a nav row can reveal a panel rather than change the page. */
  onOpenToolWindow: (id: string) => void;
  isToolWindowOpen: (id: string) => boolean;
  /** Unsent text by conversation, so the list can show what was left mid-sentence. */
  drafts: Record<string, Draft>;
  /**
   * The conversations answering right now. Several can be, and a turn keeps running while you
   * read something else, so without this the only chat that looks alive is the one you opened.
   */
  working: ReadonlySet<string>;
}

/** The roster lives in a tool window, so this row reveals it instead of switching pages. */
const AGENTS_WINDOW = 'agents.roster';

const rowClass = 'flex items-center gap-2 rounded-md px-2.5 py-2 text-left transition';

export function LeftRail({
  search,
  page,
  onSearchChange,
  onNewThread,
  onChangePage,
  onOpenUpdates,
  onOpenToolWindow,
  isToolWindowOpen,
  ...sidebarProps
}: Props) {
  const pageRow = (target: AppPage) =>
    `${rowClass} ${page === target ? 'bg-surface-3 text-ink' : 'text-ink-2 hover:bg-surface-3/60 hover:text-ink'}`;
  const pageIcon = (target: AppPage) => (page === target ? 'text-primary' : 'text-ink-3');

  // A download of tens of gigabytes outlives the page that started it, so its progress rides here.
  const downloads = useHubDownloads();
  const update = sidebarNotice(useUpdateState());
  const transferring = downloads.find((record) => record.state === 'downloading');
  const waiting = downloads.filter((record) => record.state === 'queued').length;
  const hubBadge = transferring
    ? `${Math.floor((transferring.bytesDone / Math.max(1, transferring.bytesTotal)) * 100)}%`
    : waiting
      ? `${waiting} queued`
      : null;

  const header = (
    <div className="border-b border-line p-3">
      <button
        type="button"
        onClick={() => {
          console.log('[LeftRail] logo clicked, page:', page);
          if (page === 'environment') {
            onChangePage('chat');
          } else {
            // Open about window on Antimatter logo click
            console.log('[LeftRail] calling about.open()');
            window.electronAPI.about.open().then((result) => {
              console.log('[LeftRail] about.open() result:', result);
            }).catch((err) => {
              console.error('[LeftRail] about.open() error:', err);
            });
          }
        }}
        title={page === 'environment' ? 'Back to the agent view' : 'About Antimatter'}
        className="group flex w-full cursor-pointer items-center gap-2 rounded-md bg-primary px-3 py-2 text-on-primary ring-1 ring-primary ring-offset-2 ring-offset-surface-2 transition-all duration-300 hover:bg-surface-0 hover:text-primary-strong hover:ring-primary-strong"
      >
        <Atom size={16} strokeWidth={2.5} className="transition-all duration-300" />
        <span className="wordmark text-base transition-all duration-300">Antimatter</span>
      </button>
    </div>
  );

  /**
   * In the environment the sidebar is the file tree. It is the same rail — same width, same
   * wordmark, same way back — so switching does not feel like landing in a different application.
   */
  if (page === 'environment') {
    return (
      <aside className="flex w-72 flex-col border-r border-line bg-surface-2">
        {header}
        <button
          type="button"
          onClick={() => onChangePage('chat')}
          className="flex items-center gap-1.5 border-b border-line px-3 py-1.5 text-left text-xs text-ink-2 transition hover:bg-surface-3/60 hover:text-ink"
        >
          <MessagesSquare size={13} className="text-ink-3" />
          Back to chat
        </button>
        <FileTree />
      </aside>
    );
  }

  return (
    <aside className="flex w-72 flex-col border-r border-line bg-surface-2">
      {header}

      <div className="min-h-0 flex-1 overflow-y-auto">
        <nav className="border-b border-line p-3">
          <p className="mb-2 px-0.5 text-[11px] font-medium uppercase tracking-wide text-ink-3">Workspace</p>
          <div className="grid gap-0.5 text-xs">
            <button onClick={onNewThread} className={`${rowClass} text-ink hover:bg-surface-3/60`}>
              <Plus size={14} strokeWidth={2.5} className="text-primary" />
              New chat
            </button>
            <button onClick={() => onChangePage('chat')} className={pageRow('chat')}>
              <MessagesSquare size={14} className={pageIcon('chat')} />
              Chats
            </button>
            <button
              onClick={() => onOpenToolWindow(AGENTS_WINDOW)}
              title="The agents installed, and what each is for"
              className={`${rowClass} ${
                isToolWindowOpen(AGENTS_WINDOW) ? 'bg-surface-3 text-ink' : 'text-ink-2 hover:bg-surface-3/60 hover:text-ink'
              }`}
            >
              <Bot size={14} className={isToolWindowOpen(AGENTS_WINDOW) ? 'text-primary' : 'text-ink-3'} />
              Agents
            </button>
            <button
              onClick={() => onChangePage('memory')}
              title="What conversations remember between them, and each project's own instructions"
              className={pageRow('memory')}
            >
              <Brain size={14} className={pageIcon('memory')} />
              Memory
            </button>
            <button
              onClick={() => onChangePage('environment')}
              title="A file tree, an editor and a debugger, with the core floating over them"
              className={pageRow('environment')}
            >
              <SquareTerminal size={14} className={pageIcon('environment')} />
              Environment
            </button>
            <button onClick={() => onChangePage('tools')} className={pageRow('tools')}>
              <Wrench size={14} className={pageIcon('tools')} />
              Tools
            </button>
            <button onClick={() => onChangePage('skills')} className={pageRow('skills')}>
              <BookOpen size={14} className={pageIcon('skills')} />Skills
            </button>
            <button onClick={() => onChangePage('plugins')} className={pageRow('plugins')}>
              <Puzzle size={14} className={pageIcon('plugins')} />Plugins
            </button>
            <button
              onClick={() => onChangePage('hub')}
              title="Choose and configure models, manage connections, and discover downloads"
              className={pageRow('hub')}
            >
              <PackageSearch size={14} className={pageIcon('hub')} />
              Models
              {hubBadge && (
                <span className={`ml-auto font-mono text-[10px] ${transferring ? 'text-primary' : 'text-ink-3'}`}>{hubBadge}</span>
              )}
            </button>
            <button onClick={() => onChangePage('orchestrator')} className={pageRow('orchestrator')}>
              <Waypoints size={14} className={pageIcon('orchestrator')} />
              Orchestrator
            </button>
            <button onClick={() => onChangePage('scheduled')} className={pageRow('scheduled')}>
              <Clock size={14} className={pageIcon('scheduled')} />Scheduled
            </button>
            <button onClick={() => onChangePage('pull-requests')} className={pageRow('pull-requests')}>
              <GitPullRequest size={14} className={pageIcon('pull-requests')} />Pull requests
            </button>
          </div>

          <div className="relative mt-3">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
            <input
              type="text"
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Search conversations"
              className="w-full rounded-md border border-line bg-surface-3 py-2 pl-8 pr-2 text-xs text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none"
            />
          </div>
        </nav>

        <Sidebar search={search} {...sidebarProps} />
      </div>

      <div className="border-t border-line p-3">
        {update && (
          // Opens Settings rather than acting: restarting from a sidebar row is too easy to do by accident.
          <button
            onClick={() => onOpenUpdates ? onOpenUpdates() : onChangePage('settings')}
            data-update-notice
            className={`${rowClass} mb-1 w-full text-xs ${
              update.tone === 'primary'
                ? 'bg-primary/10 text-primary hover:bg-primary/15'
                : update.tone === 'danger'
                  ? 'text-danger hover:bg-danger/10'
                  : 'text-ink-2 hover:bg-surface-3/60'
            }`}
          >
            <CircleArrowUp size={14} />
            {update.label}
          </button>
        )}
        <button onClick={() => onChangePage('settings')} className={`${pageRow('settings')} w-full text-xs`}>
          <Settings size={14} className={pageIcon('settings')} />
          Settings
        </button>
        <button
          onClick={() => onChangePage('developer')}
          title="Turn behavior and copyable model-testing project prompts"
          className={`${pageRow('developer')} w-full text-xs`}
        >
          <SlidersHorizontal size={14} className={pageIcon('developer')} />
          Developer
        </button>
        <button onClick={() => onChangePage('whatsnew')} className={`${pageRow('whatsnew')} w-full text-xs`}>
          <Sparkles size={14} className={pageIcon('whatsnew')} />
          What's New
        </button>
      </div>
    </aside>
  );
}

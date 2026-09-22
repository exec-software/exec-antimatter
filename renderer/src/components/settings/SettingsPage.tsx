import { useEffect, useState } from 'react';
import { KeyRound, Settings as SettingsIcon, Sparkles, UserRound, X } from 'lucide-react';
import type { ProviderConfig, SourceKind, SourceStoreInfo } from '../../types';
import { AboutYouPanel } from './AboutYouPanel';
import { AddSourceForm } from './AddSourceForm';
import { BeholddPanel } from './BeholddPanel';
import { HuggingFacePanel } from './HuggingFacePanel';
import { UpdatesPanel } from './UpdatesPanel';
import { WhatsNewPage } from '../whatsnew/WhatsNewPage';
import { SourceList } from './SourceList';
import { RemoteConnectionsPanel } from './RemoteConnectionsPanel';

interface Props {
  sources: ProviderConfig[];
  onSourcesChanged: () => void;
  onClose: () => void;
  /** Where the notes live, which is the other half of what a conversation is told about you. */
  onOpenMemory: () => void;
}

export function SettingsPage({ sources, onSourcesChanged, onClose, onOpenMemory }: Props) {
  const [store, setStore] = useState<SourceStoreInfo | null>(null);
  const [prefill, setPrefill] = useState<{ kind: SourceKind; baseUrl: string } | null>(null);
  const [showWhatsNew, setShowWhatsNew] = useState(false);

  useEffect(() => {
    window.electronAPI.providers.storeInfo().then(setStore).catch(console.error);
  }, [sources]);

  if (showWhatsNew) {
    return <WhatsNewPage onClose={() => setShowWhatsNew(false)} />;
  }

  return (
    <div className="absolute inset-0 overflow-y-auto bg-surface">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-surface-2 px-4 py-2.5">
        <SettingsIcon size={16} className="text-primary" />
        <h1 className="text-sm font-semibold text-ink">Settings</h1>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[11px] text-ink-2 transition hover:border-primary/60 hover:text-ink"
        >
          <X size={12} />
          Done
        </button>
      </header>

      <div className="mx-auto w-full max-w-3xl px-4 py-5">
        <section className="mb-5" id="about-you">
          <h2 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-ink-3">
            <UserRound size={12} aria-hidden="true" />
            About you
          </h2>
          <p className="mt-1 text-xs text-ink-2">
            Who Antimatter is talking to. Every conversation is told this before your first message, so it can use your
            name and work the way you want without being told again.
          </p>
          <div className="mt-3">
            <AboutYouPanel onOpenMemory={onOpenMemory} />
          </div>
        </section>

        <section>
          <h2 className="text-xs font-medium uppercase tracking-wide text-ink-3">Inference</h2>
          <p className="mt-1 text-xs text-ink-2">
            Sources Antimatter can send a conversation to: native OpenAI Responses, Anthropic Messages, OpenCode Zen,
            local engines, and compatible Chat Completions endpoints.
          </p>
          <div className="mt-3">
            <SourceList sources={sources} onChanged={onSourcesChanged} />
          </div>
        </section>

        <section className="mt-4">
          {/* Remount when a prefill arrives (e.g. "Use as source") so the form picks it up,
              and again once the source is added so the next entry starts clean. */}
          <AddSourceForm
            key={prefill?.baseUrl ?? 'blank'}
            prefill={prefill}
            onAdded={() => {
              setPrefill(null);
              onSourcesChanged();
            }}
          />
        </section>

        <section className="mt-4">
          <BeholddPanel onUseAsSource={setPrefill} />
        </section>

        <section className="mt-5" id="connections">
          <h2 className="text-xs font-medium uppercase tracking-wide text-ink-3">Connections</h2>
          <p className="mt-1 text-xs text-ink-2">
            Continue Antimatter chats from a paired phone while all work and authority stay on this computer.
          </p>
          <div className="mt-3">
            <RemoteConnectionsPanel />
          </div>
        </section>

        <section className="mt-5" id="updates">
          <h2 className="text-xs font-medium uppercase tracking-wide text-ink-3">Updates</h2>
          <p className="mt-1 text-xs text-ink-2">
            New Antimatter releases, published by buildd to exec-lich's read-only releases share and checked every few hours.
          </p>
          <div className="mt-3">
            <UpdatesPanel />
          </div>
        </section>

        <section className="mt-5">
          <h2 className="text-xs font-medium uppercase tracking-wide text-ink-3">Hugging Face</h2>
          <p className="mt-1 text-xs text-ink-2">
            What the Model Library's Discover tab downloads with. Public models need no token; gated and private ones do.
          </p>
          <div className="mt-3">
            <HuggingFacePanel />
          </div>
        </section>

        <section className="mt-4">
          <h2 className="text-xs font-medium uppercase tracking-wide text-ink-3">Application</h2>
          <div className="mt-3 rounded-lg border border-line bg-surface-2 p-3">
            <button
              onClick={() => setShowWhatsNew(true)}
              className="flex w-full items-center gap-2 rounded-md p-2 text-left transition hover:bg-surface-3"
            >
              <Sparkles size={16} className="text-primary" />
              <div>
                <h3 className="font-medium text-ink">What's New</h3>
                <p className="text-xs text-ink-2">View the latest updates and changes</p>
              </div>
            </button>
          </div>
        </section>

        <section className="mt-4">
          <h2 className="text-xs font-medium uppercase tracking-wide text-ink-3">Storage</h2>
          <p className="mt-1 flex items-start gap-2 text-xs text-ink-2">
            <KeyRound size={14} className="mt-0.5 shrink-0 text-ink-3" />
            <span>
              Sources live in <code className="font-mono text-[11px]">{store?.path ?? '…'}</code>.{' '}
              {store?.encrypted
                ? 'API keys are encrypted with the OS keyring.'
                : 'No OS keyring is available, so API keys are stored in plain text.'}
            </span>
          </p>
        </section>
      </div>
    </div>
  );
}

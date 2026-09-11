import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Atom, Cpu, MessagesSquare, Plug, Sparkles } from 'lucide-react';
import { LeftRail } from './components/layout/LeftRail';
import { RightRail } from './components/layout/RightRail';
import { ChatHistory } from './components/chat/ChatHistory';
import { ChatComposer } from './components/chat/ChatComposer';
import { ProviderSelector } from './components/ProviderSelector/ProviderSelector';
import type { Message, PinnedConversation, Project, ProviderConfig, Thread } from './types';

type ProviderDraft = {
  name: string;
  apiKey: string;
  baseUrl: string;
  models: string;
};

const PROJECTS: Project[] = [
  { id: 'inbox', name: 'Inbox', description: 'General workspaces and drafts' },
  { id: 'projects', name: 'Projects', description: 'Work grouped by active scope' },
  { id: 'research', name: 'Research', description: 'Experiments and notes' },
];

const createNewThread = (projectId: string, providerId?: string, modelId?: string): Thread => ({
  id: crypto.randomUUID(),
  title: 'New Conversation',
  messages: [],
  projectId,
  createdAt: Date.now(),
  providerId,
  modelId,
});

const emptyProviderDraft: ProviderDraft = {
  name: 'OpenAI-compatible',
  apiKey: '',
  baseUrl: 'https://api.openai.com/v1',
  models: 'gpt-4o-mini, gpt-4o, gpt-4-turbo',
};

export default function App() {
  const [threads, setThreads] = useState<Thread[]>(() => [createNewThread(PROJECTS[0].id)]);
  const [activeThreadId, setActiveThreadId] = useState<string>(threads[0].id);
  const [activeProjectId, setActiveProjectId] = useState(PROJECTS[0].id);
  const [pinned, setPinned] = useState<PinnedConversation[]>([]);
  const [threadSearch, setThreadSearch] = useState('');
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [showAddProvider, setShowAddProvider] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeProviderId, setActiveProviderId] = useState('');
  const [activeModelId, setActiveModelId] = useState('');
  const [streamError, setStreamError] = useState('');
  const [providerDraft, setProviderDraft] = useState<ProviderDraft>(emptyProviderDraft);

  const streamingMessageIdRef = useRef<string | null>(null);
  const activeThreadRef = useRef<string>(activeThreadId);
  activeThreadRef.current = activeThreadId;

  const activeThread = threads.find((thread) => thread.id === activeThreadId) ?? null;
  const activeProvider = useMemo(
    () => providers.find((provider) => provider.id === activeProviderId),
    [providers, activeProviderId]
  );
  const activeThreadProviderId = activeThread?.providerId ?? activeProviderId;
  const resolvedProvider = useMemo(
    () => providers.find((provider) => provider.id === activeThreadProviderId) ?? activeProvider,
    [providers, activeThreadProviderId, activeProvider]
  );
  const activeThreadModelId = activeThread?.modelId ?? activeModelId;
  const availableModels = resolvedProvider?.models ?? [];
  const pinnedMessageIds = useMemo(
    () => new Set(pinned.filter((entry) => entry.threadId === activeThreadId).map((entry) => entry.messageId)),
    [pinned, activeThreadId]
  );

  useEffect(() => {
    window.electronAPI.providers.list().then((loaded) => {
      setProviders(loaded);
      if (!loaded.length) {
        setActiveProviderId('');
        setActiveModelId('');
        return;
      }

      const hasSelectedProvider = activeProviderId && loaded.some((provider) => provider.id === activeProviderId);
      if (!hasSelectedProvider) {
        setActiveProviderId(loaded[0].id);
      }
      const currentProvider = hasSelectedProvider ? loaded.find((provider) => provider.id === activeProviderId) : loaded[0];
      const modelToUse = activeModelId && currentProvider?.models.some((model) => model.id === activeModelId)
        ? activeModelId
        : currentProvider?.models[0]?.id;
      setActiveModelId(modelToUse ?? '');
    }).catch(console.error);
  }, []);

  useEffect(() => {
    return window.electronAPI.onStreamData((data) => {
      const targetMessageId = streamingMessageIdRef.current;
      if (!targetMessageId || data.id !== targetMessageId) return;

      setThreads((prev) =>
        prev.map((thread) => {
          if (thread.id !== activeThreadRef.current) return thread;

          const messages = thread.messages;
          const last = messages[messages.length - 1];
          if (!last || last.id !== targetMessageId || last.role !== 'assistant') return thread;

          return {
            ...thread,
            messages: [...messages.slice(0, -1), { ...last, content: `${last.content}${data.content}` }],
          };
        })
      );
    });
  }, []);

  useEffect(() => {
    if (!providers.length) {
      setActiveProviderId('');
      setActiveModelId('');
      return;
    }

    const threadProviderId = activeThread?.providerId;
    const hasThreadProvider = !!threadProviderId && providers.some((provider) => provider.id === threadProviderId);
    const hasActiveProvider = providers.some((provider) => provider.id === activeProviderId);
    const selectedProviderId = hasThreadProvider ? threadProviderId : hasActiveProvider ? activeProviderId : providers[0].id;

    if (activeProviderId !== selectedProviderId) {
      setActiveProviderId(selectedProviderId);
      return;
    }

    const selectedProvider = providers.find((provider) => provider.id === selectedProviderId);
    const selectedModelId = selectedProvider?.models.some((model) => model.id === activeModelId)
      ? activeModelId
      : selectedProvider?.models[0]?.id ?? '';
    if (activeModelId !== selectedModelId) {
      setActiveModelId(selectedModelId);
    }
  }, [activeThread?.providerId, providers, activeModelId, activeProviderId]);

  const handleSubmit = async (text: string) => {
    if (!activeThreadId || isStreaming) return;

    const selectedProvider = providers.find((provider) => provider.id === activeThreadProviderId) ?? resolvedProvider;
    const selectedModel = availableModels.find((model) => model.id === activeThreadModelId) ?? availableModels[0];

    if (!selectedProvider || !selectedModel) {
      return;
    }

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
    };

    const assistantMessageId = crypto.randomUUID();
    const assistantPlaceholder: Message = {
      id: assistantMessageId,
      role: 'assistant',
      content: '',
    };

    setStreamError('');
    setThreads((prev) =>
      prev.map((thread) => {
        if (thread.id !== activeThreadId) return thread;
        const nextMessages = [...thread.messages, userMessage, assistantPlaceholder];
        const nextTitle =
          thread.messages.length === 0
            ? `${userMessage.content.trim().slice(0, 42)}${userMessage.content.trim().length > 42 ? '…' : ''}`
            : thread.title;
        return {
          ...thread,
          title: nextTitle,
          providerId: selectedProvider.id,
          modelId: selectedModel.id,
          messages: nextMessages,
        };
      })
    );

    const requestMessages = [...(activeThread?.messages ?? []), userMessage];
    const request = {
      messages: requestMessages,
      model: selectedModel.id,
      providerId: selectedProvider.id,
      requestId: assistantMessageId,
      temperature: 0.7,
      maxTokens: 4096,
    };

    streamingMessageIdRef.current = assistantMessageId;
    setIsStreaming(true);
    try {
      await window.electronAPI.chat.startStream(request);
    } catch (err) {
      console.error('Stream failed:', err);
      setStreamError('Error: Failed to get response');
      setThreads((prev) =>
        prev.map((thread) => {
          if (thread.id !== activeThreadId) return thread;

          const messages = thread.messages;
          if (messages.length && messages[messages.length - 1].id === assistantMessageId) {
            return {
              ...thread,
              messages: [...messages.slice(0, -1), { ...assistantPlaceholder, content: 'Error: Failed to get response' }],
            };
          }
          return {
            ...thread,
            messages: [...messages, { ...assistantPlaceholder, content: 'Error: Failed to get response' }],
          };
        })
      );
    } finally {
      setIsStreaming(false);
      streamingMessageIdRef.current = null;
    }
  };

  const handleNewThread = () => {
    const next = createNewThread(activeProjectId, activeProviderId, activeModelId);
    setThreads((prev) => [next, ...prev]);
    setActiveThreadId(next.id);
    setStreamError('');
  };

  const handleSelectProvider = (providerId: string) => {
    const provider = providers.find((candidate) => candidate.id === providerId);
    if (!provider) return;
    setActiveProviderId(providerId);
    setActiveModelId(provider.models[0]?.id ?? '');
    setStreamError('');
  };

  const handleSelectModel = (modelId: string) => {
    setActiveModelId(modelId);
  };

  const handleProviderDraftChange = (field: keyof ProviderDraft) => (event: ChangeEvent<HTMLInputElement>) => {
    setProviderDraft((prev) => ({
      ...prev,
      [field]: event.target.value,
    }));
  };

  const handleAddProvider = async () => {
    const name = providerDraft.name.trim() || 'OpenAI-compatible';
    const baseUrl = providerDraft.baseUrl.trim();
    const apiKey = providerDraft.apiKey.trim();
    const models = providerDraft.models
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .map((modelId) => ({ id: modelId, name: modelId }));

    if (!name || !baseUrl || !apiKey || !models.length) {
      return;
    }

    const config: ProviderConfig = {
      id: crypto.randomUUID(),
      name,
      apiKey,
      baseUrl,
      models,
      supportsStreaming: true,
    };

    await window.electronAPI.providers.add(config);
    setProviders((prev) => [...prev, config]);
    setActiveProviderId(config.id);
    setActiveModelId(config.models[0]?.id ?? '');
    setProviderDraft(emptyProviderDraft);
    setShowAddProvider(false);
    setStreamError('');
  };

  const handleRemoveProvider = async (providerId: string) => {
    if (!window.confirm('Remove this inference source?')) return;

    await window.electronAPI.providers.remove(providerId);
    const next = providers.filter((provider) => provider.id !== providerId);
    setProviders(next);

    if (activeProviderId === providerId) {
      setActiveProviderId(next[0]?.id ?? '');
      setActiveModelId(next[0]?.models[0]?.id ?? '');
    }
  };

  const handleSelectThread = (threadId: string) => {
    setActiveThreadId(threadId);
    setStreamError('');
    setIsStreaming(false);
    streamingMessageIdRef.current = null;
  };

  const handleSelectProject = (projectId: string) => {
    setActiveProjectId(projectId);
    if (activeThread?.projectId === projectId) return;

    const latest = threads
      .filter((thread) => thread.projectId === projectId)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (latest) {
      handleSelectThread(latest.id);
      return;
    }

    const next = createNewThread(projectId, activeProviderId, activeModelId);
    setThreads((prev) => [next, ...prev]);
    handleSelectThread(next.id);
  };

  const handleUnpin = (entryId: string) => {
    setPinned((prev) => prev.filter((entry) => entry.id !== entryId));
  };

  const handleTogglePin = (message: Message) => {
    if (!activeThread) return;

    const existing = pinned.find((entry) => entry.threadId === activeThread.id && entry.messageId === message.id);
    if (existing) {
      handleUnpin(existing.id);
      return;
    }

    const entry: PinnedConversation = {
      id: crypto.randomUUID(),
      threadId: activeThread.id,
      messageId: message.id,
      snippet: message.content.slice(0, 120),
      sourceName: resolvedProvider?.name ?? 'Unknown source',
      createdAt: Date.now(),
    };
    setPinned((prev) => [entry, ...prev]);
  };

  const handleOpenPinned = (entry: PinnedConversation) => {
    const thread = threads.find((candidate) => candidate.id === entry.threadId);
    if (!thread) return;
    setActiveProjectId(thread.projectId);
    handleSelectThread(thread.id);
  };

  const emptyState = !activeThread || activeThread.messages.length === 0;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-surface text-ink">
      <LeftRail
        threads={threads}
        projects={PROJECTS}
        pinned={pinned}
        activeProjectId={activeProjectId}
        activeThreadId={activeThreadId}
        search={threadSearch}
        onSearchChange={setThreadSearch}
        onSelectThread={handleSelectThread}
        onSelectProject={handleSelectProject}
        onOpenPinned={handleOpenPinned}
        onUnpin={handleUnpin}
        onNewThread={handleNewThread}
      />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-surface">
        <header className="border-b border-line bg-surface-2 px-4 py-3">
          <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center gap-3">
            <div className="flex items-center">
              <Atom size={16} className="text-primary" aria-hidden="true" />
              <h1 className="sr-only">Antimatter</h1>
            </div>
            <div className="ml-auto flex w-full items-center gap-2 sm:w-auto">
              <div className="min-w-[180px] flex-1">
                <ProviderSelector
                  providers={providers}
                  activeProviderId={activeProviderId}
                  onSelect={handleSelectProvider}
                />
              </div>
              <select
                value={activeModelId}
                onChange={(event) => handleSelectModel(event.target.value)}
                disabled={!resolvedProvider || availableModels.length === 0}
                className="rounded-md border border-line bg-surface-3 px-2 py-2 text-xs text-ink focus:border-primary/60 focus:outline-none disabled:opacity-40"
              >
                {availableModels.length === 0 ? (
                  <option value="">No model</option>
                ) : (
                  availableModels.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="mx-auto mt-2 flex w-full max-w-4xl flex-wrap gap-2">
            <span className="flex items-center gap-1 rounded-full border border-line bg-surface-3 px-2 py-1 text-[11px] text-ink-2">
              <Plug size={11} className="text-ink-3" />
              Source: {resolvedProvider?.name ?? 'not set'}
            </span>
            <span className="flex items-center gap-1 rounded-full border border-line bg-surface-3 px-2 py-1 text-[11px] text-ink-2">
              <Cpu size={11} className="text-ink-3" />
              Model: {activeModelId || 'not set'}
            </span>
            <span className="flex items-center gap-1 rounded-full border border-line bg-surface-3 px-2 py-1 text-[11px] text-ink-2">
              <MessagesSquare size={11} className="text-ink-3" />
              Conversation: {activeThread?.title ?? '—'}
            </span>
          </div>

          {streamError && <p className="mx-auto mt-2 max-w-4xl text-xs text-danger">{streamError}</p>}
        </header>

        <div className="relative flex-1 overflow-hidden">
          {emptyState ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="text-center">
                <Sparkles size={28} className="mx-auto mb-3 text-primary" />
                <h2 className="text-xl font-medium text-ink">Antimatter Chat</h2>
                <p className="mt-2 text-sm text-ink-3">Ask anything to your connected inference sources.</p>
              </div>
            </div>
          ) : (
            <ChatHistory
              messages={activeThread.messages}
              isStreaming={isStreaming}
              pinnedMessageIds={pinnedMessageIds}
              onTogglePin={handleTogglePin}
            />
          )}
        </div>

        <ChatComposer
          onSubmit={handleSubmit}
          disabled={isStreaming || providers.length === 0}
          placeholder="Write a message for Antimatter"
        />
      </main>

      <RightRail
        providers={providers}
        onSelectProvider={handleSelectProvider}
        activeProviderId={activeProviderId}
        onAddProvider={handleAddProvider}
        onChangeDraftField={handleProviderDraftChange}
        providerDraft={providerDraft}
        showAddProvider={showAddProvider}
        onToggleAddProvider={() => setShowAddProvider((prev) => !prev)}
        onRemoveProvider={handleRemoveProvider}
        activeModelId={activeModelId}
      />
    </div>
  );
}

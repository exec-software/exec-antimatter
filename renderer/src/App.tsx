import { useState, useEffect } from 'react';
import { MessageInput } from './components/MessageInput';
import { CodeBlock } from './components/CodeBlock';
import Sidebar from './components/Sidebar/Sidebar';
import type { Message, Thread, ProviderConfig } from './types';

const createNewThread = (): Thread => ({
  id: crypto.randomUUID(),
  title: 'New Conversation',
  messages: [],
});

export default function App() {
  const [threads, setThreads] = useState<Thread[]>([createNewThread()]);
  const [activeThreadId, setActiveThreadId] = useState<string>(threads[0].id);
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  
  useEffect(() => {
    window.electronAPI.providers.list().then(setProviders).catch(console.error);
    
    // Listen for streaming data from main process
    return window.electronAPI.onStreamData((data) => {
      setThreads(prev => prev.map(t => {
        if (t.id === activeThreadId) {
          const lastMsg = t.messages[t.messages.length - 1];
          if (lastMsg && lastMsg.role === 'assistant' && lastMsg.id === data.id) {
            return {
              ...t,
              messages: [
                ...t.messages.slice(0, -1),
                { ...lastMsg, content: lastMsg.content + data.content },
              ],
            };
          }
        }
        return t;
      }));
    });
  }, []);
  
  const activeThread = threads.find(t => t.id === activeThreadId) || null;
  
  const handleSubmit = async (text: string) => {
    if (!activeThreadId || isStreaming) return;
    
    // Add user message
    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
    };
    
    setThreads(prev =>
      prev.map(t =>
        t.id === activeThreadId
          ? { ...t, messages: [...t.messages, userMessage] }
          : t
      )
    );

    // Create placeholder for assistant response
    const assistantMsgId = crypto.randomUUID();
    const emptyAssistant: Message = { id: assistantMsgId, role: 'assistant', content: '' };
    
    setThreads(prev =>
      prev.map(t =>
        t.id === activeThreadId
          ? { ...t, messages: [...t.messages, emptyAssistant] }
          : t
      )
    );

    // Send to LLM
    const request = {
      messages: threads.flatMap(t => t.id === activeThreadId ? t.messages : [])
        .filter(m => m.role !== 'system')
        .concat(emptyAssistant),
      model: providers[0]?.models[0]?.id ?? 'gpt-4',
      providerId: providers[0]?.id ?? '',
    };

    if (!request.providerId) return;

    setIsStreaming(true);
    try {
      await window.electronAPI.chat.startStream(request);
    } catch (err) {
      console.error('Stream failed:', err);
      // Replace assistant message with error
      setThreads(prev =>
        prev.map(t =>
          t.id === activeThreadId
            ? {
                ...t,
                messages: [
                  ...t.messages.slice(0, -1),
                  { id: assistantMsgId, role: 'assistant', content: 'Error: Failed to get response' },
                ],
              }
            : t
        )
      );
    } finally {
      setIsStreaming(false);
    }
  };

  const handleNewThread = () => {
    const newThread = createNewThread();
    setThreads(prev => [newThread, ...prev]);
    setActiveThreadId(newThread.id);
  };
  
  const emptyState = !activeThread || activeThread.messages.length === 0;
  
  return (
    <div className="min-h-screen w-screen flex overflow-hidden bg-[#212121] text-white">
      {/* Sidebar */}
      <aside className="w-64 bg-[#0e1117] border-r border-gray-800 hidden sm:flex flex-col">
        <div className="p-3 border-b border-gray-800">
          <button
            onClick={handleNewThread}
            className="w-full px-3 py-2 rounded-md text-sm bg-[#1a1b26] hover:bg-[#252630] 
                       border border-gray-700 transition text-center"
          >
            + New Chat
          </button>
        </div>
        <Sidebar threads={threads} activeThreadId={activeThreadId} onSelect={setActiveThreadId} />
      </aside>

      {/* Main chat view */}
      <main className="flex-1 flex flex-col relative">
        {emptyState ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <h1 className="text-xl font-medium text-gray-300 mb-2">Antimatter</h1>
              <p className="text-sm text-gray-500">Send a message to begin</p>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-4 py-6 space-y-6">
            {activeThread.messages.map(msg => (
              <div key={msg.id} className="max-w-3xl mx-auto w-full">
                {msg.role === 'user' ? (
                  <div className="bg-[#2a2a2a] rounded-lg p-4 text-sm leading-relaxed whitespace-pre-wrap">
                    {msg.content}
                  </div>
                ) : (
                  <div className="text-gray-100 text-sm leading-relaxed whitespace-pre-wrap">
                    {msg.content || (isStreaming ? '...' : '')}
                    {!isStreaming && msg.content && splitMarkdown(msg.content)}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Input area */}
        <MessageInput onSubmit={handleSubmit} disabled={isStreaming || providers.length === 0} />
      </main>
    </div>
  );
}

function splitMarkdown(content: string): React.ReactNode {
  const parts = content.split('```');
  const result: React.ReactNode[] = [];
  
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const [lang, ...codeLines] = part.split('\n');
      result.push(
        <CodeBlock key={`code-${i}`} code={codeLines.join('\n').trim()} language={lang.trim() || ''} />
      );
    } else {
      result.push(<span key={`text-${i}`}>{part}</span>);
    }
  });
  
  return result;
}

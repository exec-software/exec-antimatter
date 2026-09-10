import { useState } from 'react';
import { MessageInput } from './components/MessageInput';
import { CodeBlock } from './components/CodeBlock';
import type { Message, Thread } from './types';

export default function App() {
  const [message, setMessage] = useState('');
  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeThread, setActiveThread] = useState<Thread | null>(null);
  
  // Temporary sidebar open state
  const handleSubmit = (text: string) => {
    if (!activeThread) return;
    
    const newMessage: Message = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
    };
    
    setThreads(prev =>
      prev.map(t =>
        t.id === activeThread.id
          ? { ...t, messages: [...t.messages, newMessage] }
          : t
      )
    );
  };
  
  // Simple welcome view for empty state
  const emptyState = !activeThread || activeThread.messages.length === 0;
  
  return (
    <div className="h-[100vh] w-screen flex overflow-hidden bg-[#212121] text-white">
      {/* Sidebar - coming soon */}

      {/* Main chat view */}
      <main className="flex-1 flex flex-col relative">
        {emptyState ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <h1 className="text-xl font-medium text-gray-300 mb-2">Antimatter</h1>
              <p className="text-sm text-gray-500">Start a conversation to begin</p>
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
                    {msg.content.split('```').reduce((parts, part) => {
                      const index = parts.length;
                      if (index % 2 === 1) {
                        const [lang, ...codeLines] = part.split('\n');
                        parts.push(<CodeBlock key={index} code={codeLines.join('\n')} language={lang || ''} />);
                      } else {
                        parts.push(part);
                      }
                      return parts;
                    }, [])}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Input area */}
        <MessageInput onSubmit={handleSubmit} />
      </main>
    </div>
  );
}

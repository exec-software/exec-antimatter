import { useState } from 'react';
import { Thread } from '../types';

const SAMPLE_THREADS: Thread[] = [
  { id: '1', title: 'New Conversation', messages: [] },
];

export default function Sidebar({ threads, activeThread, onSelect }) {
  return (
    <div className="h-full bg-[#171717] text-gray-300 flex flex-col">
      <div className="p-3 border-b border-[#333] flex items-center justify-between">
        <span className="text-sm font-medium">Chats</span>
      </div>

      <div className="flex-1 overflow-y-auto py-2 px-3 space-y-1">
        {threads.length === 0 ? (
          <p className="text-xs text-gray-500 px-2 py-1">No conversations yet</p>
        ) : (
          threads.map(t => (
            <button
              key={t.id}
              onClick={() => onSelect?.(t)}
              className={`w-full text-left px-3 py-2 rounded-md text-sm truncate ${
                activeThread?.id === t.id ? 'bg-[#2a2a2a]' : 'hover:bg-[#252525]'
              }`}
            >
              {t.title}
            </button>
          ))
        )}
      </div>
    </div>
  );
}

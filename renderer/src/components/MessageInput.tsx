import { useState } from 'react';

interface Props {
  onSubmit: (message: string) => void;
  disabled?: boolean;
}

export function MessageInput({ onSubmit, disabled = false }: Props) {
  const [message, setMessage] = useState('');

  const handleSubmit = () => {
    const text = message.trim();
    if (!text || disabled) return;
    onSubmit(text);
    setMessage('');
  };
  
  return (
    <div className="border-t border-[#333] bg-[#212121] p-4">
      <div className="max-w-3xl mx-auto flex items-end gap-2">
        <textarea
          value={message}
          onChange={e => setMessage(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder="Send a message..."
          className="flex-1 bg-[#2c2c2c] border border-[#444] rounded-lg px-3 py-2 
                     text-sm text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500"
          rows={1}
          disabled={disabled}
        />
        <button
          onClick={handleSubmit}
          disabled={!message.trim() || disabled}
          className="bg-green-600 hover:bg-green-700 disabled:opacity-40 disabled:hover:bg-green-600
                     text-white px-4 py-2 rounded-lg text-sm font-medium transition"
        >
          Send
        </button>
      </div>
    </div>
  );
}

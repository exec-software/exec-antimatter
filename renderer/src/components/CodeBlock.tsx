interface CodeBlockProps {
  code: string;
  language?: string;
}

export function CodeBlock({ code, language }: CodeBlockProps) {
  return (
    <div className="my-3 rounded-lg overflow-hidden border border-[#333]">
      <div className="flex items-center justify-between px-4 py-2 bg-[#1e1e1e] text-xs text-gray-400 border-b border-[#333]">
        <span>{language || 'code'}</span>
        <button className="hover:text-white transition">Copy</button>
      </div>
      <pre className="p-4 bg-[#1e1e1e] overflow-x-auto text-xs font-mono text-gray-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

interface Window {
  electronAPI: {
    ping: () => Promise<string>;
  };
}

export default function App() {
  return (
    <div className="h-screen w-screen bg-[#212121] text-white flex">
      {/* Empty sidebar placeholder */}
      <div className="w-64 bg-[#171717] border-r border-[#333] hidden sm:block">
        <div className="p-4 text-sm text-gray-400">
          No chat history yet
        </div>
      </div>

      {/* Main chat area placeholder */}
      <div className="flex-1 flex flex-col items-center justify-center">
        <h1 className="text-xl font-medium text-gray-300">
          Antimatter
        </h1>
        <p className="text-sm text-gray-500 mt-2">Open AI Coding Interface</p>
      </div>
    </div>
  );
}

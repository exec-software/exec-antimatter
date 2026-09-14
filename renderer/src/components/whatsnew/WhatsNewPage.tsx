import { useEffect, useState } from 'react';
import { X, Sparkles } from 'lucide-react';

interface ChangeLogEntry {
  version: string;
  date: string;
  changes: string[];
}

export function WhatsNewPage({ onClose }: { onClose: () => void }) {
  const [changeLog, setChangeLog] = useState<ChangeLogEntry[]>([]);
  const [currentVersion, setCurrentVersion] = useState<string>('');

  useEffect(() => {
    // Load version from local storage
    const savedVersion = localStorage.getItem('antimatter.lastSeenVersion') || '';
    setCurrentVersion(savedVersion);
    
    // Load changelog
    const loadChangeLog = () => {
      // In a real implementation, this would come from a changelog file or API
      const log: ChangeLogEntry[] = [
        {
          version: 'v0.1.0-alpha.1',
          date: '2024-01-15',
          changes: [
            'Initial alpha release of Antimatter',
            'Multi-provider LLM support (OpenAI, Anthropic, Google, local)',
            'ChatGPT-style coding interface',
            'Symphony orchestrator for unattended agent runs',
            'Plugin system with tool windows',
            'Snitch for issue and request tracking',
            'Vitals for system health monitoring',
            'Terminal with Quake-style console'
          ]
        },
        {
          version: 'v0.1.0-alpha.2',
          date: '2024-02-01',
          changes: [
            'Improved plugin architecture and tool window system',
            'Enhanced Snitch plugin with better issue tracking',
            'Better terminal integration with pty support',
            'Performance improvements in the orchestrator',
            'Fixed several UI responsiveness issues',
            'Added support for custom OpenAI-compatible endpoints'
          ]
        },
        {
          version: 'v0.1.0-alpha.3',
          date: '2024-02-15',
          changes: [
            'Added support for GPU-accelerated inference',
            'Improved model profile management',
            'Enhanced system vitals monitoring',
            'Better error handling and reporting',
            'Fixed terminal session persistence issues',
            'Improved plugin loading performance'
          ]
        },
        {
          version: 'v0.1.0-alpha.4',
          date: '2024-03-01',
          changes: [
            'Added support for custom model profiles',
            'Improved conversation management',
            'Enhanced plugin API with better lifecycle management',
            'Fixed several security vulnerabilities',
            'Added comprehensive changelog system',
            'Improved system resource monitoring'
          ]
        }
      ];
      setChangeLog(log);
    };

    loadChangeLog();
  }, []);

  const handleVersionChange = (newVersion: string) => {
    localStorage.setItem('antimatter.lastSeenVersion', newVersion);
  };

  const latestVersion = changeLog.length > 0 ? changeLog[0].version : '';

  return (
    <div className="absolute inset-0 overflow-y-auto bg-surface">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-surface-2 px-4 py-2.5">
        <Sparkles size={16} className="text-primary" />
        <h1 className="text-sm font-semibold text-ink">What's New</h1>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[11px] text-ink-2 transition hover:border-primary/60 hover:text-ink"
        >
          <X size={12} />
          Close
        </button>
      </header>

      <div className="mx-auto w-full max-w-3xl px-4 py-5">
        <div className="mb-6 rounded-lg border border-line bg-surface-2 p-4">
          <div className="flex items-start gap-3">
            <Sparkles size={24} className="mt-0.5 text-primary" />
            <div>
              <h2 className="text-lg font-semibold text-ink">Welcome to Antimatter</h2>
              <p className="mt-1 text-ink-2">
                You're viewing the latest updates to Antimatter. This changelog keeps you informed about what's new in each release.
              </p>
            </div>
          </div>
        </div>

        <div className="mb-4">
          <h2 className="text-xs font-medium uppercase tracking-wide text-ink-3">Release Notes</h2>
          <p className="mt-1 text-xs text-ink-2">
            View the changes in each release to understand what's new and improved.
          </p>
        </div>

        <div className="space-y-4">
          {changeLog.map((entry) => (
            <div key={entry.version} className="rounded-lg border border-line bg-surface-2 p-4">
              <div className="flex items-center justify-between">
                <h3 className="font-medium text-ink">
                  {entry.version} <span className="text-xs text-ink-3">({entry.date})</span>
                </h3>
                {entry.version === latestVersion && (
                  <span className="rounded-full bg-primary/10 px-2 py-1 text-xs text-primary">Latest</span>
                )}
              </div>
              
              <ul className="mt-2 space-y-1">
                {entry.changes.map((change, index) => (
                  <li key={index} className="flex items-start gap-2 text-sm text-ink-2">
                    <span className="mt-1.5 inline-block h-1.5 w-1.5 rounded-full bg-primary/60"></span>
                    <span>{change}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-8 rounded-lg border border-line bg-surface-2 p-4">
          <h3 className="font-medium text-ink">Stay Updated</h3>
          <p className="mt-2 text-sm text-ink-2">
            We recommend checking for updates regularly to stay informed about new features and improvements. 
            Antimatter is actively developed with frequent updates.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <button 
              onClick={() => handleVersionChange(latestVersion)}
              className="rounded-md bg-primary px-3 py-1.5 text-sm text-white transition hover:bg-primary/90"
            >
              Mark as Read
            </button>
            <span className="text-xs text-ink-3">
              {currentVersion ? `Last viewed: ${currentVersion}` : 'Not yet viewed'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
import { usePluginRegistry } from './host';
import { PluginContributionBoundary } from './PluginContributionBoundary';

export function PluginSettingsSurface() {
  const { settings } = usePluginRegistry();
  if (settings.length === 0) return null;

  return <div className="mb-6 space-y-5">
    {settings.map(({ id, title, description, render: Panel }) => {
      const sectionId = `settings-detail-plugin-${id}`;
      return <section key={id} id={sectionId} aria-labelledby={`${sectionId}-heading`} className="space-y-3 border-t border-line pt-5">
        <div>
          <h3 id={`${sectionId}-heading`} className="text-sm font-medium text-ink">{title}</h3>
          {description && <p className="mt-1 text-xs leading-5 text-ink-3">{description}</p>}
        </div>
        <PluginContributionBoundary label={title} resetKey={Panel}><Panel /></PluginContributionBoundary>
      </section>;
    })}
  </div>;
}

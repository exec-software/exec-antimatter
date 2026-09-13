const BUNDLED_BEHOLDD_PORT = '6768';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

interface SourceDescriptor {
  id?: string;
  baseUrl: string;
  kind?: string;
}

/**
 * The server Antimatter ships on port 6768 is the CPU path. Calling that out in the picker is
 * important: large local models can take minutes to produce their first visible output, while a
 * separately configured GPU source may expose the very same model name.
 *
 * Older saved sources predate `kind`, so an absent kind is accepted for this one exact local
 * endpoint. An explicitly different kind is not relabelled just because it happens to use 6768.
 */
export function isBundledCpuSource(source: SourceDescriptor): boolean {
  // First-run discovery gives a listener Antimatter did not spawn this stable id. Its hardware
  // and lifecycle are unknown, even though it happens to occupy the bundled server's port.
  if (source.id === 'local-beholdd-external') return false;
  if (source.kind && source.kind !== 'beholdd') return false;

  try {
    const url = new URL(source.baseUrl);
    return LOOPBACK_HOSTS.has(url.hostname.toLowerCase()) && url.port === BUNDLED_BEHOLDD_PORT;
  } catch {
    return false;
  }
}

export const sourcePickerLabel = (source: SourceDescriptor & { name: string }): string =>
  isBundledCpuSource(source) ? `${source.name} — bundled CPU (slow)` : source.name;

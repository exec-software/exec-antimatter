export const ATOMA_HOST_FLAG = '--atoma-host';

export function atomaHostRequested(argv: readonly string[]): boolean {
  const separator = argv.indexOf('--');
  return (separator === -1 ? argv : argv.slice(0, separator)).includes(ATOMA_HOST_FLAG);
}

export function atomaHostStartupProblem(options: {
  namedInstance: boolean;
  remoteEnabled: boolean;
  secureKeyring: boolean;
}): string | null {
  if (options.namedInstance) return 'Run Atoma Host with the ordinary Antimatter profile. Named instances can share its chat store.';
  if (!options.remoteEnabled) return 'Enable Remote Workspaces in Antimatter and pair a device before starting Atoma Host.';
  if (!options.secureKeyring) return 'Atoma Host requires access to the secure operating-system keyring for this profile.';
  return null;
}

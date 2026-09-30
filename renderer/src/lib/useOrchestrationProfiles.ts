import { useCallback, useEffect, useState } from 'react';
import type { OrchestrationProfileInfo } from '../types';

/**
 * The orchestration profiles, and which one is chosen.
 *
 * Read once per mount rather than subscribed: profiles are files somebody edits occasionally, not
 * live state, and the selection is written by this hook so nothing else can change it behind us.
 * The main process owns the choice because dispatch can come from a schedule with no window open.
 */
export function useOrchestrationProfiles(): {
  profiles: OrchestrationProfileInfo[];
  profileId: string | null;
  selectProfile(id: string | null): Promise<void>;
  renameProfile(id: string, name: string): Promise<void>;
  setProfileMode(id: string, mode: 'single' | 'distributed' | null): Promise<void>;
} {
  const [profiles, setProfiles] = useState<OrchestrationProfileInfo[]>([]);
  const [profileId, setProfileId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void window.electronAPI
      .listProfiles()
      .then((result) => {
        if (!live) return;
        setProfiles(result.profiles);
        setProfileId(result.selectedId);
      })
      .catch((error) => console.error('[profiles] could not be read:', error));
    return () => {
      live = false;
    };
  }, []);

  const selectProfile = useCallback(async (id: string | null) => {
    // Optimistic: the picker has already closed, and a failure here is reported rather than left
    // as a control that silently did nothing.
    setProfileId(id);
    try {
      setProfileId(await window.electronAPI.selectProfile(id));
    } catch (error) {
      console.error('[profiles] could not select:', error);
    }
  }, []);

  // Both writes edit one field of one file, so the updated profile comes back and replaces
  // its own row rather than forcing a reload of the whole list.
  const replace = useCallback((updated: OrchestrationProfileInfo | null) => {
    if (!updated) return;
    setProfiles((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
  }, []);

  const renameProfile = useCallback(async (id: string, name: string) => {
    try {
      replace(await window.electronAPI.renameProfile(id, name));
    } catch (error) {
      console.error('[profiles] could not rename:', error);
    }
  }, [replace]);

  const setProfileMode = useCallback(async (id: string, mode: 'single' | 'distributed' | null) => {
    try {
      replace(await window.electronAPI.setProfileMode(id, mode));
    } catch (error) {
      console.error('[profiles] could not set mode:', error);
    }
  }, [replace]);

  return { profiles, profileId, selectProfile, renameProfile, setProfileMode };
}

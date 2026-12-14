import {
  LEGACY_WORKSPACE_BACKUP_CLIENT_KEY_ALIASES,
  normalizeWorkspaceBackupClientState,
  WORKSPACE_BACKUP_CLIENT_KEYS,
  type WorkspaceBackupClientState,
} from "../../shared/workspace-backup-client";

export const WORKSPACE_RESTORE_MARKER = "omb-pending-workspace-restore";

export function collectWorkspaceClientState(storage: Pick<Storage, "getItem"> = localStorage): WorkspaceBackupClientState {
  const result: WorkspaceBackupClientState = {};
  for (const key of WORKSPACE_BACKUP_CLIENT_KEYS) {
    const value = storage.getItem(key);
    if (value !== null) result[key] = value;
  }
  for (const [legacyKey, canonicalKey] of Object.entries(LEGACY_WORKSPACE_BACKUP_CLIENT_KEY_ALIASES)) {
    if (result[canonicalKey] !== undefined) continue;
    const value = storage.getItem(legacyKey);
    if (value !== null) result[canonicalKey] = value;
  }
  return result;
}

/** Replace only allowlisted keys; authentication and unrelated app state survive. */
export function applyWorkspaceClientState(value: unknown, storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = localStorage): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid backup browser state");
  const normalized = normalizeWorkspaceBackupClientState(value as Record<string, unknown>);
  if (!normalized) throw new Error("Invalid backup browser state");
  const original = collectWorkspaceClientState(storage);
  const legacyKeys = Object.keys(LEGACY_WORKSPACE_BACKUP_CLIENT_KEY_ALIASES);
  try {
    for (const key of WORKSPACE_BACKUP_CLIENT_KEYS) storage.removeItem(key);
    for (const key of legacyKeys) storage.removeItem(key);
    for (const key of WORKSPACE_BACKUP_CLIENT_KEYS) {
      if (normalized[key] !== undefined) storage.setItem(key, normalized[key]);
    }
  } catch (error) {
    for (const key of WORKSPACE_BACKUP_CLIENT_KEYS) storage.removeItem(key);
    for (const key of WORKSPACE_BACKUP_CLIENT_KEYS) {
      if (original[key] !== undefined) storage.setItem(key, original[key]);
    }
    throw error;
  }
}

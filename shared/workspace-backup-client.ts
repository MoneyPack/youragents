// Exact app-owned browser state that belongs in an encrypted full backup.
// Never include cookies, authentication tokens, connection caches or unknown keys.
export const WORKSPACE_BACKUP_CLIENT_KEYS = [
  "omb-drafts",
  "omb-draft-attachments",
  "omb-draft-send-ids",
  "omb-draft-channel-modes",
  "omb-skin",
  "omb-show-threads",
  "omb-show-run-card",
  "omb-send-key",
  "omb-color-user-bubbles",
  "omb-chat-width",
  "youragents.sidebarDensity",
  "youragents.sidebarToolsLayout",
  "youragents.sidebarCollapsedSections.v1",
  "youragents.sidebarSectionOrder.v1",
  "omb-analytics-opt-out",
  "youragents.remote-voice.v1",
] as const;

export type WorkspaceBackupClientKey = (typeof WORKSPACE_BACKUP_CLIENT_KEYS)[number];
export type WorkspaceBackupClientState = Partial<Record<WorkspaceBackupClientKey, string>>;

export const LEGACY_WORKSPACE_BACKUP_CLIENT_KEY_ALIASES: Readonly<Record<string, WorkspaceBackupClientKey>> = {
  "youragents.localdebarDensity": "youragents.sidebarDensity",
  "youragents.localdebarToolsLayout": "youragents.sidebarToolsLayout",
  "youragents.localdebarCollapsedSections.v1": "youragents.sidebarCollapsedSections.v1",
  "youragents.localdebarSectionOrder.v1": "youragents.sidebarSectionOrder.v1",
};

const CANONICAL_KEYS: ReadonlySet<string> = new Set(WORKSPACE_BACKUP_CLIENT_KEYS);

export function canonicalWorkspaceBackupClientKey(key: string): WorkspaceBackupClientKey | null {
  if (CANONICAL_KEYS.has(key)) return key as WorkspaceBackupClientKey;
  return Object.hasOwn(LEGACY_WORKSPACE_BACKUP_CLIENT_KEY_ALIASES, key)
    ? LEGACY_WORKSPACE_BACKUP_CLIENT_KEY_ALIASES[key]!
    : null;
}

export function normalizeWorkspaceBackupClientState(raw: Record<string, unknown>): WorkspaceBackupClientState | null {
  const out: WorkspaceBackupClientState = {};
  for (const [key, entry] of Object.entries(raw)) {
    const canonical = canonicalWorkspaceBackupClientKey(key);
    if (!canonical || typeof entry !== "string") return null;
    if (canonical === key || out[canonical] === undefined) out[canonical] = entry;
  }
  return out;
}

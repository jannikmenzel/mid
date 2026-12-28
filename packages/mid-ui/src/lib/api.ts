import { invoke } from "@tauri-apps/api/core";

export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return JSON.stringify(e);
}

export interface CoreSettings {
  language: string;
  check_updates: boolean;
  onboarded: boolean;
}

export interface McpAccess {
  read_only: boolean;
  [option: string]: boolean;
}

export interface McpSetup {
  server_path: string;
  server_exists: boolean;
  claude_code_command: string;
  desktop_config_path: string | null;
  desktop_configured: boolean;
  desktop_snippet: string;
}

export type SyncMode = "auto" | "keep_local" | "keep_remote";
export type SyncOutcome = "up_to_date" | "uploaded" | "downloaded" | "conflict";

export interface Biometrics {
  available: boolean;
  enabled: boolean;
}

export interface SyncInfo {
  url: string;
  user: string;
  has_password: boolean;
  configured: boolean;
  has_passphrase: boolean;
  needs_passphrase: boolean;
  synced_at: string | null;
}

export interface SyncInput {
  url: string;
  user: string;
  password: string | null;
  passphrase: string | null;
}

export interface SyncReport {
  outcome: SyncOutcome;
  info: SyncInfo;
}

export interface Release {
  version: string;
  notes: { title: string; items: string[] }[];
}

export interface UpdateStatus {
  current: string;
  available: Release | null;
  restarts: boolean;
}

export const api = {
  getSettings: () => invoke<CoreSettings>("get_settings"),
  saveSettings: (settings: CoreSettings) => invoke<CoreSettings>("save_settings", { settings }),

  syncSettings: () => invoke<SyncInfo>("sync_settings"),
  saveSyncSettings: (input: SyncInput) => invoke<SyncInfo>("save_sync_settings", { input }),
  syncNow: (mode: SyncMode) => invoke<SyncReport>("sync_now", { mode }),

  pinEnabled: () => invoke<boolean>("pin_enabled"),
  setPin: (current: string | null, pin: string | null) => invoke<boolean>("set_pin", { current, pin }),
  unlock: (pin: string) => invoke<boolean>("unlock", { pin }),
  pinCooldown: () => invoke<number | null>("pin_cooldown"),
  biometricsStatus: () => invoke<Biometrics>("biometrics_status"),
  setBiometrics: (enabled: boolean) => invoke<boolean>("set_biometrics", { enabled }),
  unlockBiometrics: () => invoke<boolean>("unlock_biometrics"),

  updateStatus: () => invoke<UpdateStatus>("update_status"),
  checkUpdate: () => invoke<Release | null>("check_update"),
  installUpdate: () => invoke<void>("install_update"),

  getMcpAccess: () => invoke<McpAccess>("get_mcp_access"),
  saveMcpAccess: (access: McpAccess) => invoke<McpAccess>("save_mcp_access", { access }),
  mcpSetup: () => invoke<McpSetup | null>("mcp_setup"),
  mcpInstallClaudeDesktop: () => invoke<void>("mcp_install_claude_desktop"),
};

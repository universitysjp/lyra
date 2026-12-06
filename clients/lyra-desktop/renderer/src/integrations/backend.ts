/** Bridge to the Electron main process that manages the optional local Docker backend. */

export type LocalBackendState = 'stopped' | 'starting' | 'running' | 'error';

export interface LocalBackendStatus {
  state: LocalBackendState;
  enabled: boolean;
  keepRunning: boolean;
  hasContainers: boolean;
  port: number;
  gatewayUrl: string | null;
  message: string | null;
  error: string | null;
  desktopVersion: string;
  backendImageTag: string;
}

export interface LyraDesktopBackend {
  status(): Promise<LocalBackendStatus>;
  start(): Promise<LocalBackendStatus>;
  stop(): Promise<LocalBackendStatus>;
  setEnabled(enabled: boolean): Promise<LocalBackendStatus>;
  setKeepRunning(keepRunning: boolean): Promise<LocalBackendStatus>;
  onStatus(listener: (status: LocalBackendStatus) => void): () => void;
}

/** The Electron bridge; absent when the renderer is opened in a browser. */
export const backendBridge = (): LyraDesktopBackend | null => window.lyraDesktop?.backend ?? null;

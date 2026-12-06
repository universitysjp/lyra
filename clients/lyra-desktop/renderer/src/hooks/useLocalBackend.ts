import { useCallback, useEffect, useMemo, useState } from 'react';

import { backendBridge } from '../integrations/backend';

import type { LocalBackendStatus } from '../integrations/backend';

export interface LocalBackendController {
  available: boolean;
  status: LocalBackendStatus | null;
  pending: boolean;
  error: string | null;
  start(): Promise<void>;
  stop(): Promise<void>;
  setEnabled(enabled: boolean): Promise<void>;
  setKeepRunning(keepRunning: boolean): Promise<void>;
}

/** Mirrors the Electron main-process backend state and forwards start/stop actions. */
const useLocalBackend = (): LocalBackendController => {
  const bridge = useMemo(() => backendBridge(), []);

  const [status, setStatus] = useState<LocalBackendStatus | null>(null);
  const [pending, setPending] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge) {
      return;
    }

    let active = true;
    const unsubscribe = bridge.onStatus((next) => {
      if (active) {
        setStatus(next);
      }
    });

    void bridge
      .status()
      .then((next) => {
        if (active) {
          setStatus(next);
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(caught instanceof Error ? caught.message : 'Could not read the backend status.');
        }
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [bridge]);

  const run = useCallback(async (action: () => Promise<LocalBackendStatus>): Promise<void> => {
    setPending(true);
    setError(null);

    try {
      setStatus(await action());
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'The backend action failed.');
    } finally {
      setPending(false);
    }
  }, []);

  const start = useCallback(async (): Promise<void> => {
    if (bridge) {
      await run(() => bridge.start());
    }
  }, [bridge, run]);

  const stop = useCallback(async (): Promise<void> => {
    if (bridge) {
      await run(() => bridge.stop());
    }
  }, [bridge, run]);

  const setEnabled = useCallback(
    async (enabled: boolean): Promise<void> => {
      if (bridge) {
        await run(() => bridge.setEnabled(enabled));
      }
    },
    [bridge, run],
  );

  const setKeepRunning = useCallback(
    async (keepRunning: boolean): Promise<void> => {
      if (bridge) {
        await run(() => bridge.setKeepRunning(keepRunning));
      }
    },
    [bridge, run],
  );

  return {
    available: Boolean(bridge),
    status,
    pending,
    error,
    start,
    stop,
    setEnabled,
    setKeepRunning,
  };
};

export default useLocalBackend;

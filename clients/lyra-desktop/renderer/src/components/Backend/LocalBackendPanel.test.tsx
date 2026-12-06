import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import LocalBackendPanel from './LocalBackendPanel';

import type { LocalBackendStatus } from '../../integrations/backend';

const stopped: LocalBackendStatus = {
  state: 'stopped',
  enabled: false,
  keepRunning: false,
  port: 47822,
  gatewayUrl: null,
  message: null,
  error: null,
};

const running: LocalBackendStatus = {
  ...stopped,
  state: 'running',
  gatewayUrl: 'http://127.0.0.1:47822',
};

describe('LocalBackendPanel', () => {
  afterEach(() => {
    delete window.lyraDesktop;
  });

  it('starts the Docker stack and reports the gateway', async () => {
    const start = vi.fn(async () => running);

    window.lyraDesktop = {
      backend: {
        status: async () => stopped,
        start,
        stop: async () => stopped,
        setEnabled: async () => stopped,
        setKeepRunning: async () => stopped,
        onStatus: () => () => undefined,
      },
    };

    render(<LocalBackendPanel />);

    expect(await screen.findByText('Stopped')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Start backend' }));

    expect(start).toHaveBeenCalledOnce();
    expect(await screen.findByText('Running')).toBeInTheDocument();
    expect(screen.getByText(/http:\/\/127\.0\.0\.1:47822/)).toBeInTheDocument();
  });

  it('stops a running backend', async () => {
    const stop = vi.fn(async () => stopped);

    window.lyraDesktop = {
      backend: {
        status: async () => running,
        start: async () => running,
        stop,
        setEnabled: async () => running,
        setKeepRunning: async () => running,
        onStatus: () => () => undefined,
      },
    };

    render(<LocalBackendPanel />);

    expect(await screen.findByText('Running')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Stop backend' }));

    expect(stop).toHaveBeenCalledOnce();
    expect(await screen.findByText('Stopped')).toBeInTheDocument();
  });

  it('does not render outside Electron', () => {
    render(<LocalBackendPanel />);

    expect(screen.queryByText('Local backend')).not.toBeInTheDocument();
  });
});

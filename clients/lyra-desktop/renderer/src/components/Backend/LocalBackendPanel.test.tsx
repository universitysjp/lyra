import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import LocalBackendPanel from './LocalBackendPanel';

import type { LocalBackendStatus } from '../../integrations/backend';

const stopped: LocalBackendStatus = {
  state: 'stopped',
  enabled: false,
  keepRunning: false,
  hasContainers: false,
  port: 47822,
  gatewayUrl: null,
  message: null,
  error: null,
  desktopVersion: '0.1.0',
  backendImageTag: 'dev',
};

const running: LocalBackendStatus = {
  ...stopped,
  state: 'running',
  hasContainers: true,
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
    expect(screen.getByText('Desktop version')).toBeInTheDocument();
    expect(screen.getByText('0.1.0')).toBeInTheDocument();
    expect(screen.getByText('Backend image')).toBeInTheDocument();
    expect(screen.getByText('dev')).toBeInTheDocument();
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

  it('offers cleanup when a partial start left containers', async () => {
    const stop = vi.fn(async () => stopped);
    const partial: LocalBackendStatus = {
      ...stopped,
      state: 'error',
      hasContainers: true,
      error: 'The backend did not become ready in time.',
    };

    window.lyraDesktop = {
      backend: {
        status: async () => partial,
        start: async () => partial,
        stop,
        setEnabled: async () => partial,
        setKeepRunning: async () => partial,
        onStatus: () => () => undefined,
      },
    };

    render(<LocalBackendPanel />);

    expect(await screen.findByText('Needs attention')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Stop backend' }));

    expect(stop).toHaveBeenCalledOnce();
  });

  it('does not render outside Electron', () => {
    render(<LocalBackendPanel />);

    expect(screen.queryByText('Local backend')).not.toBeInTheDocument();
    expect(screen.queryByText('Desktop version')).not.toBeInTheDocument();
    expect(screen.queryByText('Backend image')).not.toBeInTheDocument();
  });
});

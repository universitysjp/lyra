import Banner from '../Feedback/Banner';

import useLocalBackend from '../../hooks/useLocalBackend';

import type { LocalBackendState } from '../../integrations/backend';

const STATE_LABEL: Record<LocalBackendState, string> = {
  stopped: 'Stopped',
  starting: 'Starting',
  running: 'Running',
  error: 'Needs attention',
};

/**
 * Starts and stops the optional all-in-one local backend stack. The real service topology
 * runs in Docker, so the renderer only ever talks to the gateway over loopback.
 */
const LocalBackendPanel: React.FC = () => {
  const { available, status, pending, error, start, stop, setEnabled, setKeepRunning } =
    useLocalBackend();

  if (!available) {
    return null;
  }

  const state = status?.state ?? 'stopped';
  const running = state === 'running';
  const starting = state === 'starting';
  const busy = pending || starting;

  return (
    <section className='settings-panel desktop-backend' aria-busy={busy}>
      <div className='settings-state'>
        <div className='flex flex-column flex-gap-small'>
          <span className={running ? 'status-pill connected' : 'status-pill'}>
            {status ? STATE_LABEL[state] : 'Checking'}
          </span>
          <strong>Local backend</strong>
          <span className='muted small'>
            Run Identity, Catalog, RAG, the enrichment worker and their databases in Docker on this
            computer.
          </span>
        </div>

        <button
          type='button'
          className={running ? 'btn btn-ghost' : 'btn btn-primary'}
          onClick={() => void (running ? stop() : start())}
          disabled={busy}
        >
          {running ? 'Stop backend' : starting ? 'Starting…' : 'Start backend'}
        </button>
      </div>

      <Banner message={error ?? status?.error ?? null} />

      {status?.message && state !== 'running' && <p className='muted small'>{status.message}</p>}

      {running && status?.gatewayUrl && (
        <p className='muted small'>
          Gateway {status.gatewayUrl}. The local backend has its own accounts, so sign in again
          after switching to it.
        </p>
      )}

      <div className='backend-options'>
        <label>
          <input
            type='checkbox'
            checked={status?.enabled ?? false}
            disabled={pending}
            onChange={(event) => void setEnabled(event.target.checked)}
          />
          Start when Lyra opens
        </label>
        <label>
          <input
            type='checkbox'
            checked={status?.keepRunning ?? false}
            disabled={pending}
            onChange={(event) => void setKeepRunning(event.target.checked)}
          />
          Keep running after Lyra quits
        </label>
      </div>

      <p className='muted small'>
        Docker Desktop must be running. Images are pulled on first start and match this app's
        version. Your existing library is kept in Docker volumes.
      </p>
    </section>
  );
};

export default LocalBackendPanel;

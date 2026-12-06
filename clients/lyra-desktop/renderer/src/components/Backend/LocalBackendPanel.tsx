import Banner from '../Feedback/Banner';

import useLocalBackend from '../../hooks/useLocalBackend';

import type { LocalBackendState } from '../../integrations/backend';

const STATE_LABEL: Record<LocalBackendState, string> = {
  stopped: 'Stopped',
  starting: 'Starting',
  running: 'Running',
  error: 'Needs attention',
};

interface IProps {
  /** Smaller form used on the login screen, before Settings is reachable. */
  compact?: boolean;
}

/**
 * Starts and stops the optional all-in-one local backend stack. The real service topology
 * runs in Docker, so the renderer only ever talks to the gateway over loopback.
 */
const LocalBackendPanel: React.FC<IProps> = ({ compact = false }) => {
  const { available, status, pending, error, start, stop, setEnabled, setKeepRunning } =
    useLocalBackend();

  if (!available) {
    return null;
  }

  const state = status?.state ?? 'stopped';
  const running = state === 'running';
  const starting = state === 'starting';
  const canStop = running || Boolean(status?.hasContainers);
  const busy = pending || starting;

  return (
    <section
      className={
        compact ? 'settings-panel desktop-backend compact' : 'settings-panel desktop-backend'
      }
      aria-busy={busy}
    >
      <div className='settings-state'>
        <div className='flex flex-column flex-gap-small'>
          <span className={running ? 'status-pill connected' : 'status-pill'}>
            {status ? STATE_LABEL[state] : 'Checking'}
          </span>
          <strong>Local backend</strong>
          <span className='muted small'>
            {compact
              ? 'Start the Lyra backend in Docker before signing in.'
              : 'Run Identity, Catalog, RAG, the enrichment worker and their databases in Docker on this computer.'}
          </span>
        </div>

        <div className='settings-actions'>
          {!running && (
            <button
              type='button'
              className='btn btn-primary'
              onClick={() => void start()}
              disabled={busy}
            >
              {starting ? 'Starting…' : 'Start backend'}
            </button>
          )}
          {canStop && !starting && (
            <button
              type='button'
              className='btn btn-ghost'
              onClick={() => void stop()}
              disabled={pending}
            >
              Stop backend
            </button>
          )}
        </div>
      </div>

      <Banner message={error ?? status?.error ?? null} />

      {status?.message && state !== 'running' && <p className='muted small'>{status.message}</p>}

      {running && status?.gatewayUrl && (
        <p className='muted small'>
          Gateway {status.gatewayUrl}. The local backend has its own accounts, so sign in again
          after switching to it.
        </p>
      )}

      {!compact && (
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
      )}

      {!compact && (
        <dl className='backend-versions'>
          <div>
            <dt className='muted small'>Desktop version</dt>
            <dd className='small'>{status?.desktopVersion ?? 'Checking'}</dd>
          </div>
          <div>
            <dt className='muted small'>Backend image</dt>
            <dd className='small'>{status?.backendImageTag ?? 'Checking'}</dd>
          </div>
        </dl>
      )}

      {!compact && (
        <p className='muted small'>
          Docker Desktop must be running. A source checkout builds the images on first start; a
          packaged app pulls images matching its version. Your library stays in Docker volumes.
        </p>
      )}
    </section>
  );
};

export default LocalBackendPanel;

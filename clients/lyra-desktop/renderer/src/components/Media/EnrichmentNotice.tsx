import { useEffect, useState } from 'react';

import useLibrary from '../../hooks/useLibrary';

const AUTO_DISMISS_MS = 8_000;

/** Live enrichment progress and a completion toast for the latest imported batch. */
const EnrichmentNotice: React.FC = () => {
  const { enrichment } = useLibrary();
  const [dismissed, setDismissed] = useState<boolean>(false);

  // Starting or finishing a batch should surface the toast again even after dismissal.
  useEffect(() => {
    setDismissed(false);
  }, [enrichment?.active, enrichment?.finishedAt]);

  useEffect(() => {
    if (!enrichment || enrichment.active) {
      return;
    }

    const timer = window.setTimeout(() => setDismissed(true), AUTO_DISMISS_MS);

    return () => window.clearTimeout(timer);
  }, [enrichment]);

  if (!enrichment || dismissed) {
    return null;
  }

  const remaining = Math.max(0, enrichment.total - enrichment.enriched);

  if (enrichment.active) {
    return (
      <div className='enrichment-notice' role='status' aria-live='polite'>
        <span className='spinner' aria-hidden='true' />
        <div>
          <strong>Enriching your library</strong>
          <span>
            {enrichment.enriched} of {enrichment.total}{' '}
            {enrichment.total === 1 ? 'track' : 'tracks'} ready
          </span>
        </div>
        <button
          type='button'
          className='icon-btn'
          onClick={() => setDismissed(true)}
          aria-label='Dismiss enrichment status'
        >
          <span className='material-symbols-outlined' aria-hidden='true'>
            close
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className='enrichment-notice enrichment-notice-done' role='status' aria-live='polite'>
      <span className='material-symbols-outlined' aria-hidden='true'>
        {enrichment.timedOut ? 'schedule' : 'check_circle'}
      </span>
      <div>
        <strong>
          {enrichment.timedOut ? 'Enrichment is taking longer' : 'Enrichment complete'}
        </strong>
        <span>
          {enrichment.timedOut
            ? `${enrichment.enriched} of ${enrichment.total} ready; ${remaining} still processing.`
            : `${enrichment.total} ${enrichment.total === 1 ? 'track is' : 'tracks are'} ready to play.`}
        </span>
      </div>
      <button
        type='button'
        className='icon-btn'
        onClick={() => setDismissed(true)}
        aria-label='Dismiss enrichment status'
      >
        <span className='material-symbols-outlined' aria-hidden='true'>
          close
        </span>
      </button>
    </div>
  );
};

export default EnrichmentNotice;

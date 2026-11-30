import { describe, expect, it } from 'vite-plus/test';

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import EnrichmentNotice from '../components/Media/EnrichmentNotice';
import useLibrary from '../hooks/useLibrary';
import { DEMO_EMAIL, DEMO_PASSWORD, createFakeBackend } from '../test/fakeBackend';
import { loginSession, renderWithProviders } from '../test/render';

const Probe: React.FC = () => {
  const { importTracks, enrichment } = useLibrary();

  return (
    <div>
      <span data-testid='status'>
        {enrichment
          ? `${String(enrichment.active)}:${enrichment.enriched}/${enrichment.total}`
          : 'none'}
      </span>
      <button
        type='button'
        onClick={() =>
          void importTracks([
            {
              localTrackId: 'local-1',
              title: 'One',
              artist: 'Artist',
              album: 'Album',
              durationSeconds: 120,
            },
          ])
        }
      >
        import
      </button>
      <EnrichmentNotice />
    </div>
  );
};

describe('LibraryProvider enrichment status', () => {
  it('shows progress and a completion toast after an import', async () => {
    const backend = createFakeBackend();
    const session = await loginSession(backend, DEMO_EMAIL, DEMO_PASSWORD);

    renderWithProviders(<Probe />, { session, backend });

    await userEvent.click(screen.getByRole('button', { name: 'import' }));

    expect(await screen.findByText('Enriching your library')).toBeInTheDocument();
    expect(screen.getByTestId('status')).toHaveTextContent('true:0/1');

    backend.tracks.forEach((track) => {
      track.isEnriched = true;
    });
    backend.emitEnrichment('local-1');

    expect(
      await screen.findByText('Enrichment complete', {}, { timeout: 3_000 }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('status')).toHaveTextContent('false:1/1');
  });
});

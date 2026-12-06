import { describe, expect, it } from 'vite-plus/test';

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { DEMO_EMAIL, DEMO_PASSWORD, createFakeBackend, seedTracks } from '../test/fakeBackend';
import { loginSession, renderApp } from '../test/render';

const countRequests = (backend: ReturnType<typeof createFakeBackend>, prefix: string): number =>
  backend.requests.filter((request) => request.startsWith(prefix)).length;

describe('library tab refresh', () => {
  it('re-fetches the library page when the Library tab is entered again', async () => {
    const backend = createFakeBackend({ tracks: seedTracks });
    const session = await loginSession(backend, DEMO_EMAIL, DEMO_PASSWORD);
    const listPrefix = 'GET /api/catalog/tracks?page=1&pageSize=50';

    renderApp({ route: '/library', backend, session });

    await screen.findByRole('heading', { name: 'Your library' });
    await waitFor(() => expect(countRequests(backend, listPrefix)).toBeGreaterThan(0));
    const initial = countRequests(backend, listPrefix);

    await userEvent.click(screen.getByRole('link', { name: 'Albums' }));
    await screen.findByRole('heading', { name: 'Albums' });
    await userEvent.click(screen.getByRole('link', { name: 'Library' }));
    await screen.findByRole('heading', { name: 'Your library' });

    await waitFor(() => expect(countRequests(backend, listPrefix)).toBeGreaterThan(initial));
  });

  it('re-fetches the album projection when the Albums tab is entered again', async () => {
    const backend = createFakeBackend({ tracks: seedTracks });
    const session = await loginSession(backend, DEMO_EMAIL, DEMO_PASSWORD);
    const albumsPrefix = 'GET /api/catalog/tracks?page=1&pageSize=200';

    renderApp({ route: '/albums', backend, session });

    await screen.findByRole('heading', { name: 'Albums' });
    await waitFor(() => expect(countRequests(backend, albumsPrefix)).toBeGreaterThan(0));
    const initial = countRequests(backend, albumsPrefix);

    await userEvent.click(screen.getByRole('link', { name: 'Library' }));
    await screen.findByRole('heading', { name: 'Your library' });
    await userEvent.click(screen.getByRole('link', { name: 'Albums' }));
    await screen.findByRole('heading', { name: 'Albums' });

    await waitFor(() => expect(countRequests(backend, albumsPrefix)).toBeGreaterThan(initial));
  });
});

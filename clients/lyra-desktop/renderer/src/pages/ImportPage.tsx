import { useState } from 'react';
import { Link } from 'react-router-dom';

import ImportPanel from '../components/Import/ImportPanel';
import YouTubeImportPanel from '../components/Import/YouTubeImportPanel';

/** Import local audio or YouTube Music into the library. */
const ImportPage: React.FC = () => {
  const [tab, setTab] = useState<'local' | 'youtube'>('local');

  return (
    <div className='page import-page no-select'>
      <header className='page-head'>
        <div>
          <h1 className='page-title'>Add music</h1>
          <p className='page-sub'>Import local files or link YouTube Music into Lyra.</p>
        </div>
        <Link to='/library' className='btn btn-ghost'>
          <span className='material-symbols-outlined' aria-hidden='true'>
            library_music
          </span>
          Back to library
        </Link>
      </header>

      <div className='import-tabs' role='tablist'>
        <button
          type='button'
          className={tab === 'local' ? 'import-tab active' : 'import-tab'}
          role='tab'
          aria-selected={tab === 'local'}
          onClick={() => setTab('local')}
        >
          Local files
        </button>
        <button
          type='button'
          className={tab === 'youtube' ? 'import-tab active' : 'import-tab'}
          role='tab'
          aria-selected={tab === 'youtube'}
          onClick={() => setTab('youtube')}
        >
          YouTube Music
        </button>
      </div>

      <div className='import-layout'>
        <div className='import-main'>
          {tab === 'local' ? <ImportPanel /> : <YouTubeImportPanel />}
        </div>

        <aside className='import-aside'>
          <section className='aside-card'>
            <h3>Your files stay here</h3>
            <p>
              Local audio never leaves this device. YouTube Music playback is resolved on this
              device too; Lyra stores only metadata and lyrics.
            </p>
          </section>

          <section className='aside-card'>
            <h3>Same Lyra AI pipeline</h3>
            <p>
              Local and YouTube Music imports run through the same enrichment and playlist
              generation pipeline.
            </p>
          </section>

          <section className='aside-card'>
            <h3>Good tags, better matches</h3>
            <p>
              Title, artist and album help Lyra find the right lyrics and artwork. Files without
              tags still import using their file name.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
};

export default ImportPage;

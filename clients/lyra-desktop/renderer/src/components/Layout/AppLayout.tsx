import { Outlet } from 'react-router-dom';

import Sidebar from './Sidebar';
import EnrichmentNotice from '../Media/EnrichmentNotice';
import Player from '../Player/Player';
import StreamingNotice from '../Media/StreamingNotice';
import TopBar from '../TopBar/TopBar';

const AppLayout: React.FC = () => (
  <div className='shell'>
    <Sidebar />

    <div className='shell-main'>
      <TopBar />
      <main className='page-scroll'>
        <Outlet />
      </main>
      <StreamingNotice />
      <EnrichmentNotice />
      <Player />
    </div>
  </div>
);

export default AppLayout;

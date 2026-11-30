import { useStreamingState, dismissStream } from '../../utils/streamingState';

/** Global feedback while a YouTube Music stream URL is being resolved. */
const StreamingNotice: React.FC = () => {
  const state = useStreamingState();

  if (!state) {
    return null;
  }

  if (state.error) {
    return (
      <div className='streaming-notice streaming-notice-error' role='alert'>
        <span>{state.error}</span>
        <button type='button' className='icon-btn' onClick={dismissStream} aria-label='Dismiss'>
          <span className='material-symbols-outlined' aria-hidden='true'>
            close
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className='streaming-notice' role='status' aria-live='polite'>
      <span className='spinner' aria-hidden='true' />
      <span>Starting stream · {state.title}</span>
    </div>
  );
};

export default StreamingNotice;

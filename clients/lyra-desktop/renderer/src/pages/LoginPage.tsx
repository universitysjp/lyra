import { useState } from 'react';

import { Navigate, useNavigate } from 'react-router-dom';

import Banner from '../components/Feedback/Banner';
import LocalBackendPanel from '../components/Backend/LocalBackendPanel';

import useAuth from '../hooks/useAuth';

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Sign in or create an account. */
const LoginPage: React.FC = () => {
  const { status, login, register, busy, error, validationIssues, dismissError } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [localEmailError, setLocalEmailError] = useState<string | null>(null);
  const [localPasswordErrors, setLocalPasswordErrors] = useState<string[]>([]);

  if (status === 'authenticated') {
    return <Navigate to='/library' replace />;
  }

  const backendEmailError = validationIssues.find((issue) => issue.field === 'email')?.message;
  const backendPasswordErrors = validationIssues
    .filter((issue) => issue.field === 'password')
    .map((issue) => issue.message);
  const backendGeneralError = validationIssues.find((issue) => issue.field === 'general')?.message;
  const emailError = localEmailError ?? backendEmailError ?? null;
  const passwordErrors =
    localPasswordErrors.length > 0 ? localPasswordErrors : backendPasswordErrors;
  const bannerMessage =
    localError ?? backendGeneralError ?? (emailError || passwordErrors.length > 0 ? null : error);

  const clearErrors = (): void => {
    setLocalError(null);
    setLocalEmailError(null);
    setLocalPasswordErrors([]);
    dismissError();
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    clearErrors();

    if (!EMAIL_PATTERN.test(email.trim())) {
      setLocalEmailError('Enter a valid email address.');

      return;
    }

    if (mode === 'register') {
      const problems: string[] = [];

      if (password.length < 8) {
        problems.push('Use at least 8 characters.');
      }

      if (!/[A-Z]/.test(password)) {
        problems.push('Add at least one uppercase letter.');
      }

      if (!/[a-z]/.test(password)) {
        problems.push('Add at least one lowercase letter.');
      }

      if (!/[0-9]/.test(password)) {
        problems.push('Add at least one number.');
      }

      if (problems.length > 0) {
        setLocalPasswordErrors(problems);

        return;
      }
    } else if (password.length === 0) {
      setLocalPasswordErrors(['Enter your password.']);

      return;
    }

    const ok =
      mode === 'login'
        ? await login(email.trim(), password)
        : await register(email.trim(), password);

    if (ok) {
      navigate('/library', { replace: true });
    }
  };

  return (
    <main className='auth-shell'>
      <section className='auth-aside'>
        <div className='auth-brand'>
          <span className='auth-mark'>
            <span className='material-symbols-outlined' aria-hidden='true'>
              graphic_eq
            </span>
          </span>
          <span className='auth-brand-name'>Lyra</span>
        </div>

        <div className='auth-statement'>
          <h1>
            Your music.
            <br />
            <em>Your room.</em>
          </h1>
          <p>
            A private player for the songs already on your device. No uploads, no noise — just the
            collection you built.
          </p>

          <div className='auth-points'>
            <span className='auth-point'>
              <span className='material-symbols-outlined' aria-hidden='true'>
                lock
              </span>
              Audio stays local
            </span>
            <span className='auth-point'>
              <span className='material-symbols-outlined' aria-hidden='true'>
                lyrics
              </span>
              Lyrics that follow the song
            </span>
            <span className='auth-point'>
              <span className='material-symbols-outlined' aria-hidden='true'>
                auto_awesome
              </span>
              Playlists from your library
            </span>
          </div>
        </div>

        <span className='muted small'>Private by design.</span>
      </section>

      <section className='auth-panel'>
        <div className='auth-card'>
          <div>
            <h2>{mode === 'login' ? 'Welcome back' : 'Start your library'}</h2>
            <p className='muted'>
              {mode === 'login'
                ? 'Sign in to pick up where you left off.'
                : 'Create an account for your own local collection.'}
            </p>
          </div>

          <div className='auth-tabs' role='tablist' aria-label='Account'>
            <button
              type='button'
              role='tab'
              aria-selected={mode === 'login'}
              className={mode === 'login' ? 'tab active' : 'tab'}
              onClick={() => {
                setMode('login');
                clearErrors();
              }}
            >
              Sign in
            </button>
            <button
              type='button'
              role='tab'
              aria-selected={mode === 'register'}
              className={mode === 'register' ? 'tab active' : 'tab'}
              onClick={() => {
                setMode('register');
                clearErrors();
              }}
            >
              Create account
            </button>
          </div>

          <form className='auth-form' noValidate onSubmit={(event) => void submit(event)}>
            <label className={emailError ? 'field field-invalid' : 'field'}>
              <span>Email</span>
              <input
                type='email'
                name='email'
                autoComplete='username'
                value={email}
                placeholder='you@example.com'
                aria-label='Email'
                aria-invalid={emailError ? true : undefined}
                aria-describedby={emailError ? 'auth-email-error' : undefined}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setLocalEmailError(null);

                  if (backendEmailError) {
                    dismissError();
                  }
                }}
              />
              {emailError && (
                <span id='auth-email-error' className='field-error' role='alert'>
                  {emailError}
                </span>
              )}
            </label>

            <label className={passwordErrors.length > 0 ? 'field field-invalid' : 'field'}>
              <span>Password</span>
              <input
                type='password'
                name='password'
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
                aria-label='Password'
                aria-invalid={passwordErrors.length > 0 ? true : undefined}
                aria-describedby={
                  passwordErrors.length > 0 ? 'auth-password-error' : 'auth-password-hint'
                }
                onChange={(event) => {
                  setPassword(event.target.value);
                  setLocalPasswordErrors([]);

                  if (backendPasswordErrors.length > 0) {
                    dismissError();
                  }
                }}
              />
              {mode === 'register' && passwordErrors.length === 0 && (
                <span id='auth-password-hint' className='auth-hint'>
                  8+ characters · one uppercase · one lowercase · one number
                </span>
              )}
              {passwordErrors.length > 0 && (
                <ul id='auth-password-error' className='field-error-list' role='alert'>
                  {passwordErrors.map((problem, index) => (
                    <li key={`${problem}-${index}`}>{problem}</li>
                  ))}
                </ul>
              )}
            </label>

            <Banner message={bannerMessage} onDismiss={clearErrors} />

            <button type='submit' className='btn btn-primary auth-submit' disabled={busy}>
              <span className='material-symbols-outlined' aria-hidden='true'>
                {busy ? 'hourglass_top' : mode === 'login' ? 'login' : 'person_add'}
              </span>
              {busy ? 'One moment…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
          </form>

          <p className='auth-foot'>
            {mode === 'login'
              ? 'New here? Create an account with the tab above.'
              : 'Your library is private to this account.'}
          </p>

          <LocalBackendPanel compact />
        </div>
      </section>
    </main>
  );
};

export default LoginPage;

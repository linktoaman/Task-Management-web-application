import { useState } from 'react';

import SignIn from './features/auth/SignIn.jsx';
import useSession from './features/auth/useSession.js';
import TaskWorkspace from './features/tasks/TaskWorkspace.jsx';

export default function App() {
  const [dark, setDark] = useState(false);
  const { session, loseSession, handleSignOut, retrySession } = useSession();
  const signedIn = session.kind === 'signed-in';

  return (
    <div className="taskbook" data-theme={dark ? 'dark' : 'light'}>
      <a className="skip-link button" href="#main-content">Skip to content</a>
      <header className="site-header">
        <div className="shell header-inner">
          <a className="brand" href="/">Taskbook</a>
          <nav className="site-nav" aria-label="Main navigation">
            {signedIn && <a className="button" href="#my-tasks">My tasks</a>}
            <button className="button" type="button" aria-pressed={dark}
              onClick={() => setDark((value) => !value)}>
              Dark mode
            </button>
            {signedIn && (
              <button className="button" type="button" onClick={handleSignOut}>Sign out</button>
            )}
          </nav>
        </div>
      </header>
      <main id="main-content" className="shell main-content" tabIndex={-1}>
        {session.kind === 'signed-out' && <SignIn />}
        {signedIn && <TaskWorkspace key={session.accountId} onSessionLost={loseSession} />}
        {session.kind === 'checking' && <p className="message" role="status">Loading your tasks…</p>}
        {session.kind === 'signing-out' && <p className="message" role="status">Signing out…</p>}
        {session.kind === 'check-error' && (
          <section className="message" aria-labelledby="session-error-title">
            <h1 id="session-error-title" role="alert">We couldn’t verify your session</h1>
            <button className="button" type="button" onClick={retrySession}>Retry loading</button>
          </section>
        )}
        {session.kind === 'sign-out-error' && (
          <section className="message" aria-labelledby="sign-out-error-title">
            <h1 id="sign-out-error-title" role="alert">We couldn’t sign you out</h1>
            <button className="button" type="button" onClick={handleSignOut}>Retry sign out</button>
          </section>
        )}
      </main>
      <footer className="site-footer">
        <div className="shell">Taskbook <span aria-hidden="true">·</span> Private workspace</div>
      </footer>
    </div>
  );
}

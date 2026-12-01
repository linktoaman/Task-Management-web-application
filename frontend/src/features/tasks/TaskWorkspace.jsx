import { useEffect, useState } from 'react';

import Workspace from './Workspace.jsx';
import { loadTasks } from './taskApi.js';

export default function TaskWorkspace({ onSessionLost }) {
  const [view, setView] = useState({ kind: 'loading' });
  const pending = view.kind === 'loading' ? view : null;

  useEffect(() => {
    if (!pending) {
      return undefined;
    }

    const controller = new AbortController();
    function finish(next) {
      if (!controller.signal.aborted) {
        setView((current) => (current === pending ? next : current));
      }
    }
    loadTasks(controller.signal).then(finish, () => finish({ kind: 'load-error' }));
    return () => controller.abort();
  }, [pending]);

  useEffect(() => {
    if (view.kind === 'signed-out') {
      onSessionLost();
    }
  }, [view.kind, onSessionLost]);

  function reload() {
    setView({ kind: 'loading' });
  }

  return (
    <div id="my-tasks">
      {view.kind === 'ready' && (
        <Workspace tasks={view.tasks} onCreated={reload} onSessionLost={onSessionLost} />
      )}
      {pending && <p className="message" role="status">Loading your tasks…</p>}
      {view.kind === 'load-error' && (
        <section className="message" aria-labelledby="load-error-title">
          <h1 id="load-error-title" role="alert">We couldn’t load your tasks</h1>
          <button className="button" type="button" onClick={reload}>Retry loading</button>
        </section>
      )}
    </div>
  );
}

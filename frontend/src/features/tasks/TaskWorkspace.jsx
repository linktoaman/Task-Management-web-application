import { useEffect, useState } from 'react';

import Workspace from './Workspace.jsx';
import { loadTasks } from './taskApi.js';

function useTaskList() {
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
    loadTasks(controller.signal).then(finish, () => finish({
      kind: 'load-error', tasks: pending.tasks,
    }));
    return () => controller.abort();
  }, [pending]);

  function refresh() {
    setView((current) => ({ kind: 'loading', tasks: current.tasks }));
  }

  return { view, refresh };
}

export default function TaskWorkspace({ onSessionLost }) {
  const { view, refresh } = useTaskList();

  useEffect(() => {
    if (view.kind === 'signed-out') {
      onSessionLost();
    }
  }, [view.kind, onSessionLost]);

  return (
    <div id="my-tasks">
      {view.tasks && (
        <Workspace tasks={view.tasks} onRefresh={refresh} onSessionLost={onSessionLost}
          refreshing={view.kind === 'loading'} loadError={view.kind === 'load-error'} />
      )}
      {!view.tasks && view.kind === 'loading' && (
        <p className="message" role="status">Loading your tasks…</p>
      )}
      {!view.tasks && view.kind === 'load-error' && (
        <section className="message" aria-labelledby="load-error-title">
          <h1 id="load-error-title" role="alert">We couldn’t load your tasks</h1>
          <button className="button" type="button" onClick={refresh}>Retry loading</button>
        </section>
      )}
    </div>
  );
}

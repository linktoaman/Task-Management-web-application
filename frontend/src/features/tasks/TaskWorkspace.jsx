import { useEffect, useState } from 'react';

import Workspace from './Workspace.jsx';
import { DEFAULT_CRITERIA, isRestricted, loadTasks } from './taskApi.js';

function useTaskList() {
  const [view, setView] = useState({ kind: 'loading', criteria: DEFAULT_CRITERIA });
  const pending = view.kind === 'loading' ? view : null;

  useEffect(() => {
    if (!pending) {
      return undefined;
    }

    const controller = new AbortController();
    function finish(next) {
      if (!controller.signal.aborted) {
        setView((current) => (current === pending
          ? { ...next, criteria: pending.criteria } : current));
      }
    }
    loadTasks(pending.criteria, controller.signal).then(finish, () => finish({
      kind: 'load-error',
      snapshot: isRestricted(pending.criteria) ? undefined : pending.snapshot,
    }));
    return () => controller.abort();
  }, [pending]);

  function refresh() {
    setView((current) => ({
      kind: 'loading',
      criteria: current.criteria,
      snapshot: current.kind === 'ready' ? current : current.snapshot,
    }));
  }

  function changeCriteria(changes) {
    setView((current) => ({ kind: 'loading', criteria: { ...current.criteria, ...changes } }));
  }

  return { view, refresh, changeCriteria };
}

export default function TaskWorkspace({ onSessionLost }) {
  const { view, refresh, changeCriteria } = useTaskList();

  useEffect(() => {
    if (view.kind === 'signed-out') {
      onSessionLost();
    }
  }, [view.kind, onSessionLost]);

  return view.kind === 'signed-out' ? null : (
    <div id="my-tasks">
      <Workspace view={view} onCriteriaChange={changeCriteria} onRefresh={refresh}
        onSessionLost={onSessionLost} />
    </div>
  );
}

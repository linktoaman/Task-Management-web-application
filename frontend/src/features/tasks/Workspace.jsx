import { useId, useLayoutEffect, useRef, useState } from 'react';

import DeleteTaskDialog from './DeleteTaskDialog.jsx';
import SearchFilters from './SearchFilters.jsx';
import TaskEditor from './TaskEditor.jsx';
import TaskList from './TaskList.jsx';
import { DEFAULT_CRITERIA, isRestricted, updateTask } from './taskApi.js';
import useTaskMutation from './useTaskMutation.js';

function taskCount({ matchingCount, totalCount, criteria }) {
  if (isRestricted(criteria)) {
    return `${matchingCount} of ${totalCount} ${totalCount === 1 ? 'task' : 'tasks'}`;
  }
  return `${matchingCount} ${matchingCount === 1 ? 'task' : 'tasks'}`;
}

export default function Workspace({ view, onCriteriaChange, onRefresh, onSessionLost }) {
  const [dialog, setDialog] = useState(null);
  const [announcement, setAnnouncement] = useState(null);
  const [statusFailure, setStatusFailure] = useState(null);
  const statusErrorId = useId();
  const { pending: statusPending, run: runStatus } = useTaskMutation(onSessionLost);
  const opener = useRef(null);
  const listHeading = useRef(null);
  const lastFocused = useRef(null);
  const search = useRef(null);
  const ready = view.kind === 'ready';
  const refreshing = view.kind === 'loading';
  const loadError = view.kind === 'load-error';
  const tasks = ready ? view.tasks : view.snapshot?.tasks;
  const empty = ready && view.matchingCount === 0;
  const canRetryStatus = ready && statusFailure && tasks.some((task) => (
    task.id === statusFailure.taskId && task.status !== statusFailure.status
  ));

  useLayoutEffect(() => {
    if (dialog) {
      return;
    }
    if (opener.current) {
      const target = opener.current.isConnected ? opener.current : listHeading.current;
      opener.current = null;
      target.focus();
    } else if (lastFocused.current && !lastFocused.current.isConnected
      && document.activeElement === document.body) {
      listHeading.current.focus();
    }
  }, [dialog, view]);

  function openDialog(kind, task, trigger) {
    opener.current = trigger;
    setDialog({ kind, task });
  }

  function cancelDialog() {
    setDialog(null);
  }

  function clearFilters() {
    onCriteriaChange(DEFAULT_CRITERIA);
    search.current.focus();
  }

  function announceAndRefresh(message) {
    setAnnouncement((previous) => ({ message, version: (previous?.version ?? 0) + 1 }));
    onRefresh();
  }

  async function changeStatus(taskId, status) {
    setStatusFailure(null);
    const result = await runStatus((signal) => updateTask(taskId, { status }, signal));
    if (result?.kind === 'saved') {
      announceAndRefresh(status === 'Completed' ? 'Task completed.' : 'Task reopened.');
    } else if (result?.kind === 'missing') {
      announceAndRefresh('This task is no longer available.');
    } else if (result) {
      setStatusFailure({ taskId, status, errorId: statusErrorId });
    }
    return result;
  }

  function finishDialog(message, keepDraft = false) {
    if (!keepDraft) {
      cancelDialog();
    }
    announceAndRefresh(message);
  }

  const createButton = (
    <button className="button button-primary" type="button" aria-haspopup="dialog"
      onClick={(event) => openDialog('editor', null, event.currentTarget)}>
      Create task
    </button>
  );

  return (
    <section className="workspace" aria-labelledby="workspace-heading"
      onFocusCapture={(event) => { lastFocused.current = event.target; }}>
      <div className="workspace-heading">
        <div>
          <p className="eyebrow">Private workspace</p>
          <h1 id="workspace-heading">My tasks</h1>
        </div>
        {createButton}
      </div>
      <SearchFilters criteria={view.criteria} onChange={onCriteriaChange}
        searchRef={search} onClear={clearFilters} />
      <div role="status" aria-atomic="true">
        {announcement && <p key={announcement.version}>{announcement.message}</p>}
      </div>
      {statusFailure && (
        <p id={statusErrorId} className="task-error" role="alert">
          We couldn’t confirm the status change. {canRetryStatus ? 'Try again from the task’s row.'
            : 'Find the task and check its status, adjusting your filters if needed.'}
        </p>
      )}
      <section className="list-panel" aria-labelledby="task-list-heading">
        <div className="list-heading">
          <h2 id="task-list-heading" ref={listHeading} tabIndex={-1}>Task list</h2>
          <p className="task-count" role="status">{ready ? taskCount(view) : ''}</p>
        </div>
        <div role="status">
          {refreshing && (
            <p className="list-empty">
              {view.snapshot ? 'Refreshing your tasks…' : 'Loading your tasks…'}
            </p>
          )}
        </div>
        {loadError && (
          <div className="list-empty">
            <p role="alert">
              {view.snapshot ? 'We couldn’t reload your tasks. The list may be out of date.'
                : 'We couldn’t load your tasks'}
            </p>
            <button className="button" type="button" onClick={onRefresh}>Retry loading</button>
          </div>
        )}
        {tasks?.length > 0 && (
          <TaskList tasks={tasks} onEdit={(task, trigger) => openDialog('editor', task, trigger)}
            onDelete={(task, trigger) => openDialog('delete', task, trigger)}
            onStatusChange={changeStatus} statusPending={statusPending}
            statusFailure={statusFailure} refreshing={!ready} />
        )}
        <div className={empty ? 'list-empty' : undefined}>
          <div role="status">
            {empty && (view.hasTasks ? <h3>No matching tasks</h3> : (
              <>
                <h3>No tasks yet</h3>
                <p>Add a task to get started.</p>
              </>
            ))}
          </div>
          {empty && (view.hasTasks ? (
            <button className="button" type="button" onClick={clearFilters}>
              Clear search and filters
            </button>
          ) : createButton)}
        </div>
      </section>
      {dialog?.kind === 'editor' && (
        <TaskEditor task={dialog.task} onCancel={cancelDialog} onSaved={finishDialog}
          onSessionLost={onSessionLost} />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteTaskDialog task={dialog.task} onCancel={cancelDialog} onDeleted={finishDialog}
          onSessionLost={onSessionLost} />
      )}
    </section>
  );
}

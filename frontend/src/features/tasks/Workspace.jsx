import { useLayoutEffect, useRef, useState } from 'react';

import DeleteTaskDialog from './DeleteTaskDialog.jsx';
import TaskEditor from './TaskEditor.jsx';
import TaskList from './TaskList.jsx';

export default function Workspace({ tasks, onRefresh, onSessionLost, controls, refreshing, loadError }) {
  const [dialog, setDialog] = useState(null);
  const [announcement, setAnnouncement] = useState(null);
  const opener = useRef(null);
  const listHeading = useRef(null);
  const lastFocused = useRef(null);
  const count = tasks.length;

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
  }, [dialog, tasks, loadError]);

  function openDialog(kind, task, trigger) {
    opener.current = trigger;
    setDialog({ kind, task });
  }

  function cancelDialog() {
    setDialog(null);
  }

  function announceAndRefresh(message) {
    setAnnouncement((previous) => ({ message, version: (previous?.version ?? 0) + 1 }));
    onRefresh();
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
      <div className="workspace-controls">{controls}</div>
      <div role="status" aria-atomic="true">
        {announcement && <p key={announcement.version}>{announcement.message}</p>}
      </div>
      {refreshing && <p role="status">Refreshing your tasks…</p>}
      {loadError && (
        <div className="message">
          <p role="alert">We couldn’t reload your tasks. The list may be out of date.</p>
          <button className="button" type="button" onClick={onRefresh}>Retry loading</button>
        </div>
      )}
      <section className="list-panel" aria-labelledby="task-list-heading">
        <div className="list-heading">
          <h2 id="task-list-heading" ref={listHeading} tabIndex={-1}>Task list</h2>
          <p className="task-count" role="status">{count} {count === 1 ? 'task' : 'tasks'}</p>
        </div>
        {count > 0 ? (
          <TaskList tasks={tasks} onEdit={(task, trigger) => openDialog('editor', task, trigger)}
            onDelete={(task, trigger) => openDialog('delete', task, trigger)}
            onStatusResolved={announceAndRefresh} onSessionLost={onSessionLost}
            refreshing={refreshing} />
        ) : (
          <div className="list-empty">
            <h3>No tasks yet</h3>
            <p>Add a task to get started.</p>
            {createButton}
          </div>
        )}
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

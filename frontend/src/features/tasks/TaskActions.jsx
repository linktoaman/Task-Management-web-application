import { useId, useState } from 'react';

import { updateTask } from './taskApi.js';
import useTaskMutation from './useTaskMutation.js';

export default function TaskActions({
  task, onEdit, onDelete, onStatusResolved, onSessionLost, refreshing,
}) {
  const errorId = useId();
  const { pending, run } = useTaskMutation(onSessionLost);
  const [missing, setMissing] = useState(false);
  const unavailable = pending || refreshing || missing;
  const [failedStatus, setFailedStatus] = useState(null);
  const active = task.status === 'Active';
  const status = active ? 'Completed' : 'Active';
  const action = active ? 'Complete' : 'Reopen';
  const failed = failedStatus === status;
  const label = failed ? `Retry ${action.toLowerCase()}` : action;

  async function changeStatus() {
    if (unavailable) {
      return;
    }
    setFailedStatus(null);
    const result = await run((signal) => updateTask(task.id, { status }, signal));
    if (result?.kind === 'saved') {
      onStatusResolved(active ? 'Task completed.' : 'Task reopened.');
    } else if (result?.kind === 'missing') {
      setMissing(true);
      onStatusResolved('This task is no longer available.');
    } else if (result) {
      setFailedStatus(status);
    }
  }

  return (
    <>
      <div className="task-actions">
        <button className="button" type="button" onClick={changeStatus}
          aria-label={`${label} ${task.title}`} aria-describedby={failed ? errorId : undefined}
          aria-disabled={unavailable || undefined}>
          {pending ? 'Updating…' : label}
        </button>
        <button className="button" type="button" aria-label={`Edit ${task.title}`} aria-haspopup="dialog"
          aria-disabled={unavailable || undefined}
          onClick={(event) => { if (!unavailable) { onEdit(task, event.currentTarget); } }}>Edit</button>
        <button className="button" type="button" aria-label={`Delete ${task.title}`} aria-haspopup="dialog"
          aria-disabled={unavailable || undefined}
          onClick={(event) => { if (!unavailable) { onDelete(task, event.currentTarget); } }}>Delete</button>
      </div>
      {failed && (
        <p id={errorId} className="task-error" role="alert">
          We couldn’t confirm the status change. Try again.
        </p>
      )}
    </>
  );
}

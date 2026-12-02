import { useState } from 'react';

export default function TaskActions({
  task, onEdit, onDelete, onStatusChange, statusPending, statusFailure, refreshing,
}) {
  const [pending, setPending] = useState(false);
  const [missing, setMissing] = useState(false);
  const unavailable = pending || refreshing || missing;
  const active = task.status === 'Active';
  const status = active ? 'Completed' : 'Active';
  const action = active ? 'Complete' : 'Reopen';
  const failed = statusFailure?.status === status;
  const label = failed ? `Retry ${action.toLowerCase()}` : action;

  async function changeStatus() {
    if (unavailable || statusPending) {
      return;
    }
    setPending(true);
    const result = await onStatusChange(task.id, status);
    setPending(false);
    if (result?.kind === 'missing') {
      setMissing(true);
    }
  }

  return (
    <div className="task-actions">
      <button className="button" type="button" onClick={changeStatus}
        aria-label={`${label} ${task.title}`}
        aria-describedby={failed ? statusFailure.errorId : undefined}
        aria-disabled={unavailable || statusPending || undefined}>
        {pending ? 'Updating…' : label}
      </button>
      <button className="button" type="button" aria-label={`Edit ${task.title}`} aria-haspopup="dialog"
        aria-disabled={unavailable || undefined}
        onClick={(event) => { if (!unavailable) { onEdit(task, event.currentTarget); } }}>Edit</button>
      <button className="button" type="button" aria-label={`Delete ${task.title}`} aria-haspopup="dialog"
        aria-disabled={unavailable || undefined}
        onClick={(event) => { if (!unavailable) { onDelete(task, event.currentTarget); } }}>Delete</button>
    </div>
  );
}

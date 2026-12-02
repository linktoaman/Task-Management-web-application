import { useRef, useState } from 'react';

import TaskDialog from './TaskDialog.jsx';
import { deleteTask } from './taskApi.js';
import useTaskMutation from './useTaskMutation.js';

export default function DeleteTaskDialog({ task, onCancel, onDeleted, onSessionLost }) {
  const cancelButton = useRef(null);
  const [failed, setFailed] = useState(false);
  const { pending, run } = useTaskMutation(onSessionLost);

  async function confirm() {
    if (pending) {
      return;
    }
    setFailed(false);
    const result = await run((signal) => deleteTask(task.id, signal));
    if (result?.kind === 'saved') {
      onDeleted('Task deleted.');
    } else if (result?.kind === 'missing') {
      onDeleted('This task is no longer available.');
    } else if (result) {
      setFailed(true);
    }
  }

  return (
    <TaskDialog title="Delete task?" initialFocus={cancelButton} pending={pending} onCancel={onCancel}
      description={`Delete “${task.title}”? This is permanent and cannot be undone.`}>
      {failed && <p className="task-error" role="alert">We couldn’t confirm the deletion. Try again.</p>}
      <div className="task-actions">
        <button ref={cancelButton} className="button" type="button" aria-disabled={pending || undefined}
          onClick={() => { if (!pending) { onCancel(); } }}>Cancel</button>
        <button className="button button-danger" type="button" onClick={confirm}
          aria-disabled={pending || undefined}>
          {pending ? 'Deleting…' : 'Delete permanently'}
        </button>
      </div>
    </TaskDialog>
  );
}

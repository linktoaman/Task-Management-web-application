import { useEffect, useRef, useState } from 'react';

import TaskList from './TaskList.jsx';
import { createTask } from './taskApi.js';

function CreateTaskForm({ onCancel, onCreated, onSessionLost }) {
  const input = useRef(null);
  const request = useRef(null);
  const submission = useRef(null);
  const [status, setStatus] = useState('idle');

  useEffect(() => {
    input.current.focus();
    return () => request.current?.abort();
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (request.current) {
      return;
    }
    const title = input.current.value.trim();
    if (!title) {
      setStatus('invalid');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setStatus('saving');
    try {
      if (submission.current?.title !== title) {
        submission.current = { title, key: crypto.randomUUID() };
      }
      const created = await createTask(title, submission.current.key, controller.signal);
      if (!controller.signal.aborted) {
        if (created) {
          onCreated();
        } else {
          onSessionLost();
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        setStatus('error');
      }
    } finally {
      request.current = null;
    }
  }

  return (
    <form id="create-task-form" className="create-task-form message" onSubmit={submit}
      aria-labelledby="create-task-heading">
      <h2 id="create-task-heading">New task</h2>
      <label htmlFor="new-task-title">Task title</label>
      <input id="new-task-title" name="title" ref={input} required readOnly={status === 'saving'}
        aria-invalid={status === 'invalid'} />
      {status === 'invalid' && <p role="alert">Enter a task title.</p>}
      {status === 'error' && <p role="alert">We couldn’t create your task. Please try again.</p>}
      <div className="task-actions">
        <button className="button button-primary" type="submit" disabled={status === 'saving'}>
          {status === 'saving' ? 'Saving…' : 'Save task'}
        </button>
        <button className="button" type="button" onClick={onCancel} disabled={status === 'saving'}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function Workspace({ tasks, onCreated, onSessionLost, renderTaskActions, controls }) {
  const [creating, setCreating] = useState(false);
  const createTrigger = useRef(null);
  const count = tasks.length;

  function openCreate(event) {
    createTrigger.current = event.currentTarget;
    setCreating(true);
  }

  function cancelCreate() {
    setCreating(false);
    createTrigger.current?.focus();
  }

  const createButton = (
    <button className="button button-primary" type="button" onClick={openCreate}
      aria-expanded={creating} aria-controls={creating ? 'create-task-form' : undefined}>
      Create task
    </button>
  );

  return (
    <section className="workspace" aria-labelledby="workspace-heading">
      <div className="workspace-heading">
        <div>
          <p className="eyebrow">Private workspace</p>
          <h1 id="workspace-heading">My tasks</h1>
        </div>
        {createButton}
      </div>
      {creating && (
        <CreateTaskForm onCancel={cancelCreate} onCreated={onCreated} onSessionLost={onSessionLost} />
      )}
      <div className="workspace-controls">{controls}</div>
      <section className="list-panel" aria-labelledby="task-list-heading">
        <div className="list-heading">
          <h2 id="task-list-heading">Task list</h2>
          <p className="task-count" role="status">{count} {count === 1 ? 'task' : 'tasks'}</p>
        </div>
        {count > 0 ? <TaskList tasks={tasks} renderTaskActions={renderTaskActions} /> : (
          <div className="list-empty">
            <h3>No tasks yet</h3>
            <p>Add a task to get started.</p>
            {createButton}
          </div>
        )}
      </section>
    </section>
  );
}

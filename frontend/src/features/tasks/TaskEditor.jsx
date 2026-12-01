import { useId, useLayoutEffect, useRef, useState } from 'react';

import TaskDialog from './TaskDialog.jsx';
import { createTask, updateTask } from './taskApi.js';
import useTaskMutation from './useTaskMutation.js';

const priorities = ['Low', 'Medium', 'High'];
const fieldErrors = {
  title: 'Enter a valid title.',
  description: 'Enter a valid description.',
  due_date: 'Enter a valid date in YYYY-MM-DD format.',
  priority: 'Select Low, Medium, or High priority.',
};

function validText(value) {
  return !value.includes('\0') && !/\p{Surrogate}/u.test(value);
}

function validDate(value) {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(value) || value.startsWith('0000')) {
    return false;
  }
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function validate(payload) {
  return {
    title: !payload.title || !validText(payload.title),
    description: payload.description !== null && !validText(payload.description),
    due_date: payload.due_date !== null && !validDate(payload.due_date),
    priority: !priorities.includes(payload.priority),
  };
}

function EditorField({ field, id, label, error, hint, children }) {
  return (
    <div className="editor-field">
      <label htmlFor={id}>{label}</label>
      {hint && <small id={`${id}-hint`}>{hint}</small>}
      {children}
      {error && <p id={`${id}-error`}>{fieldErrors[field]}</p>}
    </div>
  );
}

export default function TaskEditor({ task, onCancel, onSaved, onSessionLost }) {
  const id = useId();
  const form = useRef(null);
  const titleInput = useRef(null);
  const { pending, run } = useTaskMutation(onSessionLost);
  const [draft, setDraft] = useState(() => ({
    title: task?.title ?? '',
    description: task?.description ?? '',
    due_date: task?.due_date ?? '',
    priority: task?.priority ?? 'Medium',
  }));
  const [errors, setErrors] = useState({});
  const [focusField, setFocusField] = useState(null);
  const [notice, setNotice] = useState('');
  const [unconfirmedCreate, setUnconfirmedCreate] = useState(null);

  useLayoutEffect(() => {
    if (focusField) {
      form.current.elements.namedItem(focusField.field)?.focus();
    }
  }, [focusField]);

  function showErrors(nextErrors) {
    setErrors(nextErrors);
    const field = Object.keys(fieldErrors).find((name) => nextErrors[name]);
    if (field) {
      setFocusField({ field });
    }
    return Boolean(field);
  }

  function fieldProps(field) {
    const fieldId = `${id}-${field}`;
    const descriptions = [field === 'due_date' && `${fieldId}-hint`, errors[field] && `${fieldId}-error`]
      .filter(Boolean).join(' ');
    return {
      id: fieldId,
      name: field,
      value: draft[field],
      'aria-invalid': errors[field] || undefined,
      'aria-describedby': descriptions || undefined,
      onChange(event) {
        if (!pending) {
          const { value } = event.currentTarget;
          setDraft((current) => ({ ...current, [field]: value }));
          setErrors((current) => ({ ...current, [field]: false }));
        }
      },
    };
  }

  async function submit(event) {
    event.preventDefault();
    if (pending) {
      return;
    }

    const draftPayload = {
      title: draft.title.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, ''),
      description: draft.description || null,
      due_date: draft.due_date || null,
      priority: draft.priority,
    };
    setNotice('');
    if (!unconfirmedCreate && showErrors(validate(draftPayload))) {
      return;
    }

    const submission = task ? null : (unconfirmedCreate ?? {
      payload: draftPayload, key: crypto.randomUUID(), draft,
    });
    const result = await run((signal) => (submission
      ? createTask(submission.payload, submission.key, signal)
      : updateTask(task.id, draftPayload, signal)));
    if (!result) {
      return;
    }
    if (result.kind === 'saved') {
      const keepDraft = unconfirmedCreate !== null
        && Object.keys(draft).some((field) => draft[field] !== unconfirmedCreate.draft[field]);
      setUnconfirmedCreate(null);
      if (keepDraft) {
        setNotice('The original task was created. Your revised entries can be saved as a separate task.');
      }
      onSaved(task ? 'Task updated.' : 'Task created.', keepDraft);
    } else if (result.kind === 'conflict') {
      setUnconfirmedCreate(null);
      setNotice('This submission can no longer be retried. Your entries are still here.');
    } else if (submission && (result.kind === 'uncertain' || unconfirmedCreate)) {
      setUnconfirmedCreate(submission);
      setNotice('We couldn’t confirm the save. Retry the original save before submitting revised entries.');
    } else if (result.kind === 'invalid') {
      const invalidFields = Object.fromEntries(Object.keys(fieldErrors)
        .map((field) => [field, result.fields.includes(field)]));
      if (!showErrors(invalidFields)) {
        setNotice('The save was rejected. Please review your entries and try again.');
      }
    } else if (result.kind === 'missing') {
      setNotice('This task is no longer available. Your entries are still here.');
    } else {
      setNotice('We couldn’t confirm the save. Please try again.');
    }
  }

  let submitLabel = task ? 'Save changes' : 'Create task';
  if (pending) {
    submitLabel = 'Saving…';
  } else if (unconfirmedCreate) {
    submitLabel = 'Retry original save';
  }

  return (
    <TaskDialog title={task ? 'Edit task' : 'New task'} initialFocus={titleInput}
      onCancel={onCancel} pending={pending}>
      <form id="task-editor-form" className="task-editor" ref={form} onSubmit={submit} noValidate>
        <EditorField field="title" id={`${id}-title`} label="Title" error={errors.title}>
          <input {...fieldProps('title')} ref={titleInput} required readOnly={pending} />
        </EditorField>
        <EditorField field="description" id={`${id}-description`} label="Description (optional)"
          error={errors.description}>
          <textarea {...fieldProps('description')} rows={3} readOnly={pending} />
        </EditorField>
        <EditorField field="due_date" id={`${id}-due_date`} label="Due date (optional)"
          hint="Use YYYY-MM-DD." error={errors.due_date}>
          <input {...fieldProps('due_date')} placeholder="YYYY-MM-DD" readOnly={pending} />
        </EditorField>
        <EditorField field="priority" id={`${id}-priority`} label="Priority" error={errors.priority}>
          <select {...fieldProps('priority')} aria-disabled={pending || undefined}>
            {priorities.map((priority) => <option key={priority}>{priority}</option>)}
          </select>
        </EditorField>
        {notice && <p className="task-error" role="alert">{notice}</p>}
        <div className="task-actions">
          <button className="button" type="button" aria-disabled={pending || undefined}
            onClick={() => { if (!pending) { onCancel(); } }}>Cancel</button>
          <button className="button button-primary" type="submit" aria-disabled={pending || undefined}>
            {submitLabel}
          </button>
        </div>
      </form>
    </TaskDialog>
  );
}

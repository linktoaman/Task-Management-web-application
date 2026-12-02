/** @jest-environment jsdom */

import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App.jsx';

const savedFetch = globalThis.fetch;
const task = {
  id: '73b91fd5-c302-4739-8d06-4f60315933eb',
  title: 'Prepare meeting notes',
  description: 'Private details',
  status: 'Active',
  priority: 'Medium',
  due_date: null,
};

let container;
let root;

function mockSignedIn(taskRequest) {
  fetch.mockImplementation(async (path, options) => {
    if (path === '/auth/session') {
      return { status: 200, ok: true, json: async () => ({ account_id: 'test-account' }) };
    }
    return taskRequest(path, options);
  });
}

function tasksResponse(tasks) {
  return {
    status: 200,
    ok: true,
    json: async () => ({
      tasks,
      has_tasks: tasks.length > 0,
      total_count: tasks.length,
      matching_count: tasks.length,
    }),
  };
}

async function renderApp() {
  await act(async () => {
    root.render(<StrictMode><App /></StrictMode>);
  });
}

async function clickButton(label, scope = container) {
  const button = Array.from(scope.querySelectorAll('button'))
    .find((candidate) => candidate.textContent === label);
  expect(button).toBeDefined();
  await act(async () => button.click());
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = jest.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  globalThis.fetch = savedFetch;
});

/** FEAT-001 TASK-004 AC-007: A signed-out response reveals no workspace or task data. */
test('shows company sign-in after an unauthorized session check', async () => {
  fetch.mockResolvedValue({ status: 401, ok: false });
  await renderApp();

  expect(container.querySelector('h1').textContent).toBe('One place for your work tasks.');
  expect(container.querySelector('a[href="/auth/sign-in"]')).not.toBeNull();
  expect(container.querySelector('#my-tasks')).toBeNull();
  expect(container.textContent).not.toContain('No tasks yet');
});

/** FEAT-001 TASK-004 AC-007: Loading, failure, and a successful empty retry are distinct. */
test('shows empty content only after the retry returns a successful empty list', async () => {
  let complete;
  const pending = new Promise((resolve) => { complete = resolve; });
  mockSignedIn(() => pending);
  await renderApp();

  expect(container.textContent).toContain('Loading your tasks…');
  expect(container.textContent).not.toContain('No tasks yet');
  await act(async () => complete({ status: 503, ok: false }));

  expect(container.querySelector('[role="alert"]').textContent).toBe('We couldn’t load your tasks');
  expect(container.textContent).not.toContain('No tasks yet');
  expect(container.querySelector('.site-nav').textContent).toContain('Sign out');
  mockSignedIn(() => tasksResponse([]));
  await clickButton('Retry loading');

  expect(container.textContent).toContain('No tasks yet');
  expect(container.querySelector('.list-empty button').textContent).toBe('Create task');
  expect(container.querySelector('.list-heading [role="status"]').textContent).toBe('0 tasks');
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

/** FEAT-001 TASK-004 AC-007: Session revalidation aborts and ignores outdated task responses. */
test('does not restore old tasks after session loss', async () => {
  mockSignedIn(() => tasksResponse([task]));
  await renderApp();
  expect(container.textContent).toContain(task.title);

  let finishOldRequest;
  const pending = new Promise((resolve) => { finishOldRequest = resolve; });
  mockSignedIn(() => pending);
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  const [path, { signal }] = fetch.mock.lastCall;
  expect(path).toBe('/api/tasks');
  expect(container.textContent).not.toContain(task.title);

  fetch.mockResolvedValue({ status: 401, ok: false });
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  await act(async () => finishOldRequest(tasksResponse([task])));

  expect(signal.aborted).toBe(true);
  expect(container.querySelector('a[href="/auth/sign-in"]')).not.toBeNull();
  expect(container.textContent).not.toContain(task.title);
});

/** FEAT-001 TASK-004 AC-007: Foreground revocation removes visible tasks and open drafts. */
test('clears visible account data without a navigation or visibility change', async () => {
  jest.useFakeTimers();
  try {
    mockSignedIn(() => tasksResponse([task]));
    await renderApp();
    expect(container.textContent).toContain(task.title);
    await clickButton('Create task');
    await changeField('title', 'Private draft');

    fetch.mockResolvedValue({ status: 401, ok: false });
    await act(async () => jest.advanceTimersByTimeAsync(30_000));

    expect(fetch).toHaveBeenLastCalledWith('/auth/session', expect.any(Object));
    expect(container.querySelector('#task-editor-form')).toBeNull();
    expect(container.textContent).not.toContain(task.title);
    expect(container.querySelector('a[href="/auth/sign-in"]')).not.toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

/** FEAT-001 TASK-004 AC-007: A pending or failed sign-out never redisplays private data. */
test('clears the workspace before the protected sign-out request completes', async () => {
  mockSignedIn(() => tasksResponse([task]));
  await renderApp();

  let finishSignOut;
  fetch.mockReturnValue(new Promise((resolve) => { finishSignOut = resolve; }));
  await clickButton('Sign out');
  expect(container.textContent).toContain('Signing out…');
  expect(container.textContent).not.toContain(task.title);
  expect(fetch).toHaveBeenLastCalledWith('/auth/sign-out', expect.objectContaining({
    method: 'POST',
    credentials: 'same-origin',
    headers: expect.objectContaining({ 'X-CSRF-Protection': '1' }),
  }));

  await act(async () => finishSignOut({ status: 503, ok: false }));
  expect(container.textContent).not.toContain(task.title);
  fetch.mockResolvedValue({ status: 204, ok: true });
  await clickButton('Retry sign out');
  expect(container.querySelector('a[href="/auth/sign-in"]')).not.toBeNull();
});

/** FEAT-001 TASK-004 AC-008: Navigation and stacked labels expose long task text safely. */
test('renders semantic task rows and keyboard navigation targets', async () => {
  const title = 'A'.repeat(500);
  const description = '<img src="example" alt="should not render">';
  mockSignedIn(() => tasksResponse([
    { ...task, title, description, due_date: '2026-06-15' },
    { ...task, id: 'd5bfae0d-50fa-4e7e-b68a-a474da5bbbcf' },
  ]));
  await renderApp();

  expect(container.querySelector('a[href="#main-content"]').textContent).toBe('Skip to content');
  expect(container.querySelector('#main-content').tabIndex).toBe(-1);
  expect(container.querySelector('a[href="#my-tasks"]').textContent).toBe('My tasks');
  expect(Array.from(container.querySelectorAll('thead th'), (header) => header.textContent))
    .toEqual(['Task', 'Status', 'Priority', 'Due date', 'Actions']);
  expect(Array.from(container.querySelectorAll('tr:first-child td .cell-label'),
    (label) => label.textContent)).toEqual(['Status', 'Priority', 'Due date', 'Actions']);
  expect(container.querySelector('tbody th strong').textContent).toBe(title);
  expect(container.querySelector('.task-description').textContent).toBe(description);
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('time').textContent).toBe('Jun 15, 2026');
  expect(container.querySelector('tbody tr:last-child td:nth-child(4)').textContent)
    .toBe('Due date—');
});

/** FEAT-001 TASK-004 AC-007: A failed session check reveals no private workspace. */
test('retries a failed session check without showing private content', async () => {
  fetch.mockResolvedValue({ status: 503, ok: false });
  await renderApp();
  expect(container.querySelector('[role="alert"]').textContent)
    .toBe('We couldn’t verify your session');
  expect(container.querySelector('#my-tasks')).toBeNull();
  mockSignedIn(() => tasksResponse([task]));
  await clickButton('Retry loading');
  expect(container.textContent).toContain(task.title);
});

/** FEAT-001 TASK-004 AC-007: An empty signed-in workspace can create and reload a task. */
test('opens one form from both Create task buttons and saves through the task API', async () => {
  mockSignedIn(() => tasksResponse([]));
  await renderApp();
  const emptyButton = container.querySelector('.list-empty button');
  await act(async () => emptyButton.click());
  expect(document.activeElement).toBe(container.querySelector('dialog input[name=title]'));
  await clickButton('Cancel');
  expect(document.activeElement).toBe(emptyButton);

  await clickButton('Create task');
  await changeField('title', task.title);
  mockSignedIn((path, { method }) => (method === 'POST'
    ? { status: 201, ok: true }
    : tasksResponse([task])));
  await clickButton('Create task', container.querySelector('dialog'));

  expect(fetch).toHaveBeenCalledWith('/api/tasks', expect.objectContaining({
    method: 'POST',
    credentials: 'same-origin',
    body: JSON.stringify({ title: task.title, description: null, due_date: null, priority: 'Medium' }),
    headers: expect.objectContaining({
      'Content-Type': 'application/json',
      'X-CSRF-Protection': '1',
      'Idempotency-Key': expect.any(String),
    }),
  }));
  expect(container.querySelector('#task-editor-form')).toBeNull();
  expect(container.textContent).toContain(task.title);
});

beforeAll(() => {
  const dialog = HTMLDialogElement.prototype;
  if (!dialog.showModal) {
    dialog.showModal = function showModal() { this.open = true; };
    dialog.close = function close() { this.open = false; };
  }
});

function editorField(name) {
  return container.querySelector('#task-editor-form').elements.namedItem(name);
}

async function changeField(name, value) {
  const field = editorField(name);
  const { set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value');
  await act(async () => {
    set.call(field, value);
    const eventName = field.tagName === 'SELECT' ? 'change' : 'input';
    field.dispatchEvent(new Event(eventName, { bubbles: true }));
  });
}

function rowAction(label) {
  return Array.from(container.querySelectorAll('tbody button'))
    .find((button) => button.getAttribute('aria-label') === `${label} ${task.title}`);
}

function writeRequests(method) {
  return fetch.mock.calls.filter(([, options]) => options.method === method);
}

/** FEAT-001 TASK-005 AC-009: Rejects invalid drafts, preserves edits, and retries one create. */
test('validates the draft and reuses the create key on an unchanged uncertain retry', async () => {
  let settleSave;
  const pendingSave = new Promise((resolve) => { settleSave = resolve; });
  let saveAttempts = 0;
  mockSignedIn((path, { method }) => {
    if (method === 'POST') {
      saveAttempts += 1;
      return saveAttempts === 1 ? pendingSave : { status: 201, ok: true };
    }
    return tasksResponse(saveAttempts === 2 ? [task] : []);
  });
  await renderApp();
  await clickButton('Create task');
  const dialog = container.querySelector('dialog');
  expect(editorField('priority').value).toBe('Medium');
  await changeField('title', '   ');
  await changeField('description', 'Keep this draft');
  await changeField('due_date', '2027-02-29');
  await changeField('priority', 'High');
  await clickButton('Create task', dialog);
  expect(writeRequests('POST')).toHaveLength(0);
  expect(document.activeElement).toBe(editorField('title'));
  expect(editorField('due_date').getAttribute('aria-invalid')).toBe('true');
  expect(editorField('due_date').value).toBe('2027-02-29');

  await changeField('title', task.title);
  await changeField('due_date', '2028-02-29');
  await clickButton('Create task', dialog);
  await act(async () => {
    container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true }));
  });
  expect(writeRequests('POST')).toHaveLength(1);
  await act(async () => settleSave({ status: 503, ok: false }));
  expect(dialog.querySelector('[role="alert"]').textContent).toContain('We couldn’t confirm the save');
  expect(editorField('title').value).toBe(task.title);
  expect(editorField('description').value).toBe('Keep this draft');
  expect(editorField('due_date').value).toBe('2028-02-29');
  expect(editorField('priority').value).toBe('High');
  await clickButton('Retry original save', dialog);
  expect(writeRequests('POST')).toHaveLength(2);
  const [first, retry] = writeRequests('POST').map(([, options]) => options);
  expect(retry.headers['Idempotency-Key']).toBe(first.headers['Idempotency-Key']);
  expect(retry.body).toBe(first.body);
  expect(container.textContent).toContain('Task created.');
});

/** 7415ae8993b948b0ba46207b88bb7a41 TASK-005 AC-009: Retries the original and preserves revisions. */
test('resolves an uncertain create with its original payload even after draft edits', async () => {
  let saveAttempts = 0;
  mockSignedIn((path, { method }) => {
    if (method === 'POST') {
      saveAttempts += 1;
      return saveAttempts === 1 ? { status: 503, ok: false } : { status: 201, ok: true };
    }
    return tasksResponse(saveAttempts >= 2 ? [task] : []);
  });
  await renderApp();
  await clickButton('Create task');
  const dialog = container.querySelector('dialog');
  await changeField('title', task.title);
  await clickButton('Create task', dialog);
  await changeField('title', 'Revised title');
  await clickButton('Retry original save', dialog);

  expect(writeRequests('POST')).toHaveLength(2);
  const [first, retry] = writeRequests('POST').map(([, options]) => options);
  expect(retry.headers['Idempotency-Key']).toBe(first.headers['Idempotency-Key']);
  expect(retry.body).toBe(first.body);
  expect(dialog.open).toBe(true);
  expect(editorField('title').value).toBe('Revised title');
  expect(dialog.textContent).toContain('separate task');
  expect(container.querySelector('tbody').textContent).toContain(task.title);
});

/** FEAT-001 TASK-005 AC-009, AC-010: Prefills Edit and focuses sanitized server field errors. */
test('preserves edits on server validation and announces a save separately from a failed reload', async () => {
  const original = { ...task, due_date: '2027-05-02' };
  let saveAttempts = 0;
  mockSignedIn((path, { method }) => {
    if (method === 'PATCH') {
      saveAttempts += 1;
      return saveAttempts === 1 ? {
        status: 422,
        json: async () => ({ detail: 'raw private detail', fields: ['due_date', 'unknown'] }),
      } : { status: 200, ok: true };
    }
    return saveAttempts === 2 ? { status: 503, ok: false } : tasksResponse([original]);
  });
  await renderApp();
  const edit = rowAction('Edit');
  await act(async () => edit.click());
  expect(editorField('title').value).toBe(task.title);
  expect(editorField('description').value).toBe(task.description);
  expect(editorField('due_date').value).toBe(original.due_date);
  expect(editorField('priority').value).toBe(task.priority);
  await changeField('due_date', '');
  await changeField('description', '');
  await clickButton('Save changes');

  const dueDate = editorField('due_date');
  expect(document.activeElement).toBe(dueDate);
  expect(dueDate.getAttribute('aria-invalid')).toBe('true');
  const descriptionIds = dueDate.getAttribute('aria-describedby').split(' ');
  expect(document.getElementById(descriptionIds[1]).textContent).toContain('YYYY-MM-DD');
  expect(dueDate.value).toBe('');
  expect(editorField('description').value).toBe('');
  expect(container.textContent).not.toContain('raw private detail');

  await clickButton('Save changes');
  expect(writeRequests('PATCH')).toHaveLength(2);
  expect(JSON.parse(writeRequests('PATCH')[1][1].body)).toEqual({
    title: task.title, description: null, due_date: null, priority: task.priority,
  });
  expect(document.activeElement).toBe(edit);
  expect(container.textContent).toContain('Task updated.');
  expect(container.querySelector('[role="alert"]').textContent).toContain('couldn’t reload');
});

/** FEAT-001 TASK-005 AC-009: Retries explicit status writes without changing the list prematurely. */
test('completes and reopens only after acknowledgement and a list refresh', async () => {
  let persisted = task;
  let statusAttempts = 0;
  mockSignedIn((path, { method, body }) => {
    if (method === 'PATCH') {
      statusAttempts += 1;
      if (statusAttempts === 1) {
        return { status: 503, ok: false };
      }
      persisted = { ...persisted, ...JSON.parse(body) };
      return { status: 200, ok: true };
    }
    return tasksResponse([persisted]);
  });
  await renderApp();
  const complete = rowAction('Complete');
  complete.focus();
  await act(async () => complete.click());
  expect(container.querySelector('[data-status]').textContent).toBe('Active');
  expect(container.textContent).not.toContain('Task completed.');
  expect(container.querySelector('[role="alert"]').textContent).toContain('status change');
  await act(async () => rowAction('Retry complete').click());
  expect(container.querySelector('[data-status]').textContent).toBe('Completed');
  expect(document.activeElement).toBe(rowAction('Reopen'));
  await act(async () => rowAction('Reopen').click());
  expect(container.querySelector('[data-status]').textContent).toBe('Active');
  expect(writeRequests('PATCH').map(([, options]) => JSON.parse(options.body))).toEqual([
    { status: 'Completed' }, { status: 'Completed' }, { status: 'Active' },
  ]);
});

/** 7415ae8993b948b0ba46207b88bb7a41 TASK-005 AC-009: Retries the list, not a missing status write. */
test('reports a missing task without claiming success or retrying the status write', async () => {
  let missing = false;
  let reloadFails = true;
  mockSignedIn((path, { method }) => {
    if (method === 'PATCH') {
      missing = true;
      return { status: 404, ok: false };
    }
    if (missing && reloadFails) {
      return { status: 503, ok: false };
    }
    return tasksResponse(missing ? [] : [task]);
  });
  await renderApp();
  await act(async () => rowAction('Complete').click());
  expect(container.textContent).toContain('This task is no longer available.');
  expect(container.textContent).not.toContain('Task completed.');
  expect(rowAction('Retry complete')).toBeUndefined();
  expect(rowAction('Complete').getAttribute('aria-disabled')).toBe('true');
  await act(async () => rowAction('Complete').click());

  reloadFails = false;
  await clickButton('Retry loading');
  expect(writeRequests('PATCH')).toHaveLength(1);
  expect(container.textContent).toContain('No tasks yet');
});

/** FEAT-001 TASK-005 AC-009, AC-010: Confirms permanent deletion, retries, and restores focus. */
test('does not delete on cancel or Escape and focuses the list when the deleted row disappears', async () => {
  let deleteAttempts = 0;
  mockSignedIn((path, { method }) => {
    if (method === 'DELETE') {
      deleteAttempts += 1;
      return deleteAttempts === 1 ? { status: 503, ok: false } : { status: 204, ok: true };
    }
    return tasksResponse(deleteAttempts === 2 ? [] : [task]);
  });
  await renderApp();
  const trigger = rowAction('Delete');
  await act(async () => trigger.click());
  const dialog = container.querySelector('dialog');
  expect(dialog.open).toBe(true);
  expect(document.activeElement.textContent).toBe('Cancel');
  expect(dialog.textContent).toContain(`“${task.title}”`);
  expect(dialog.textContent).toContain('permanent and cannot be undone');
  await clickButton('Cancel', dialog);
  expect(document.activeElement).toBe(trigger);
  await act(async () => trigger.click());
  const cancel = new Event('cancel', { bubbles: false, cancelable: true });
  await act(async () => container.querySelector('dialog').dispatchEvent(cancel));
  expect(container.querySelector('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(writeRequests('DELETE')).toHaveLength(0);

  await act(async () => trigger.click());
  await clickButton('Delete permanently');
  expect(container.querySelector('dialog [role="alert"]').textContent).toContain('Try again');
  expect(container.querySelector('tbody').textContent).toContain(task.title);
  expect(container.textContent).not.toContain('Task deleted.');
  await clickButton('Delete permanently');
  expect(writeRequests('DELETE')).toHaveLength(2);
  expect(container.querySelector('tbody')).toBeNull();
  expect(container.textContent).toContain('Task deleted.');
  expect(document.activeElement).toBe(container.querySelector('#task-list-heading'));
});

/** FEAT-001 TASK-005 AC-009: Reconciles an ambiguous deletion without claiming it was confirmed. */
test('refreshes after a delete retry reports the task missing', async () => {
  let deleteAttempts = 0;
  mockSignedIn((path, { method }) => {
    if (method === 'DELETE') {
      deleteAttempts += 1;
      if (deleteAttempts === 1) {
        throw new TypeError('Connection lost');
      }
      return { status: 404, ok: false };
    }
    return tasksResponse(deleteAttempts === 2 ? [] : [task]);
  });
  await renderApp();
  await act(async () => rowAction('Delete').click());
  await clickButton('Delete permanently');
  await clickButton('Delete permanently');

  expect(writeRequests('DELETE').map(([path]) => path)).toEqual([
    `/api/tasks/${task.id}`, `/api/tasks/${task.id}`,
  ]);
  expect(container.querySelector('dialog')).toBeNull();
  expect(container.textContent).toContain('This task is no longer available.');
  expect(container.textContent).not.toContain('Task deleted.');
  expect(container.querySelector('tbody')).toBeNull();
});

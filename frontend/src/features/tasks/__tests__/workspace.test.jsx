/** @jest-environment jsdom */

import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import TaskWorkspace from '../TaskWorkspace.jsx';

const task = {
  id: '73b91fd5-c302-4739-8d06-4f60315933eb',
  title: 'Prepare meeting notes',
  description: 'Synthetic details',
  due_date: '2028-02-29',
  priority: 'High',
  status: 'Active',
};
const dialogPrototype = HTMLDialogElement.prototype;
const modalMethods = {
  showModal() { this.setAttribute('open', ''); },
  close() { this.removeAttribute('open'); },
};
const originalMethods = Object.fromEntries(Object.keys(modalMethods)
  .map((name) => [name, Object.getOwnPropertyDescriptor(dialogPrototype, name)]));
const savedFetch = globalThis.fetch;
const savedActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;

let container;
let root;
let readTasks;
let writeTask;

function response(status, body) {
  return { status, ok: status < 400, json: async () => body };
}

function taskResponse(tasks, total = tasks.length) {
  return response(200, {
    tasks,
    has_tasks: total > 0,
    total_count: total,
    matching_count: tasks.length,
  });
}

function writes() {
  return fetch.mock.calls.filter(([, options]) => options.method !== 'GET');
}

function button(label, scope = container) {
  const result = Array.from(scope.querySelectorAll('button'))
    .find((candidate) => (candidate.getAttribute('aria-label') ?? candidate.textContent.trim()) === label);
  expect(result).toBeDefined();
  return result;
}

async function click(target) {
  await act(async () => target.click());
}

async function changeField(input, value) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set;
  await act(async () => {
    setter.call(input, value);
    const eventType = input.tagName === 'SELECT' ? 'change' : 'input';
    input.dispatchEvent(new Event(eventType, { bubbles: true }));
  });
}

async function renderWorkspace(account = 'test-account') {
  await act(async () => {
    root.render(
      <StrictMode><TaskWorkspace key={account} onSessionLost={jest.fn()} /></StrictMode>,
    );
  });
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const [name, value] of Object.entries(modalMethods)) {
    Object.defineProperty(dialogPrototype, name, { configurable: true, value });
  }
  readTasks = jest.fn().mockResolvedValue(taskResponse([task]));
  writeTask = jest.fn();
  globalThis.fetch = jest.fn((path, options) => (options.method === 'GET'
    ? readTasks(path, options) : writeTask(path, options)));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  globalThis.fetch = savedFetch;
  globalThis.IS_REACT_ACT_ENVIRONMENT = savedActEnvironment;
  for (const [name, descriptor] of Object.entries(originalMethods)) {
    if (descriptor) {
      Object.defineProperty(dialogPrototype, name, descriptor);
    } else {
      Reflect.deleteProperty(dialogPrototype, name);
    }
  }
});

/** FEAT-001 TASK-006 AC-011: Reject invalid drafts without a write and focus the first error. */
test('rejects unsupported text and moves focus to the next invalid field', async () => {
  await renderWorkspace();
  const opener = button('Create task');
  await click(opener);
  const dialog = container.querySelector('dialog[open]');
  const title = dialog.querySelector('[name="title"]');
  const description = dialog.querySelector('[name="description"]');
  expect(document.activeElement).toBe(title);
  await changeField(title, '   ');
  await changeField(description, 'Invalid\u0000text');
  await click(button('Create task', dialog));

  expect(title.getAttribute('aria-invalid')).toBe('true');
  expect(description.getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(title);
  await changeField(title, 'Valid title');
  await click(button('Create task', dialog));
  expect(title.getAttribute('aria-invalid')).toBeNull();
  expect(document.activeElement).toBe(description);
  expect(writes()).toHaveLength(0);
  await click(button('Cancel', dialog));
  expect(container.querySelector('dialog')).toBeNull();
  expect(document.activeElement).toBe(opener);
});

/** FEAT-001 TASK-006 AC-011: Keep a pending edit singular and map sanitized field errors. */
test('blocks repeat saves and retains edit input after a server validation error', async () => {
  let settleWrite;
  writeTask.mockImplementation(() => new Promise((resolve) => { settleWrite = resolve; }));
  await renderWorkspace();
  await click(button(`Edit ${task.title}`));
  const dialog = container.querySelector('dialog[open]');
  const title = dialog.querySelector('[name="title"]');
  expect(title.value).toBe(task.title);
  await changeField(title, 'Updated meeting notes');
  await click(button('Save changes', dialog));
  const saving = button('Saving…', dialog);
  expect(saving.getAttribute('aria-disabled')).toBe('true');
  expect(title.readOnly).toBe(true);
  await click(saving);
  await click(button('Cancel', dialog));
  expect(writes()).toHaveLength(1);
  const [[path, options]] = writes();
  expect(path).toBe(`/api/tasks/${task.id}`);
  expect(options.method).toBe('PATCH');
  expect(JSON.parse(options.body).title).toBe('Updated meeting notes');

  await act(async () => settleWrite(response(422, {
    fields: ['title', 'synthetic-unknown-field'], detail: 'synthetic-error-marker',
  })));
  expect(title.value).toBe('Updated meeting notes');
  expect(title.readOnly).toBe(false);
  expect(title.getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(title);
  expect(dialog.textContent).toContain('Enter a valid title.');
  expect(dialog.textContent).not.toMatch(/synthetic-(unknown-field|error-marker)/u);
  expect(button('Save changes', dialog).getAttribute('aria-disabled')).toBeNull();
});

/** FEAT-001 TASK-006 AC-011: Replay the original once, then replace a rejected key. */
test('lets staff submit their revised draft with a new key after a retry conflict', async () => {
  writeTask.mockRejectedValueOnce(new Error('Synthetic network failure'))
    .mockResolvedValueOnce(response(409))
    .mockResolvedValueOnce(response(201, task));
  await renderWorkspace();
  await click(button('Create task'));
  const dialog = container.querySelector('dialog[open]');
  const title = dialog.querySelector('[name="title"]');
  await changeField(title, '  Original draft  ');
  await click(button('Create task', dialog));
  expect(dialog.querySelector('[role="alert"]').textContent).toContain('Retry the original save');
  await changeField(title, 'Revised draft');
  await click(button('Retry original save', dialog));
  expect(title.value).toBe('Revised draft');
  expect(dialog.textContent).toContain('This submission can no longer be retried.');
  expect(container.textContent).not.toContain('Task created.');
  await click(button('Create task', dialog));

  expect(writes()).toHaveLength(3);
  const [first, retry, next] = writes().map(([, options]) => options);
  expect(retry.headers['Idempotency-Key']).toBe(first.headers['Idempotency-Key']);
  expect(retry.headers['X-CSRF-Protection']).toBe('1');
  expect(retry.body).toBe(first.body);
  expect(JSON.parse(retry.body).title).toBe('Original draft');
  expect(next.headers['Idempotency-Key']).not.toBe(first.headers['Idempotency-Key']);
  expect(JSON.parse(next.body).title).toBe('Revised draft');
  expect(container.querySelector('dialog')).toBeNull();
  expect(container.textContent).toContain('Task created.');
});

/** FEAT-001 TASK-006 AC-011: Confirm deletion, retry writes, and retry failed refreshes as reads. */
test('keeps delete failure separate from a failed reload after committed deletion', async () => {
  writeTask.mockResolvedValueOnce(response(503, { detail: 'synthetic-database-marker' }))
    .mockResolvedValueOnce(response(204));
  await renderWorkspace();
  const opener = button(`Delete ${task.title}`);
  await click(opener);
  let dialog = container.querySelector('dialog[open]');
  expect(dialog.textContent).toContain(task.title);
  expect(document.activeElement).toBe(button('Cancel', dialog));
  await click(button('Cancel', dialog));
  expect(writes()).toHaveLength(0);
  expect(document.activeElement).toBe(opener);

  await click(opener);
  dialog = container.querySelector('dialog[open]');
  await click(button('Delete permanently', dialog));
  expect(dialog.querySelector('[role="alert"]').textContent).toContain('confirm the deletion');
  expect(container.textContent).not.toContain('synthetic-database-marker');
  expect(container.textContent).not.toContain('Task deleted.');

  readTasks.mockResolvedValueOnce(response(503));
  await click(button('Delete permanently', dialog));
  expect(container.querySelector('dialog')).toBeNull();
  expect(container.textContent).toContain('Task deleted.');
  expect(container.querySelector('[role="alert"]').textContent).toContain('list may be out of date');
  expect(writes().map(([path, options]) => [path, options.method])).toEqual([
    [`/api/tasks/${task.id}`, 'DELETE'], [`/api/tasks/${task.id}`, 'DELETE'],
  ]);

  readTasks.mockResolvedValueOnce(taskResponse([]));
  await click(button('Retry loading'));
  expect(writes()).toHaveLength(2);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain('No tasks yet');
  expect(container.textContent).not.toContain(task.title);
});

function filters() {
  const panel = container.querySelector('[role="search"]');
  const title = panel.querySelector('input');
  const [status, priority] = panel.querySelectorAll('select');
  return { title, status, priority };
}

function criteriaSent() {
  const [path] = readTasks.mock.lastCall;
  return Object.fromEntries(new URL(path, window.location.origin).searchParams);
}

/** e70813cfccdf4a9db6960cd7995b5973 TASK-002 AC-003: Clear each criterion and restore focus. */
test('changes and clears only the intended criteria, and resets on a fresh entry', async () => {
  await renderWorkspace();
  const { title, status, priority } = filters();
  await changeField(title, '  report & 100%  ');
  await changeField(status, 'Active');
  await changeField(priority, 'High');
  expect(criteriaSent()).toEqual({ query: 'report & 100%', status: 'Active', priority: 'High' });

  await click(button('Clear Priority: High'));
  expect(document.activeElement).toBe(priority);
  expect(criteriaSent()).toEqual({ query: 'report & 100%', status: 'Active' });
  await click(button('Clear Title: report & 100%'));
  expect(document.activeElement).toBe(title);
  expect(criteriaSent()).toEqual({ status: 'Active' });
  await click(button('Clear Status: Active'));
  expect(document.activeElement).toBe(status);
  expect(criteriaSent()).toEqual({});

  await changeField(title, 'notes');
  await changeField(status, 'Completed');
  await changeField(priority, 'Low');
  await click(button('Clear all'));
  expect(document.activeElement).toBe(title);
  expect([title.value, status.value, priority.value]).toEqual(['', 'All', '']);
  expect(readTasks.mock.lastCall[0]).toBe('/api/tasks');

  await changeField(title, 'private query');
  await renderWorkspace('another-account');
  expect(filters().title.value).toBe('');
  expect(criteriaSent()).toEqual({});
});

/** e70813cfccdf4a9db6960cd7995b5973 TASK-002 AC-004: Announce only the current read state. */
test('keeps the current criteria on failure and rejects a superseded response', async () => {
  await renderWorkspace();
  const { title } = filters();
  const count = container.querySelector('.task-count[role="status"]');
  expect(count.textContent).toBe('1 task');

  let settleOldRead;
  readTasks.mockImplementationOnce(() => new Promise((resolve) => { settleOldRead = resolve; }));
  await changeField(title, 'old');
  const [, { signal }] = readTasks.mock.lastCall;
  expect(container.textContent).toContain('Loading your tasks…');
  expect(count.textContent).toBe('');
  expect(container.querySelector('table')).toBeNull();

  readTasks.mockResolvedValueOnce(response(503));
  await changeField(title, 'current');
  await act(async () => settleOldRead(taskResponse([task])));
  expect(signal.aborted).toBe(true);
  expect(container.querySelector('[role="alert"]').textContent).toContain('couldn’t load');
  expect(container.querySelector('table')).toBeNull();
  expect(container.textContent).not.toMatch(/No (matching tasks|tasks yet)/);
  expect(title.value).toBe('current');

  readTasks.mockResolvedValueOnce(taskResponse([], 1));
  await click(button('Retry loading'));
  expect(criteriaSent()).toEqual({ query: 'current' });
  expect(count.textContent).toBe('0 of 1 task');
  expect(container.querySelector('.list-empty [role="status"]').textContent)
    .toBe('No matching tasks');
  readTasks.mockResolvedValueOnce(taskResponse([]));
  await click(button('Clear search and filters'));
  expect(document.activeElement).toBe(title);
  expect(count.textContent).toBe('0 tasks');
  expect(container.textContent).toContain('No tasks yet');
  expect(button('Create task', container.querySelector('.list-empty'))).toBeDefined();
});

/** e70813cfccdf4a9db6960cd7995b5973 TASK-002 AC-005: Refresh status and delete writes in place. */
test('refreshes the active selection on writes without rendering a superseded refresh', async () => {
  const completed = { ...task, status: 'Completed' };
  await renderWorkspace();
  const { status } = filters();
  await changeField(status, 'Active');
  let settleRefresh;
  readTasks.mockImplementationOnce(() => new Promise((resolve) => { settleRefresh = resolve; }));
  writeTask.mockResolvedValueOnce(response(200));
  await click(button(`Complete ${task.title}`));
  const [, { signal }] = readTasks.mock.lastCall;
  expect(criteriaSent()).toEqual({ status: 'Active' });
  expect(container.textContent).toContain('Task completed.');

  readTasks.mockResolvedValueOnce(taskResponse([completed]));
  await changeField(status, 'Completed');
  await act(async () => settleRefresh(taskResponse([], 1)));
  expect(signal.aborted).toBe(true);

  await click(button(`Delete ${task.title}`));
  readTasks.mockResolvedValueOnce(response(503));
  writeTask.mockResolvedValueOnce(response(204));
  await click(button('Delete permanently'));
  expect(document.activeElement).toBe(container.querySelector('#task-list-heading'));
  expect(container.textContent).toContain('Task deleted.');
  expect(container.textContent).not.toContain(task.title);
  expect(container.querySelector('[role="alert"]').textContent).toContain('couldn’t load');
  readTasks.mockResolvedValueOnce(taskResponse([]));
  await click(button('Retry loading'));
  expect(criteriaSent()).toEqual({ status: 'Completed' });
  expect(writes()).toHaveLength(2);
  expect(container.textContent).toContain('No tasks yet');
});

/** e70813cfccdf4a9db6960cd7995b5973 TASK-002 AC-005: Finish a write after its row unmounts. */
test('acknowledges an in-flight completion after the criteria change and refetches that selection', async () => {
  await renderWorkspace();
  const { status } = filters();
  await changeField(status, 'Active');
  let settleWrite;
  writeTask.mockImplementationOnce(() => new Promise((resolve) => { settleWrite = resolve; }));
  await click(button(`Complete ${task.title}`));

  readTasks.mockResolvedValueOnce(taskResponse([], 1));
  await changeField(status, 'Completed');
  expect(container.textContent).toContain('No matching tasks');

  readTasks.mockResolvedValueOnce(taskResponse([{ ...task, status: 'Completed' }]));
  await act(async () => settleWrite(response(200)));
  expect(criteriaSent()).toEqual({ status: 'Completed' });
  expect(container.textContent).toContain('Task completed.');
  const reopen = button(`Reopen ${task.title}`);
  reopen.focus();

  writeTask.mockResolvedValueOnce(response(200));
  readTasks.mockResolvedValueOnce(taskResponse([], 1));
  await click(reopen);
  expect(criteriaSent()).toEqual({ status: 'Completed' });
  expect(container.textContent).toContain('Task reopened.');
  expect(container.textContent).toContain('No matching tasks');
  expect(document.activeElement).toBe(container.querySelector('#task-list-heading'));
});

/** e70813cfccdf4a9db6960cd7995b5973 TASK-002 AC-005: Recover a write failure after filtering. */
test('announces a failed status write after its row unmounts and restores its retry', async () => {
  await renderWorkspace();
  const { status } = filters();
  await changeField(status, 'Active');
  let settleWrite;
  writeTask.mockImplementationOnce(() => new Promise((resolve) => { settleWrite = resolve; }));
  await click(button(`Complete ${task.title}`));

  readTasks.mockResolvedValueOnce(taskResponse([], 1));
  await changeField(status, 'Completed');
  expect(container.querySelector('table')).toBeNull();
  await act(async () => settleWrite(response(503)));
  const alert = container.querySelector('[role="alert"]');
  expect(alert.textContent).toContain('We couldn’t confirm the status change.');
  expect(alert.textContent).toContain('adjusting your filters');
  expect(criteriaSent()).toEqual({ status: 'Completed' });

  await changeField(status, 'Active');
  const retry = button(`Retry complete ${task.title}`);
  expect(retry.getAttribute('aria-describedby')).toBe(alert.id);
  writeTask.mockResolvedValueOnce(response(200));
  readTasks.mockResolvedValueOnce(taskResponse([], 1));
  await click(retry);
  expect(writes()).toHaveLength(2);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain('Task completed.');
  expect(criteriaSent()).toEqual({ status: 'Active' });
});

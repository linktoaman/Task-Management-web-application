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
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function renderWorkspace() {
  await act(async () => {
    root.render(<StrictMode><TaskWorkspace onSessionLost={jest.fn()} /></StrictMode>);
  });
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const [name, value] of Object.entries(modalMethods)) {
    Object.defineProperty(dialogPrototype, name, { configurable: true, value });
  }
  readTasks = jest.fn().mockResolvedValue(response(200, { tasks: [task] }));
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

  readTasks.mockResolvedValueOnce(response(200, { tasks: [] }));
  await click(button('Retry loading'));
  expect(writes()).toHaveLength(2);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain('No tasks yet');
  expect(container.textContent).not.toContain(task.title);
});

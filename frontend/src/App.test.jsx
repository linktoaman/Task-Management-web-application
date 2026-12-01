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
  return { status: 200, ok: true, json: async () => ({ tasks }) };
}

async function renderApp() {
  await act(async () => {
    root.render(<StrictMode><App /></StrictMode>);
  });
}

async function clickButton(label) {
  const button = Array.from(container.querySelectorAll('button'))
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
  expect(container.querySelector('[role="status"]').textContent).toBe('0 tasks');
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
    container.querySelector('#new-task-title').value = 'Private draft';

    fetch.mockResolvedValue({ status: 401, ok: false });
    await act(async () => jest.advanceTimersByTimeAsync(30_000));

    expect(fetch).toHaveBeenLastCalledWith('/auth/session', expect.any(Object));
    expect(container.querySelector('#create-task-form')).toBeNull();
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
  expect(document.activeElement).toBe(container.querySelector('#new-task-title'));
  await clickButton('Cancel');
  expect(document.activeElement).toBe(emptyButton);

  await clickButton('Create task');
  container.querySelector('#new-task-title').value = task.title;
  mockSignedIn((path, { method }) => (method === 'POST'
    ? { status: 201, ok: true }
    : tasksResponse([task])));
  await clickButton('Save task');

  expect(fetch).toHaveBeenCalledWith('/api/tasks', expect.objectContaining({
    method: 'POST',
    credentials: 'same-origin',
    body: JSON.stringify({ title: task.title }),
    headers: expect.objectContaining({
      'Content-Type': 'application/json',
      'X-CSRF-Protection': '1',
      'Idempotency-Key': expect.any(String),
    }),
  }));
  expect(container.querySelector('#create-task-form')).toBeNull();
  expect(container.textContent).toContain(task.title);
});

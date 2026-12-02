/** @jest-environment jsdom */

import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import TaskWorkspace from '../TaskWorkspace.jsx';

const task = {
  id: '73b91fd5-c302-4739-8d06-4f60315933eb',
  title: 'Review 100%_ draft',
  description: null,
  due_date: null,
  priority: 'High',
  status: 'Active',
};
const savedFetch = globalThis.fetch;
const savedActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;

let container;
let root;
let readTasks;
let writeTask;

function response(status, body) {
  return { status, ok: status < 400, json: jest.fn().mockResolvedValue(body) };
}

function taskList(tasks, total = tasks.length) {
  return response(200, {
    tasks,
    has_tasks: total > 0,
    total_count: total,
    matching_count: tasks.length,
  });
}

function button(name) {
  const match = Array.from(container.querySelectorAll('button')).find(
    (element) => (element.getAttribute('aria-label') ?? element.textContent.trim()) === name,
  );
  expect(match).toBeDefined();
  return match;
}

function searchControls() {
  const labels = Array.from(container.querySelectorAll('[role="search"] label'));
  const [title, status, priority] = labels;
  expect(title.textContent).toBe('Search by title');
  expect(status.textContent).toMatch(/^Status/);
  expect(priority.textContent).toMatch(/^Priority/);
  return { title: title.control, status: status.control, priority: priority.control };
}

function expectLastCriteria(criteria) {
  const [path, options] = readTasks.mock.lastCall;
  const url = new URL(path, window.location.origin);
  expect(url.pathname).toBe('/api/tasks');
  expect(options).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });
  expect(Array.from(url.searchParams.entries()).sort()).toEqual(Object.entries(criteria).sort());
}

async function change(control, value) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set;
  await act(async () => {
    setter.call(control, value);
    const type = control.tagName === 'SELECT' ? 'change' : 'input';
    control.dispatchEvent(new Event(type, { bubbles: true }));
  });
}

async function press(name) {
  const control = button(name);
  control.focus();
  await act(async () => control.click());
}

async function renderWorkspace() {
  await act(async () => {
    root.render(<StrictMode><TaskWorkspace onSessionLost={jest.fn()} /></StrictMode>);
  });
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  readTasks = jest.fn().mockResolvedValue(taskList([task]));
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
  jest.restoreAllMocks();
  globalThis.fetch = savedFetch;
  globalThis.IS_REACT_ACT_ENVIRONMENT = savedActEnvironment;
});

/** FEAT-002 TASK-003 AC-006: Send the API criteria only, and render the server's selection. */
test('sends independent, literal criteria without filtering locally or persisting search text', async () => {
  const route = window.location.href;
  const persist = jest.spyOn(Storage.prototype, 'setItem');
  const push = jest.spyOn(window.history, 'pushState');
  const replace = jest.spyOn(window.history, 'replaceState');
  await renderWorkspace();
  expect(readTasks.mock.lastCall[0]).toBe('/api/tasks');
  const { title, status, priority } = searchControls();

  await change(status, 'Completed');
  expectLastCriteria({ status: 'Completed' });
  await change(priority, 'High');
  const serverSelection = { ...task, title: 'Server selection', status: 'Completed' };
  readTasks.mockResolvedValueOnce(taskList([serverSelection], 5));
  await change(title, '  rEvIeW %_ &  ');
  expectLastCriteria({ query: 'rEvIeW %_ &', status: 'Completed', priority: 'High' });
  expect(container.querySelector('tbody').textContent).toContain(serverSelection.title);
  expect(container.querySelector('.task-count[role="status"]').textContent).toBe('1 of 5 tasks');

  await press('Clear Status: Completed');
  expect(document.activeElement).toBe(status);
  expectLastCriteria({ query: 'rEvIeW %_ &', priority: 'High' });
  await press('Clear Title: rEvIeW %_ &');
  expect(document.activeElement).toBe(title);
  expectLastCriteria({ priority: 'High' });
  await press('Clear all');
  expect(document.activeElement).toBe(title);
  expect(readTasks.mock.lastCall[0]).toBe('/api/tasks');
  expect(window.location.href).toBe(route);
  expect(persist).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

/** FEAT-002 TASK-003 AC-006: Ignore stale failure and distinguish both empty states. */
test('keeps current announcements when a superseded request fails', async () => {
  readTasks.mockResolvedValue(taskList([]));
  await renderWorkspace();
  const { title } = searchControls();
  const liveText = () => Array.from(container.querySelectorAll('[role="status"]'))
    .map((region) => region.textContent);
  expect(container.querySelector('[role="status"] h3').textContent).toBe('No tasks yet');

  let settleOldRead;
  readTasks.mockImplementationOnce(() => new Promise((resolve) => { settleOldRead = resolve; }));
  await change(title, 'superseded');
  const [, { signal }] = readTasks.mock.lastCall;
  expect(liveText()).toContain('Loading your tasks…');
  expect(container.querySelector('.task-count').textContent).toBe('');
  expect(container.textContent).not.toMatch(/No tasks yet|No matching tasks/);

  readTasks.mockResolvedValueOnce(taskList([], 2));
  await change(title, 'current');
  await act(async () => settleOldRead(response(503, { detail: 'internal diagnostic marker' })));
  expect(signal.aborted).toBe(true);
  expect(title.value).toBe('current');
  expect(liveText()).toEqual(expect.arrayContaining(['0 of 2 tasks', 'No matching tasks']));
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

/** FEAT-002 TASK-003 AC-006: Retry only the read after a committed write and failed refresh. */
test('keeps combined criteria and hides server diagnostics on refresh failure', async () => {
  await renderWorkspace();
  const { title, status, priority } = searchControls();
  await change(title, 'review');
  await change(status, 'Active');
  await change(priority, 'High');

  const failure = response(503, { detail: 'internal diagnostic marker' });
  readTasks.mockResolvedValueOnce(failure);
  writeTask.mockResolvedValueOnce(response(200));
  await press(`Complete ${task.title}`);
  const criteria = { query: 'review', status: 'Active', priority: 'High' };
  expectLastCriteria(criteria);
  expect(writeTask).toHaveBeenCalledTimes(1);
  expect(writeTask).toHaveBeenCalledWith(`/api/tasks/${task.id}`, expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ status: 'Completed' }),
  }));
  expect(container.textContent).toContain('Task completed.');
  expect(container.querySelector('[role="alert"]').textContent).toContain('couldn’t load');
  expect(container.querySelector('table')).toBeNull();
  expect(container.textContent).not.toMatch(/internal diagnostic marker|No matching tasks/);
  expect(failure.json).not.toHaveBeenCalled();

  readTasks.mockResolvedValueOnce(taskList([], 1));
  await press('Retry loading');
  expectLastCriteria(criteria);
  expect(writeTask).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector('.list-empty [role="status"]').textContent)
    .toBe('No matching tasks');
});

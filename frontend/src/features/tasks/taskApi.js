export const DEFAULT_CRITERIA = Object.freeze({ query: '', status: 'All', priority: '' });

export function isRestricted({ query, status, priority }) {
  return Boolean(query.trim() || status !== DEFAULT_CRITERIA.status || priority);
}

async function request(path, { method = 'GET', signal, body, key } = {}) {
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') {
    headers['X-CSRF-Protection'] = '1';
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (key !== undefined) {
    headers['Idempotency-Key'] = key;
  }

  return fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    mode: 'same-origin',
    redirect: 'error',
    signal,
    body: JSON.stringify(body),
  });
}

async function read(path, options) {
  const response = await request(path, options);
  if (!response.ok && response.status !== 401) {
    throw new Error('Taskbook request failed');
  }
  return response;
}

export async function loadSession(signal) {
  const response = await read('/auth/session', { signal });
  if (response.status === 401) {
    return null;
  }
  const { account_id: accountId } = await response.json();
  if (typeof accountId !== 'string' || accountId.length === 0) {
    throw new Error('Invalid session response');
  }
  return accountId;
}

export async function loadTasks({ query, status, priority }, signal) {
  const params = new URLSearchParams();
  const title = query.trim();
  if (title) {
    params.set('query', title);
  }
  if (status !== DEFAULT_CRITERIA.status) {
    params.set('status', status);
  }
  if (priority) {
    params.set('priority', priority);
  }
  const search = params.toString();
  const response = await read(search ? `/api/tasks?${search}` : '/api/tasks', { signal });
  if (response.status === 401) {
    return { kind: 'signed-out' };
  }
  const {
    tasks, has_tasks: hasTasks, total_count: totalCount, matching_count: matchingCount,
  } = await response.json();
  if (!Array.isArray(tasks) || typeof hasTasks !== 'boolean'
    || !Number.isInteger(totalCount) || !Number.isInteger(matchingCount)
    || matchingCount < 0 || totalCount < matchingCount) {
    throw new Error('Invalid task list');
  }
  return { kind: 'ready', tasks, hasTasks, totalCount, matchingCount };
}

export async function signOut() {
  await read('/auth/sign-out', { method: 'POST' });
}

async function write(path, options, expectedStatus) {
  const response = await request(path, options);
  switch (response.status) {
    case expectedStatus: return { kind: 'saved' };
    case 401: return { kind: 'signed-out' };
    case 404: return { kind: 'missing' };
    case 409: return { kind: 'conflict' };
    case 422: {
      const payload = await response.json().catch(() => null);
      const fields = Array.isArray(payload?.fields) ? payload.fields : [];
      return { kind: 'invalid', fields };
    }
    default:
      return { kind: response.status >= 400 && response.status < 500 ? 'rejected' : 'uncertain' };
  }
}

function taskPath(taskId) {
  return `/api/tasks/${encodeURIComponent(taskId)}`;
}

export function createTask(body, key, signal) {
  return write('/api/tasks', {
    method: 'POST', signal, body, key,
  }, 201);
}

export function updateTask(taskId, body, signal) {
  return write(taskPath(taskId), { method: 'PATCH', signal, body }, 200);
}

export function deleteTask(taskId, signal) {
  return write(taskPath(taskId), { method: 'DELETE', signal }, 204);
}

async function request(path, { method = 'GET', signal, body, key } = {}) {
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') {
    headers['X-CSRF-Protection'] = '1';
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = key;
  }

  const response = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    mode: 'same-origin',
    redirect: 'error',
    signal,
    body: JSON.stringify(body),
  });

  if (!response.ok && response.status !== 401) {
    throw new Error('Taskbook request failed');
  }
  return response;
}

export async function loadSession(signal) {
  const response = await request('/auth/session', { signal });
  if (response.status === 401) {
    return null;
  }
  const { account_id: accountId } = await response.json();
  if (typeof accountId !== 'string' || accountId.length === 0) {
    throw new Error('Invalid session response');
  }
  return accountId;
}

export async function loadTasks(signal) {
  const response = await request('/api/tasks', { signal });
  if (response.status === 401) {
    return { kind: 'signed-out' };
  }
  const { tasks } = await response.json();
  if (!Array.isArray(tasks)) {
    throw new Error('Invalid task list');
  }
  return { kind: 'ready', tasks };
}

export async function signOut() {
  await request('/auth/sign-out', { method: 'POST' });
}

export async function createTask(title, key, signal) {
  const response = await request('/api/tasks', {
    method: 'POST', signal, body: { title }, key,
  });
  return response.status !== 401;
}

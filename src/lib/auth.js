// Client-side auth: access JWT lives in memory only (15 min); the
// httpOnly refresh cookie + mr_csrf cookie drive silent refresh.

let accessToken = null;

const csrfCookie = () =>
  document.cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith('mr_csrf='))
    ?.split('=')[1] ?? '';

// fetch wrapper: attaches Bearer, retries once after a silent refresh
// on 401. If the session is truly dead it fires 'bg:unauthorized'.
export async function apiFetch(path, options = {}, retry = true) {
  const res = await fetch(path, {
    ...options,
    headers: {
      ...(options.headers ?? {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    credentials: 'same-origin',
  });
  if (res.status === 401 && retry) {
    const ok = await tryRefresh();
    if (ok) return apiFetch(path, options, false);
    accessToken = null;
    window.dispatchEvent(new Event('bg:unauthorized'));
  }
  return res;
}

export async function login(email, password) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error('credenciales inválidas');
  const data = await res.json();
  accessToken = data.access_token;
  return data.usuario;
}

// Concurrent 401s share the same refresh cookie — a second POST with
// the old token triggers the backend's family reuse-detection and
// revokes the whole session. Dedupe: all callers await one refresh.
let refreshEnCurso = null;
export function tryRefresh() {
  refreshEnCurso ??= (async () => {
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { 'X-CSRF-Token': csrfCookie() },
      credentials: 'same-origin',
    }).catch(() => null);
    if (!res?.ok) return null;
    const data = await res.json();
    accessToken = data.access_token;
    return data.usuario;
  })().finally(() => {
    refreshEnCurso = null;
  });
  return refreshEnCurso;
}

export async function logout() {
  await fetch('/api/auth/logout', {
    method: 'POST',
    headers: { 'X-CSRF-Token': csrfCookie() },
    credentials: 'same-origin',
  }).catch(() => {});
  accessToken = null;
}

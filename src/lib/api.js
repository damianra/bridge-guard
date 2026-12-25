import { apiFetch } from './auth.js';

async function request(path, options) {
  const res = await apiFetch(path, options);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export function fetchProductos() {
  return request('/api/productos').catch(() => ({ productos: [], fallback: true }));
}

export function analizarPrompt(prompt, productoSeleccionado, offlineMode) {
  return request('/api/ai/analizar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, productoSeleccionado, offlineMode }),
  }).catch(() => ({
    response:
      'No se pudo contactar al gateway. Revisá que la API esté corriendo ' +
      'y reintentá. Nada fue enviado a servicios externos.',
    classification: null,
    motivoClasificacion: '',
    ruta: null,
    stats: { totalProtected: 0, byType: {} },
    urlProtocolo: '',
    offlineMode: !!offlineMode,
  }));
}

export function fetchHistorial(limit = 20, offset = 0, classification = '') {
  const cls = classification ? `&classification=${classification}` : '';
  return request(`/api/ai/historial?limit=${limit}&offset=${offset}${cls}`)
    .catch(() => ({ historial: [], fallback: true }));
}

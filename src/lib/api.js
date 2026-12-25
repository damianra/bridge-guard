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

// SSE variant: same POST but the server streams progress stages; each
// event hits onStage; resolves with the final `done` payload (same
// shape as analizarPrompt). Falls back to the friendly error payload.
export async function analizarPromptStream(prompt, productoSeleccionado, offlineMode, onStage) {
  try {
    const res = await apiFetch('/api/ai/analizar?stream=1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ prompt, productoSeleccionado, offlineMode }),
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let donePayload = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          const evt = JSON.parse(line.slice(6));
          if (evt.stage === 'done') donePayload = evt;
          else onStage?.(evt);
        }
      }
    }
    return donePayload ?? { response: 'La conexión se cerró sin respuesta.', classification: null, ruta: null };
  } catch {
    return {
      response:
        'No se pudo contactar al gateway. Revisá que la API esté corriendo ' +
        'y reintentá. Nada fue enviado a servicios externos.',
      classification: null,
      motivoClasificacion: '',
      ruta: null,
      stats: { totalProtected: 0, byType: {} },
      urlProtocolo: '',
      offlineMode: !!offlineMode,
    };
  }
}

export function fetchHistorial(limit = 20, offset = 0, classification = '') {
  const cls = classification ? `&classification=${classification}` : '';
  return request(`/api/ai/historial?limit=${limit}&offset=${offset}${cls}`)
    .catch(() => ({ historial: [], fallback: true }));
}

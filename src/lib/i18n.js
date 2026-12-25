// Minimal i18n — dictionary + useSyncExternalStore (no state lib per
// conventions). English default; 'bg:lang' localStorage persists.
import { useSyncExternalStore } from 'react';

const STRINGS = {
  en: {
    'app.tagline': 'Hybrid AI gateway — data traffic light',
    'app.checking': 'Checking session…',
    'app.signout': 'Sign out',
    'login.tagline': 'Hybrid AI gateway',
    'login.email': 'Email',
    'login.password': 'Password',
    'login.submit': 'Sign in',
    'login.error': 'Could not sign in',
    'analyzer.context': 'Product in context',
    'analyzer.noProduct': 'No product selected',
    'analyzer.productsFallback': 'Could not load products — you can still query, without context.',
    'analyzer.query': 'Assistant query',
    'analyzer.placeholder': 'Paste the supplier email or type your query…',
    'analyzer.offline': 'Simulate offline mode',
    'analyzer.sending': 'Analyzing…',
    'analyzer.send': 'Send to Assistant',
    'analyzer.sending_ellipsis': 'Sending…',
    'stage.analizando': 'Analyzing the prompt…',
    'stage.decision': 'Classification decided',
    'stage.contexto': 'Querying internal data…',
    'stage.protegiendo': 'Obfuscating sensitive data…',
    'stage.enviando_nube': 'Querying the cloud (obfuscated data)…',
    'stage.respondiendo_local': 'Answering locally…',
    'stage.decisionLine': 'Classification',
    'stage.route.nube': 'cloud',
    'stage.route.local': 'local',
    'stage.route.bloqueado': 'blocked',
    'result.simulated': 'Simulated response — the cloud did not answer',
    'result.localFallback': 'Local model unavailable — nothing left the machine',
    'result.gatewayError': 'Gateway error — nothing left the machine',
    'result.retry': 'Retry',
    'result.internalContext': 'Internal context',
    'result.protected': 'protected fields',
    'result.cloudPayload': 'This is what left to the cloud (obfuscated)',
    'result.protocol': 'View pricing protocol',
    'result.processedIn': 'Processed in',
    'history.title': 'History',
    'history.all': 'All',
    'history.emptyFilter': 'No results for this filter.',
    'history.empty': 'No queries logged yet.',
    'history.protected': 'protected',
    'history.loadMore': 'Load more',
    'semaforo.verde': 'Green — safe',
    'semaforo.amarillo': 'Yellow — data obfuscated',
    'semaforo.rojo': 'Red — never leaves the company',
    'semaforo.bloqueado': 'Blocked by security policy',
    'semaforo.local': 'Resolved locally',
    'semaforo.nube': 'Sent to cloud (obfuscated)',
    'color.VERDE': 'Green',
    'color.AMARILLO': 'Yellow',
    'color.ROJO': 'Red',
    'color.BLOQUEADO': 'Blocked',
    'api.closed': 'The connection closed with no response.',
    'api.unreachable':
      'Could not reach the gateway. Check that the API is running ' +
      'and retry. Nothing was sent to external services.',
  },
  es: {
    'app.tagline': 'Gateway de IA híbrida — semáforo de datos',
    'app.checking': 'Verificando sesión…',
    'app.signout': 'Salir',
    'login.tagline': 'Gateway de IA híbrida',
    'login.email': 'Email',
    'login.password': 'Contraseña',
    'login.submit': 'Ingresar',
    'login.error': 'No se pudo iniciar sesión',
    'analyzer.context': 'Producto en contexto',
    'analyzer.noProduct': 'Sin producto seleccionado',
    'analyzer.productsFallback': 'No se pudieron cargar los productos — podés consultar igual, sin contexto.',
    'analyzer.query': 'Consulta al asistente',
    'analyzer.placeholder': 'Pegá el correo del proveedor o escribí tu consulta…',
    'analyzer.offline': 'Simular modo offline',
    'analyzer.sending': 'Analizando…',
    'analyzer.send': 'Enviar al Asistente',
    'analyzer.sending_ellipsis': 'Enviando…',
    'stage.analizando': 'Analizando el prompt…',
    'stage.decision': 'Clasificación decidida',
    'stage.contexto': 'Consultando datos internos…',
    'stage.protegiendo': 'Ofuscando datos sensibles…',
    'stage.enviando_nube': 'Consultando la nube (datos ofuscados)…',
    'stage.respondiendo_local': 'Respondiendo localmente…',
    'stage.decisionLine': 'Clasificación',
    'stage.route.nube': 'nube',
    'stage.route.local': 'local',
    'stage.route.bloqueado': 'bloqueado',
    'result.simulated': 'Respuesta simulada — la nube no respondió',
    'result.localFallback': 'Modelo local no disponible — nada salió de la máquina',
    'result.gatewayError': 'Error del gateway — nada salió de la máquina',
    'result.retry': 'Reintentar',
    'result.internalContext': 'Contexto interno',
    'result.protected': 'datos protegidos',
    'result.cloudPayload': 'Esto es lo que salió a la nube (ofuscado)',
    'result.protocol': 'Ver protocolo de precios',
    'result.processedIn': 'Procesado en',
    'history.title': 'Historial',
    'history.all': 'Todos',
    'history.emptyFilter': 'Sin resultados para este filtro.',
    'history.empty': 'Todavía no hay consultas registradas.',
    'history.protected': 'protegidos',
    'history.loadMore': 'Cargar más',
    'semaforo.verde': 'Verde — seguro',
    'semaforo.amarillo': 'Amarillo — datos ofuscados',
    'semaforo.rojo': 'Rojo — no sale de la empresa',
    'semaforo.bloqueado': 'Bloqueado por política de seguridad',
    'semaforo.local': 'Resuelto local',
    'semaforo.nube': 'Enviado a nube (ofuscado)',
    'color.VERDE': 'Verde',
    'color.AMARILLO': 'Amarillo',
    'color.ROJO': 'Rojo',
    'color.BLOQUEADO': 'Bloqueado',
    'api.closed': 'La conexión se cerró sin respuesta.',
    'api.unreachable':
      'No se pudo contactar al gateway. Revisá que la API esté corriendo ' +
      'y reintentá. Nada fue enviado a servicios externos.',
  },
};

const listeners = new Set();
let lang = localStorage.getItem('bg:lang') === 'es' ? 'es' : 'en';
document.documentElement.lang = lang;

export function getLang() {
  return lang;
}

export function setLang(next) {
  lang = next === 'es' ? 'es' : 'en';
  localStorage.setItem('bg:lang', lang);
  document.documentElement.lang = lang;
  listeners.forEach((fn) => fn());
}

export function useLang() {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    getLang,
  );
}

export function t(key) {
  return STRINGS[lang][key] ?? STRINGS.en[key] ?? key;
}

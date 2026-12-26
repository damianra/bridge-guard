import { useEffect, useState } from 'react';
import { Send, ShieldCheck, ExternalLink, History, WifiOff, PackageSearch } from 'lucide-react';
import { fetchProductos, analizarPromptStream, fetchHistorial } from '../lib/api.js';
import { t, useLang } from '../lib/i18n.js';
import SemaforoIndicator from './SemaforoIndicator.jsx';

export default function Analyzer() {
  useLang();
  const [productos, setProductos] = useState([]);
  const [productosFallback, setProductosFallback] = useState(false);
  const [skuSel, setSkuSel] = useState('');
  const [prompt, setPrompt] = useState('');
  const [resultado, setResultado] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);
  const [historial, setHistorial] = useState([]);
  const [filtroHistorial, setFiltroHistorial] = useState('');
  const [hayMas, setHayMas] = useState(false);
  const [etapa, setEtapa] = useState('');
  const PAGE = 20;

  const ETAPA_LABEL = {
    analizando: t('stage.analizando'),
    decision: t('stage.decision'),
    contexto: t('stage.contexto'),
    protegiendo: t('stage.protegiendo'),
    enviando_nube: t('stage.enviando_nube'),
    respondiendo_local: t('stage.respondiendo_local'),
  };

  const cargarHistorial = async (offset = 0, append = false, filtro = filtroHistorial) => {
    const d = await fetchHistorial(PAGE, offset, filtro);
    setHistorial((prev) => (append ? [...prev, ...d.historial] : d.historial));
    setHayMas(d.historial.length === PAGE);
  };

  useEffect(() => {
    fetchProductos().then((d) => {
      setProductos(d.productos);
      setProductosFallback(d.fallback);
    });
    cargarHistorial();
  }, []);

  const productoSel = productos.find((p) => p.sku === skuSel) ?? null;

  const enviar = async () => {
    setCargando(true);
    setEtapa(t('analyzer.sending_ellipsis'));
    const res = await analizarPromptStream(prompt, productoSel, offlineMode, (e) => {
      setEtapa(
        e.stage === 'decision'
          ? `${t('stage.decisionLine')}: ${t(`color.${e.color}`)} → ${t(e.ruta === 'NUBE' ? 'stage.route.nube' : 'stage.route.local')}`
          : (ETAPA_LABEL[e.stage] ?? e.stage),
      );
    });
    setResultado(res);
    setCargando(false);
    setEtapa('');
    cargarHistorial();
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-6">
        <div className="rounded-2xl bg-white ring-1 ring-stone-200 shadow-sm p-6 space-y-4">
          <div>
            <label className="block text-sm font-semibold text-stone-700 mb-1">
              {t('analyzer.context')}
            </label>
            <select
              value={skuSel}
              onChange={(e) => setSkuSel(e.target.value)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="">{t('analyzer.noProduct')}</option>
              {productos.map((p) => (
                <option key={p.sku} value={p.sku}>
                  {p.sku} — {p.nombre}
                </option>
              ))}
            </select>
            {productosFallback && (
              <p className="mt-2 text-xs text-amber-600 flex items-center gap-1">
                <PackageSearch className="w-3.5 h-3.5" />
                {t('analyzer.productsFallback')}
              </p>
            )}
          </div>

          <div>
            <label className="block text-sm font-semibold text-stone-700 mb-1">
              {t('analyzer.query')}
            </label>
            <textarea
              data-testid="prompt-input"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={6}
              placeholder={t('analyzer.placeholder')}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-y"
            />
          </div>

          <div className="flex items-center justify-between gap-4 flex-wrap">
            <label className="flex items-center gap-2 text-sm text-stone-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={offlineMode}
                onChange={(e) => setOfflineMode(e.target.checked)}
                className="w-4 h-4 accent-emerald-600"
              />
              <WifiOff className="w-4 h-4" />
              {t('analyzer.offline')}
            </label>
            <button
              data-testid="send-button"
              onClick={enviar}
              disabled={!prompt.trim() || cargando}
              className="inline-flex items-center gap-2 rounded-full bg-emerald-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
            >
              <Send className="w-4 h-4" />
              {cargando ? t('analyzer.sending') : t('analyzer.send')}
            </button>
          </div>
          {cargando && etapa && (
            <p className="text-xs text-emerald-700 flex items-center gap-2 animate-pulse">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
              {etapa}
            </p>
          )}
        </div>

        {resultado && (
          <div data-testid="result" className="rounded-2xl bg-white ring-1 ring-stone-200 shadow-sm p-6 space-y-4">
            <SemaforoIndicator color={resultado.classification} ruta={resultado.ruta} />
            {resultado.simulado && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 text-amber-700 ring-1 ring-amber-200 px-3 py-1 text-xs font-semibold">
                {t('result.simulated')}
              </span>
            )}
            {resultado.esFallback && (
              <div className="flex items-center gap-2">
                <span data-testid="fallback-badge" className="inline-flex items-center gap-1.5 rounded-full bg-red-50 text-red-700 ring-1 ring-red-200 px-3 py-1 text-xs font-semibold">
                  {resultado.ruta === 'LOCAL'
                    ? t('result.localFallback')
                    : t('result.gatewayError')}
                </span>
                <button
                  type="button"
                  onClick={enviar}
                  disabled={cargando}
                  className="rounded-full bg-stone-100 text-stone-700 px-3 py-1 text-xs font-semibold hover:bg-stone-200 disabled:opacity-40 transition"
                >
                  {t('result.retry')}
                </button>
              </div>
            )}
            {resultado.motivoClasificacion && (
              <p className="text-xs text-stone-500">{resultado.motivoClasificacion}</p>
            )}

            <p data-testid="response" className="text-sm text-stone-800 whitespace-pre-wrap leading-relaxed">
              {resultado.response}
            </p>

            {resultado.analisis?.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 text-sky-700 ring-1 ring-sky-200 px-3 py-1 text-xs font-semibold">
                  {t('result.internalContext')}: {resultado.analisis.join(' + ')}
                </span>
              </div>
            )}

            {resultado.stats?.totalProtected > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 px-3 py-1 text-xs font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {resultado.stats.totalProtected} {t('result.protected')}
                </span>
                {Object.entries(resultado.stats.byType).map(([type, n]) => (
                  <span
                    key={type}
                    className="rounded-full bg-stone-100 text-stone-600 px-2.5 py-1 text-xs"
                  >
                    {type} ×{n}
                  </span>
                ))}
              </div>
            )}

            {resultado.promptOfuscado && (
              <details className="rounded-lg bg-stone-50 ring-1 ring-stone-200 px-3 py-2">
                <summary className="text-xs font-semibold text-stone-600 cursor-pointer select-none">
                  {t('result.cloudPayload')}
                </summary>
                <pre className="mt-2 text-xs text-stone-500 whitespace-pre-wrap font-mono max-h-48 overflow-y-auto">
                  {resultado.promptOfuscado}
                </pre>
              </details>
            )}

            {resultado.urlProtocolo && (
              <a
                href={resultado.urlProtocolo}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-sm text-emerald-700 hover:underline"
              >
                <ExternalLink className="w-4 h-4" />
                {t('result.protocol')}
              </a>
            )}

            {resultado.tiempoMs != null && (
              <p className="text-xs text-stone-400">{t('result.processedIn')} {resultado.tiempoMs} ms</p>
            )}
          </div>
        )}
      </div>

      <aside className="rounded-2xl bg-white ring-1 ring-stone-200 shadow-sm p-5 h-fit">
        <h3 className="text-sm font-semibold text-stone-700 flex items-center gap-2 mb-3">
          <History className="w-4 h-4" />
          {t('history.title')}
        </h3>
        <div className="flex flex-wrap gap-1.5 mb-3">
          {['', 'VERDE', 'AMARILLO', 'ROJO', 'BLOQUEADO'].map((c) => (
            <button
              key={c || 'todos'}
              type="button"
              onClick={() => { setFiltroHistorial(c); cargarHistorial(0, false, c); }}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                filtroHistorial === c
                  ? 'bg-emerald-600 text-white'
                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
              }`}
            >
              {c ? t(`color.${c}`) : t('history.all')}
            </button>
          ))}
        </div>
        {historial.length === 0 ? (
          <p className="text-xs text-stone-400">
            {filtroHistorial
              ? t('history.emptyFilter')
              : t('history.empty')}
          </p>
        ) : (
          <ul className="space-y-3 max-h-[28rem] overflow-y-auto pr-1">
            {historial.map((h) => (
              <li key={h.id} className="text-xs border-b border-stone-100 pb-3 last:border-0">
                <div className="flex items-center gap-2 mb-1">
                  <SemaforoIndicator color={h.classification} />
                  <span className="text-stone-400 ml-auto">
                    {['NUBE', 'LOCAL', 'BLOQUEADO'].includes(h.ruta)
                      ? t(`stage.route.${h.ruta.toLowerCase()}`)
                      : (h.ruta ?? '—')} · {h.tiempo_total_ms ?? '?'}ms
                  </span>
                </div>
                <p className="text-stone-600 line-clamp-2">{h.prompt_preview}</p>
                {h.total_protected > 0 && (
                  <span className="text-emerald-600 font-medium">
                    {h.total_protected} {t('history.protected')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {hayMas && (
          <button
            type="button"
            onClick={() => cargarHistorial(historial.length, true)}
            className="mt-3 w-full rounded-lg bg-stone-100 text-stone-600 px-3 py-2 text-xs font-semibold hover:bg-stone-200 transition"
          >
            {t('history.loadMore')}
          </button>
        )}
      </aside>
    </div>
  );
}

import { ShieldOff } from 'lucide-react';
import { t, useLang } from '../lib/i18n.js';

const COLORS = {
  VERDE: { dot: 'bg-emerald-500', text: 'text-emerald-700', key: 'semaforo.verde' },
  AMARILLO: { dot: 'bg-amber-400', text: 'text-amber-700', key: 'semaforo.amarillo' },
  ROJO: { dot: 'bg-red-500', text: 'text-red-700', key: 'semaforo.rojo' },
};

export default function SemaforoIndicator({ color, ruta }) {
  useLang();
  if (color === 'BLOQUEADO') {
    return (
      <div className="flex items-center gap-2">
        <ShieldOff className="w-4 h-4 text-stone-500" />
        <span className="text-sm font-semibold text-stone-600">
          {t('semaforo.bloqueado')}
        </span>
      </div>
    );
  }
  if (!color || !COLORS[color]) return null;
  const c = COLORS[color];
  return (
    <div data-testid="semaforo" className="flex items-center gap-2">
      <span className={`w-3 h-3 rounded-full ${c.dot}`} />
      <span className={`text-sm font-semibold ${c.text}`}>{t(c.key)}</span>
      {['LOCAL', 'NUBE'].includes(ruta) && (
        <span className="text-xs text-stone-500 border border-stone-200 rounded-full px-2 py-0.5">
          {t(ruta === 'LOCAL' ? 'semaforo.local' : 'semaforo.nube')}
        </span>
      )}
    </div>
  );
}

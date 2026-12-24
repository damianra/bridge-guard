import { ShieldOff } from 'lucide-react';

const COLORS = {
  VERDE: { dot: 'bg-emerald-500', text: 'text-emerald-700', label: 'Verde — seguro' },
  AMARILLO: { dot: 'bg-amber-400', text: 'text-amber-700', label: 'Amarillo — datos ofuscados' },
  ROJO: { dot: 'bg-red-500', text: 'text-red-700', label: 'Rojo — no sale de la empresa' },
};

export default function SemaforoIndicator({ color, ruta }) {
  if (color === 'BLOQUEADO') {
    return (
      <div className="flex items-center gap-2">
        <ShieldOff className="w-4 h-4 text-stone-500" />
        <span className="text-sm font-semibold text-stone-600">
          Bloqueado por política de seguridad
        </span>
      </div>
    );
  }
  if (!color || !COLORS[color]) return null;
  const c = COLORS[color];
  return (
    <div className="flex items-center gap-2">
      <span className={`w-3 h-3 rounded-full ${c.dot}`} />
      <span className={`text-sm font-semibold ${c.text}`}>{c.label}</span>
      {ruta && (
        <span className="text-xs text-stone-500 border border-stone-200 rounded-full px-2 py-0.5">
          {ruta === 'LOCAL' ? 'Resuelto local' : 'Enviado a nube (ofuscado)'}
        </span>
      )}
    </div>
  );
}

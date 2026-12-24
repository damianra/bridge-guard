import { useEffect, useState } from 'react';
import { ShieldCheck, LogOut } from 'lucide-react';
import Analyzer from './components/Analyzer.jsx';
import Login from './components/Login.jsx';
import { tryRefresh, logout } from './lib/auth.js';

export default function App() {
  // undefined = silent-refresh boot in progress; null = logged out
  const [usuario, setUsuario] = useState(undefined);

  useEffect(() => {
    tryRefresh().then((u) => setUsuario(u ?? null));
    const onExpired = () => setUsuario(null);
    window.addEventListener('bg:unauthorized', onExpired);
    return () => window.removeEventListener('bg:unauthorized', onExpired);
  }, []);

  if (usuario === undefined) {
    return (
      <div className="min-h-screen bg-stone-50 flex items-center justify-center">
        <p className="text-sm text-stone-400">Verificando sesión…</p>
      </div>
    );
  }
  if (usuario === null) {
    return <Login onLogin={setUsuario} />;
  }

  const handleLogout = async () => {
    await logout();
    setUsuario(null);
  };

  return (
    <div className="min-h-screen bg-stone-50">
      <header className="border-b border-stone-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center gap-3">
          <ShieldCheck className="w-7 h-7 text-emerald-600" />
          <div>
            <h1 className="text-xl font-bold tracking-tight text-stone-900">
              BridgeGuard
            </h1>
            <p className="text-xs text-stone-500">
              Gateway de IA híbrida — semáforo de datos
            </p>
          </div>
          <div className="ml-auto flex items-center gap-3 text-xs text-stone-500">
            <span>
              {usuario.nombre} · <span className="font-medium">{usuario.rol}</span>
            </span>
            <button
              onClick={handleLogout}
              className="flex items-center gap-1 rounded-lg border border-stone-300 px-3 py-1.5 hover:bg-stone-100 transition"
              title="Cerrar sesión"
            >
              <LogOut className="w-3.5 h-3.5" />
              Salir
            </button>
          </div>
        </div>
      </header>
      <main className="max-w-6xl mx-auto px-6 py-10">
        <Analyzer />
      </main>
    </div>
  );
}

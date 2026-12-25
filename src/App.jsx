import { useEffect, useState } from 'react';
import { ShieldCheck, LogOut, Languages } from 'lucide-react';
import Analyzer from './components/Analyzer.jsx';
import Login from './components/Login.jsx';
import { tryRefresh, logout } from './lib/auth.js';
import { t, useLang, getLang, setLang } from './lib/i18n.js';

export default function App() {
  // undefined = silent-refresh boot in progress; null = logged out
  const [usuario, setUsuario] = useState(undefined);
  const lang = useLang();

  useEffect(() => {
    tryRefresh().then((u) => setUsuario(u ?? null));
    const onExpired = () => setUsuario(null);
    window.addEventListener('bg:unauthorized', onExpired);
    return () => window.removeEventListener('bg:unauthorized', onExpired);
  }, []);

  if (usuario === undefined) {
    return (
      <div className="min-h-screen bg-stone-50 flex items-center justify-center">
        <p className="text-sm text-stone-400">{t('app.checking')}</p>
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
            <p className="text-xs text-stone-500">{t('app.tagline')}</p>
          </div>
          <div className="ml-auto flex items-center gap-3 text-xs text-stone-500">
            <div className="flex items-center gap-1 rounded-lg border border-stone-300 p-0.5">
              <Languages className="w-3.5 h-3.5 mx-1" />
              {['en', 'es'].map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLang(l)}
                  className={`rounded-md px-2 py-0.5 uppercase font-semibold transition ${
                    lang === l ? 'bg-emerald-600 text-white' : 'text-stone-500 hover:bg-stone-100'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
            <span>
              {usuario.nombre} · <span className="font-medium">{usuario.rol}</span>
            </span>
            <button
              onClick={handleLogout}
              className="flex items-center gap-1 rounded-lg border border-stone-300 px-3 py-1.5 hover:bg-stone-100 transition"
              title={t('app.signout')}
            >
              <LogOut className="w-3.5 h-3.5" />
              {t('app.signout')}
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

import { useState } from 'react';
import { ShieldCheck, Loader2 } from 'lucide-react';
import { login } from '../lib/auth.js';
import { t, useLang } from '../lib/i18n.js';

export default function Login({ onLogin }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useLang();

  const canSubmit = email.trim() !== '' && password !== '' && !loading;

  const submit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setLoading(true);
    setError('');
    try {
      const usuario = await login(email.trim(), password);
      onLogin(usuario);
    } catch {
      setError(t('login.error'));
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-stone-50 flex items-center justify-center px-6">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl bg-white ring-1 ring-stone-200 shadow-sm p-8"
      >
        <div className="flex items-center gap-3 mb-6">
          <ShieldCheck className="w-8 h-8 text-emerald-600" />
          <div>
            <h1 className="text-xl font-bold tracking-tight text-stone-900">
              BridgeGuard
            </h1>
            <p className="text-xs text-stone-500">{t('login.tagline')}</p>
          </div>
        </div>

        <label className="block text-xs font-medium text-stone-600 mb-1">
          {t('login.email')}
        </label>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="username"
          className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />

        <label className="block text-xs font-medium text-stone-600 mb-1">
          {t('login.password')}
        </label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />

        {error && (
          <p className="text-xs text-red-600 mb-4" role="alert">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="w-full rounded-lg bg-emerald-600 text-white px-4 py-2.5 text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition flex items-center justify-center gap-2"
        >
          {loading && <Loader2 className="w-4 h-4 animate-spin" />}
          {t('login.submit')}
        </button>
      </form>
    </div>
  );
}

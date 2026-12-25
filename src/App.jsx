import { ShieldCheck } from 'lucide-react';

export default function App() {
  return (
    <div className="min-h-screen bg-stone-50">
      <header className="border-b border-stone-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center gap-3">
          <ShieldCheck className="w-7 h-7 text-emerald-600" />
          <h1 className="text-xl font-bold tracking-tight text-stone-900">
            BridgeGuard
          </h1>
        </div>
      </header>
      <main className="max-w-4xl mx-auto px-6 py-16">
        <p className="text-stone-500 text-sm">Setup inicial — Analyzer en camino.</p>
      </main>
    </div>
  );
}

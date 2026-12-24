import { ShieldCheck } from 'lucide-react';
import Analyzer from './components/Analyzer.jsx';

export default function App() {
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
        </div>
      </header>
      <main className="max-w-6xl mx-auto px-6 py-10">
        <Analyzer />
      </main>
    </div>
  );
}

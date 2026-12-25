import { describe, it, expect } from 'vitest';
import { stripMarkdown } from '../utils/text.js';

describe('stripMarkdown', () => {
  it('quita negritas, encabezados, code y escapes', () => {
    const input = '**Informe**\n\n## Sección 1\\. Diagnóstico:\n- **Margen:** `26.1%`';
    expect(stripMarkdown(input)).toBe(
      'Informe\n\nSección 1. Diagnóstico:\n- Margen: 26.1%',
    );
  });

  it('conserva bullets y texto plano', () => {
    const input = '- Punto de reposición: 71 unidades.\n- Landed cost: $2.479,03';
    expect(stripMarkdown(input)).toBe(input);
  });

  it('no rompe multiplicaciones ni placeholders', () => {
    expect(stripMarkdown('EOQ = sqrt(2*D*S/H), [MONTO_AB12CD]')).toBe(
      'EOQ = sqrt(2*D*S/H), [MONTO_AB12CD]',
    );
  });

  it('input no-string pasa intacto', () => {
    expect(stripMarkdown(null)).toBe(null);
    expect(stripMarkdown(undefined)).toBe(undefined);
  });
});

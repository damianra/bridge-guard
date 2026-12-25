import 'dotenv/config';
import { describe, it, expect } from 'vitest';
import { evaluarResiduo } from '../services/residual.js';

const noStats = { total: 0, byType: {} };

describe('evaluarResiduo', () => {
  it('ROJO y BLOQUEADO pasan sin tocar', () => {
    expect(evaluarResiduo({ color: 'ROJO', offuscatedText: 'x', stats: noStats }).color).toBe('ROJO');
    expect(evaluarResiduo({ color: 'BLOQUEADO', offuscatedText: 'x', stats: noStats }).color).toBe('BLOQUEADO');
  });

  it('postura que sobrevive al enmascaramiento → ROJO', () => {
    // Entities masked but the posture verb leaks verbatim.
    const masked = '¿Podemos estirar nuestros pagos a 90 días con los proveedores?';
    const r = evaluarResiduo({ color: 'AMARILLO', offuscatedText: masked, stats: noStats });
    expect(r.color).toBe('ROJO');
    expect(r.posturaResidual).toBe(true);
  });

  it('postura negociadora sobre placeholder → ROJO', () => {
    const masked = '¿Hasta cuánto le puedo ofrecer a [PROVEEDOR_1] para cerrar?';
    expect(evaluarResiduo({ color: 'AMARILLO', offuscatedText: masked, stats: noStats }).color).toBe('ROJO');
  });

  it('postura EN → ROJO', () => {
    const masked = 'How much can we offer [PROVEEDOR_1] to close the renewal?';
    expect(evaluarResiduo({ color: 'AMARILLO', offuscatedText: masked, stats: noStats }).color).toBe('ROJO');
  });

  it('VERDE con entidades enmascaradas → AMARILLO (piso)', () => {
    const masked = '¿Qué stock tiene [SKU_1]?';
    const r = evaluarResiduo({ color: 'VERDE', offuscatedText: masked, stats: { total: 1, byType: { SKU: 1 } } });
    expect(r.color).toBe('AMARILLO');
    expect(r.posturaResidual).toBe(false);
  });

  it('VERDE sin entidades y sin postura → VERDE', () => {
    const r = evaluarResiduo({ color: 'VERDE', offuscatedText: '¿Cómo negociar mejor?', stats: noStats });
    expect(r.color).toBe('VERDE');
  });

  it('AMARILLO con datos ofuscables sin postura → AMARILLO', () => {
    const masked = 'Mensaje de [PROVEEDOR_1]: precio [MONTO_1], margen [PORCENTAJE_1].';
    const r = evaluarResiduo({ color: 'AMARILLO', offuscatedText: masked, stats: { total: 3, byType: {} } });
    expect(r.color).toBe('AMARILLO');
  });

  it('"me conviene" genérico no dispara postura', () => {
    const masked = '¿Me conviene pedir más stock de [SKU_1]?';
    expect(evaluarResiduo({ color: 'AMARILLO', offuscatedText: masked, stats: noStats }).color).toBe('AMARILLO');
  });
});

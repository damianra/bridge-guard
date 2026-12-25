import { describe, it, expect, beforeEach } from 'vitest';
import { OffuscatorEngine } from '../utils/offuscator/engine.js';

let engine;
beforeEach(() => {
  engine = new OffuscatorEngine();
  engine.setDynamicData({
    proveedores: ['Frescos del Sur SA', 'Mayorista Central SA'],
    usuarios: ['María González'],
  });
});

describe('OffuscatorEngine.offuscate', () => {
  it('ofusca emails, SKUs, proveedores, montos, márgenes, OCs y teléfonos', () => {
    const { offuscatedText, stats } = engine.offuscate(
      'Mail de pedidos@frescos.com por MR00001 de Frescos del Sur SA: $1.450, margen 14.5%, OC-007. Tel +54 11 5555-0105',
    );
    for (const raw of ['pedidos@frescos.com', 'MR00001', 'Frescos del Sur SA',
      '$1.450', '14.5%', 'OC-007', '5555-0105']) {
      expect(offuscatedText).not.toContain(raw);
    }
    for (const type of ['EMAIL', 'SKU_MR', 'PROVEEDOR', 'MONTO', 'MARGEN', 'ORDEN_COMPRA', 'TELEFONO']) {
      expect(offuscatedText).toMatch(new RegExp(`\\[${type}_[A-F0-9]{6}\\]`));
    }
    expect(stats.total).toBeGreaterThanOrEqual(7);
  });

  it('literales multi-palabra enmascaran sin importar case ni acentos', () => {
    for (const variant of [
      'frescos del sur sa confirmó',
      'FRESCOS DEL SUR SA confirmó',
      'Frescos Del Sur Sa confirmó',
    ]) {
      const { offuscatedText } = engine.offuscate(variant);
      expect(offuscatedText).toMatch(/\[PROVEEDOR_[A-F0-9]{6}\]/);
    }
    // accent-folded: "maria gonzalez" still identifies María González.
    const { offuscatedText } = engine.offuscate('maria gonzalez aprobó la orden');
    expect(offuscatedText).toMatch(/\[USUARIO_[A-F0-9]{6}\]/);
  });

  it('literales de una palabra siguen case-sensitive (evita FPs de dominio)', () => {
    const { offuscatedText } = engine.offuscate('la zona central del depósito');
    expect(offuscatedText).not.toMatch(/\[(PROVEEDOR|USUARIO)_[A-F0-9]{6}\]/);
  });

  it('literales descriptivos (labels de dominio) se excluyen — no enmascaran frases legítimas', () => {
    engine.setDynamicData({
      usuarios: ['Ventas Mayoristas', 'Agente de reposición'],
    });
    const { offuscatedText } = engine.offuscate(
      'el agente de reposición subió stock en ventas mayoristas',
    );
    expect(offuscatedText).toContain('agente de reposición');
    expect(offuscatedText).toContain('ventas mayoristas');
    expect(offuscatedText).not.toMatch(/\[(PROVEEDOR|USUARIO)_[A-F0-9]{6}\]/);
  });

  it('ofusca nombres de usuarios (lista común + dinámica)', () => {
    const { offuscatedText } = engine.offuscate(
      'Hola Damian, hablalo con María González',
    );
    expect(offuscatedText).not.toContain('Damian');
    expect(offuscatedText).not.toContain('María González');
  });

  it('no duplica placeholders si el mismo valor aparece varias veces', () => {
    const { offuscatedText, map } = engine.offuscate('MR00001 y otra vez MR00001');
    const placeholders = offuscatedText.match(/\[SKU_MR_[A-F0-9]{6}\]/g);
    expect(placeholders).toHaveLength(2);
    expect(new Set(placeholders).size).toBe(1);
    expect(map.size).toBe(1);
  });

  it('ofusca sessionData antes que los patrones', () => {
    const { offuscatedText, map } = engine.offuscate(
      'consulta sobre el producto interno',
      { producto_nombre: 'producto interno' },
    );
    expect(offuscatedText).toContain('[PRODUCTO_NOMBRE_');
    expect(map.size).toBe(1);
  });

  it('maneja texto vacío y null sin romper', () => {
    expect(engine.offuscate('').stats.total).toBe(0);
    expect(engine.offuscate(null).offuscatedText).toBe('');
    expect(engine.offuscate(undefined).offuscatedText).toBe('');
  });

  it('ofusca montos sin separadores y no deja dígitos sueltos', () => {
    const { offuscatedText } = engine.offuscate('cotizó $1450 y también $99.999.999');
    expect(offuscatedText).not.toContain('1450');
    expect(offuscatedText).not.toContain('99.999.999');
    expect(offuscatedText).not.toMatch(/\$/);
    expect(offuscatedText.match(/\[MONTO_[A-F0-9]{6}\]/g)).toHaveLength(2);
  });

  it('ofusca literales con caracteres no-ASCII en los bordes', () => {
    engine.setDynamicData({ proveedores: ['Álvarez Hnos SA'], usuarios: [] });
    const { offuscatedText } = engine.offuscate('llegó la oferta de Álvarez Hnos SA');
    expect(offuscatedText).not.toContain('Álvarez Hnos SA');
  });

  it('ofusca PII argentina: CUIT, DNI, domicilio y CBU (T31)', () => {
    const { offuscatedText, stats } = engine.offuscate(
      'Cliente CUIT 30-71234567-8, DNI 30.123.456, domicilio Calle San Martín 1234, CBU 0000003100012345678901',
    );
    for (const raw of ['30-71234567-8', '30.123.456', 'Calle San Martín 1234', '0000003100012345678901']) {
      expect(offuscatedText).not.toContain(raw);
    }
    for (const type of ['CUIT', 'DNI', 'DOMICILIO', 'CBU']) {
      expect(offuscatedText).toMatch(new RegExp(`\\[${type}_[A-F0-9]{6}\\]`));
      expect(stats.byType[type]).toBeGreaterThanOrEqual(1);
    }
  });

  it('CUIT con prefijo y sin guiones; documento con prefijo', () => {
    const { offuscatedText } = engine.offuscate(
      'CUIT: 30712345678 y documento 25.456.789 en el alta',
    );
    expect(offuscatedText).not.toContain('30712345678');
    expect(offuscatedText).not.toContain('25.456.789');
  });

  it('un domicilio multi-palabra se enmascara entero y antes que nombres literales', () => {
    // "Martín" está en USUARIOS_COMUNES — sin el reorden patrones-antes-
    // literales, "Calle San Martín" se rompía en placeholders mezclados.
    const { offuscatedText, stats } = engine.offuscate(
      'depósito en Calle San Martín 1234',
    );
    expect(offuscatedText).toContain('[DOMICILIO_');
    expect(offuscatedText).not.toContain('Martín');
    expect(stats.byType.DOMICILIO).toBe(1);
  });

  it('un nombre de persona suelto sigue enmascarando', () => {
    const { offuscatedText } = engine.offuscate('Martín confirmó la entrega');
    expect(offuscatedText).toContain('[USUARIO_');
    expect(offuscatedText).not.toContain('Martín');
  });

  it('ofusca domicilios en minúscula y con dígitos en el nombre', () => {
    // Reviewer fix: 'av corrientes 1500' lowercase leaked before.
    for (const dir of ['av corrientes 1500', 'calle san martín 1234', 'Avenida 9 de Julio 123']) {
      const { offuscatedText } = engine.offuscate(`el punto es ${dir}`);
      expect(offuscatedText).toContain('[DOMICILIO_');
      expect(offuscatedText).not.toContain(dir);
    }
  });

  it('MONTO gana sobre DNI con formato punteado', () => {
    const { offuscatedText, stats } = engine.offuscate('factura por $30.123.456');
    expect(offuscatedText).toContain('[MONTO_');
    expect(stats.byType.DNI ?? 0).toBe(0);
  });

  it('ofusca teléfonos bare de 12-13 dígitos', () => {
    const { offuscatedText } = engine.offuscate('whatsapp 5491155551234');
    expect(offuscatedText).toContain('[TELEFONO_');
    expect(offuscatedText).not.toContain('5491155551234');
  });

  it('no ofusca avenida sin numeración ni texto común', () => {
    const { offuscatedText, stats } = engine.offuscate(
      'la avenida corrientes tiene mucho tráfico',
    );
    expect(offuscatedText).toContain('avenida corrientes');
    expect(stats.byType.DOMICILIO ?? 0).toBe(0);
  });

  it('devuelve stats con total y byType correctos', () => {
    const { stats } = engine.offuscate('a@b.com y c@d.com, MR00001');
    expect(stats.byType.EMAIL).toBe(2);
    expect(stats.byType.SKU_MR).toBe(1);
    expect(stats.total).toBe(3);
  });
});

describe('OffuscatorEngine multiplicative scaling (T58)', () => {
  it('escala montos y márgenes por K en lugar de placeholder', () => {
    const { offuscatedText, stats, scale } = engine.offuscate(
      'costo $1.000,00 y margen 20% para MR00001',
      {},
      { scale: 0.5 },
    );
    expect(scale).toBe(0.5);
    expect(offuscatedText).toContain('$500');
    expect(offuscatedText).toContain('10%');
    expect(offuscatedText).not.toContain('1.000,00');
    expect(offuscatedText).not.toMatch(/\[MONTO_|\[MARGEN_/);
    expect(offuscatedText).toMatch(/\[SKU_MR_[A-F0-9]{6}\]/);
    // siguen contando como protegidos (el valor real está oculto)
    expect(stats.byType.MONTO).toBe(1);
    expect(stats.byType.MARGEN).toBe(1);
  });

  it('preserva el orden y las relaciones entre montos', () => {
    const { offuscatedText } = engine.offuscate(
      'opción A $1.000 vs opción B $2.000',
      {},
      { scale: 0.5 },
    );
    expect(offuscatedText).toContain('$500');
    expect(offuscatedText).toContain('$1.000');
    expect(offuscatedText).not.toContain('2.000');
  });

  it('DNI no se come montos escalados con grupos punteados', () => {
    // "$30.123.456" escalado a "$21.086.419,2" contiene un grupo
    // \d{2}.\d{3}.\d{3} — sin el lookbehind, DNI lo rompería.
    const { offuscatedText, stats } = engine.offuscate(
      'factura por $30.123.456',
      {},
      { scale: 0.7 },
    );
    expect(offuscatedText).toMatch(/\$\d/);
    expect(offuscatedText).not.toMatch(/\[DNI_/);
    expect(stats.byType.DNI ?? 0).toBe(0);
  });

  it('DNI tampoco se come montos USD escalados', () => {
    // "USD 20.000.000" × 0.7 → "USD 14.000.000" — sin el (?<!USD\s?)
    // el grupo punteado matcheaba DNI (el espacio lo dejaba pasar).
    const { offuscatedText, stats } = engine.offuscate(
      'transferencia de USD 20.000.000',
      {},
      { scale: 0.7 },
    );
    expect(offuscatedText).toMatch(/USD \d/);
    expect(offuscatedText).not.toMatch(/\[DNI_/);
    expect(stats.byType.DNI ?? 0).toBe(0);
  });

  it('rescaleAmounts con 1/K devuelve los valores reales', () => {
    const { offuscatedText, scale } = engine.offuscate(
      'costo $1.000,00 y margen 20%',
      {},
      { scale: 0.8 },
    );
    const restaurado = engine.rescaleAmounts(offuscatedText, 1 / scale);
    expect(restaurado).toContain('$1.000');
    expect(restaurado).toContain('20%');
  });

  it('sin scale se comporta como antes (placeholders)', () => {
    const { offuscatedText, scale } = engine.offuscate('precio $1.000 y margen 20%');
    expect(scale).toBeNull();
    expect(offuscatedText).toMatch(/\[MONTO_[A-F0-9]{6}\]/);
    expect(offuscatedText).toMatch(/\[MARGEN_[A-F0-9]{6}\]/);
  });
});

describe('OffuscatorEngine.reidentify', () => {
  it('reidentifica la respuesta con los valores originales', () => {
    const original = 'El proveedor Frescos del Sur SA cotizó $1.450 para MR00001';
    const { offuscatedText, map } = engine.offuscate(original);
    const reidentified = engine.reidentify(`Respuesta: ${offuscatedText}`, map);
    expect(reidentified).toContain(original);
  });

  it('no rompe si el mapa está vacío o falta un placeholder', () => {
    expect(engine.reidentify('texto [MONTO_FFFFFF]', new Map()))
      .toBe('texto [MONTO_FFFFFF]');
    expect(engine.reidentify(null, new Map())).toBe('');
  });
});

describe('OffuscatorEngine.scanCloudResponse (T32)', () => {
  it('detecta un valor original echeado por la nube', () => {
    const { map } = engine.offuscate('cotizó $1.450 para MR00001');
    const scan = engine.scanCloudResponse('El costo es $1.450 aproximado', map);
    expect(scan.posibleFuga).toBe(true);
    expect(scan.coincidencias).toContain('$1.450');
  });

  it('no marca fuga si solo vienen placeholders', () => {
    const { offuscatedText, map } = engine.offuscate('cotizó $1.450 para MR00001');
    const scan = engine.scanCloudResponse(`Análisis: ${offuscatedText}`, map);
    expect(scan.posibleFuga).toBe(false);
  });

  it('map vacío o respuesta nula → sin fuga', () => {
    expect(engine.scanCloudResponse('texto', new Map()).posibleFuga).toBe(false);
    expect(engine.scanCloudResponse(null, new Map([['a', 'b']])).posibleFuga).toBe(false);
  });
});

describe('OffuscatorEngine.placeholdersIn', () => {
  it('lista placeholders presentes en un texto', () => {
    const { offuscatedText } = engine.offuscate('MR00001 a $1.450 y MR00001 de nuevo');
    expect(engine.placeholdersIn(offuscatedText)).toHaveLength(2);
  });
});

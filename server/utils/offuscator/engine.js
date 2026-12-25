import { createHash } from 'node:crypto';
import { PATTERNS, USUARIOS_COMUNES } from './patterns.js';

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Unicode-aware boundaries: \b fails on names like "Álvarez".
// Multi-word literals also match case-insensitively AND accent-folded
// ("distribuidora nacional sa", "maria lopez" still identify the entity
// — a leak otherwise); single-word literals stay case-sensitive +
// accent-exact because lowercase domain words like "central"/"maria"
// would over-mask legitimate text.
const ACCENT_FOLD = {
  a: 'aáàâäã', e: 'eéèêë', i: 'iíìîï', o: 'oóòôöõ',
  u: 'uúùûü', n: 'nñ', c: 'cç',
};
const foldAccents = (s) =>
  s.normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[aeiounc]/gi, (ch) => `[${ACCENT_FOLD[ch.toLowerCase()]}]`);

const literalBoundary = (name) => {
  if (/\s/.test(name)) {
    return new RegExp(
      `(?<![\\p{L}\\p{N}_])${foldAccents(escapeRegex(name))}(?![\\p{L}\\p{N}_])`,
      'gui',
    );
  }
  return new RegExp(
    `(?<![\\p{L}\\p{N}_])${escapeRegex(name)}(?![\\p{L}\\p{N}_])`,
    'gu',
  );
};

// Business-domain vocabulary: a literal composed ONLY of these words is
// a department/role label ('Ventas Mayoristas', 'Agente de reposición'),
// not a person's name — masking it would over-mask legitimate domain
// text once multi-word matching went case-insensitive. Entity suffixes
// (SA/SRL/...) always mark a real entity regardless.
const DOMAIN_WORDS = new Set([
  'ventas', 'venta', 'mayoristas', 'mayorista', 'minoristas', 'minorista',
  'agente', 'agentes', 'de', 'del', 'la', 'el', 'los', 'las', 'y', 'e',
  'para', 'por', 'en', 'a', 'con', 'sin',
  'reposicion', 'deposito', 'stock', 'pedido', 'pedidos', 'orden', 'ordenes',
  'comercial', 'administracion', 'gerencia', 'compras', 'proveeduria',
  'logistica', 'almacen', 'sector', 'area', 'equipo', 'supervisor',
  'supervisora', 'operario', 'operaria', 'cajero', 'cajera', 'encargado',
  'encargada', 'turno', 'sucursal', 'cliente', 'clientes', 'proveedor',
  'proveedores', 'producto', 'productos',
]);
const ENTITY_SUFFIX = /^(sa|sas|srl|ltda|inc|hnos|spa|gmbh|llc)\.?$/;

export const isDescriptiveLiteral = (name) => {
  const words = String(name).normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase().split(/[\s.]+/).filter(Boolean);
  return words.length > 0
    && words.every((w) => DOMAIN_WORDS.has(w))
    && !words.some((w) => ENTITY_SUFFIX.test(w));
};

export class OffuscatorEngine {
  constructor() {
    this.proveedores = [];
    this.usuarios = [...USUARIOS_COMUNES];
  }

  setDynamicData({ proveedores = [], usuarios = [] } = {}) {
    this.proveedores = proveedores.filter((p) => Boolean(p) && !isDescriptiveLiteral(p));
    this.usuarios = [...new Set([...USUARIOS_COMUNES, ...usuarios])]
      .filter((u) => Boolean(u) && !isDescriptiveLiteral(u));
  }

  _hash(value) {
    return createHash('sha256').update(String(value)).digest('hex')
      .slice(0, 6).toUpperCase();
  }

  offuscate(text, sessionData = {}) {
    if (!text || typeof text !== 'string') {
      return { offuscatedText: text ?? '', map: new Map(), stats: { total: 0, byType: {} } };
    }

    const map = new Map();
    const valueToPlaceholder = new Map();
    const byType = {};
    let out = text;

    const placeholderFor = (value, type) => {
      const key = `${type}|${value}`;
      if (!valueToPlaceholder.has(key)) {
        valueToPlaceholder.set(key, `[${type}_${this._hash(value)}]`);
      }
      return valueToPlaceholder.get(key);
    };

    const replaceValue = (value, type) => {
      const placeholder = placeholderFor(value, type);
      const before = out;
      out = out.split(value).join(placeholder);
      if (out !== before) {
        map.set(placeholder, value);
        byType[type] = (byType[type] ?? 0) + before.split(value).length - 1;
      }
    };

    const replaceByRegex = (regex, type) => {
      out = out.replace(regex, (match) => {
        const placeholder = placeholderFor(match, type);
        map.set(placeholder, match);
        byType[type] = (byType[type] ?? 0) + 1;
        return placeholder;
      });
    };

    // 1. Session context (e.g. selected product) is masked first.
    for (const [key, value] of Object.entries(sessionData)) {
      if (typeof value === 'string' && value.trim()) {
        replaceValue(value.trim(), key.toUpperCase());
      }
    }

    // 2. Regex patterns first — structured PII (a street address may
    //    contain a name, e.g. "Calle San Martín") and they never contain
    //    literal person/supplier names.
    for (const [type, regex] of Object.entries(PATTERNS)) {
      replaceByRegex(new RegExp(regex.source, regex.flags), type);
    }

    // 3. Dynamic literals from the DB, longest first to avoid partial hits.
    for (const nombre of [...this.proveedores].sort((a, b) => b.length - a.length)) {
      replaceByRegex(literalBoundary(nombre), 'PROVEEDOR');
    }
    for (const usuario of [...this.usuarios].sort((a, b) => b.length - a.length)) {
      replaceByRegex(literalBoundary(usuario), 'USUARIO');
    }

    const total = Object.values(byType).reduce((a, b) => a + b, 0);
    return { offuscatedText: out, map, stats: { total, byType } };
  }

  reidentify(text, map) {
    if (!text || !map) return text ?? '';
    let out = text;
    for (const [placeholder, original] of map) {
      out = out.split(placeholder).join(original);
    }
    return out;
  }

  placeholdersIn(text) {
    return [...new Set([...text.matchAll(/\[[A-Z_]+_[A-F0-9]{6}\]/g)].map((m) => m[0]))];
  }

  // T32: detect the cloud echoing an original sensitive value — the value
  // should be unknown to it (it only saw placeholders). Runs BEFORE
  // reidentify so real placeholders can't produce false hits.
  scanCloudResponse(response, map) {
    if (!response || !map?.size) return { posibleFuga: false, coincidencias: [] };
    // >=3 chars avoids FP noise on tiny values; boundary-aware matching
    // avoids substring FPs ("$10" must not hit "$100.000").
    const coincidencias = [...map.values()]
      .map((v) => String(v))
      .filter((v) => v.length >= 3 && literalBoundary(v).test(response));
    return { posibleFuga: coincidencias.length > 0, coincidencias };
  }
}

export const offuscator = new OffuscatorEngine();

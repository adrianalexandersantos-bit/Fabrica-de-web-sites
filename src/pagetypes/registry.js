// Registro modular de tipos de página. Para añadir un tipo nuevo basta con crear
// un módulo con {type,label,toolSchema,promptGuidance,validate,test,render} y
// registrarlo aquí: no requiere tocar el resto de la plataforma.
import { q } from '../db/index.js';
import { commonSchema, validateCommon } from './_shared/layout.js';
import calculator from './calculator.js';
import converter from './converter.js';
import quiz from './quiz.js';
import generator from './generator.js';
import planner from './planner.js';
import guide from './guide.js';
import comparator from './comparator.js';
import directory from './directory.js';
import webapp from './webapp.js';

const TYPES = new Map();
export function registerPageType(mod) {
  for (const k of ['type', 'label', 'toolSchema', 'promptGuidance', 'validate', 'test', 'render']) {
    if (!mod[k]) throw new Error(`Tipo de página inválido (${mod.type}): falta ${k}`);
  }
  TYPES.set(mod.type, mod);
}
[calculator, converter, quiz, generator, planner, guide, comparator, directory, webapp].forEach(registerPageType);

// Formatos solicitados y el tipo de motor que los produce.
export const FORMAT_CATALOG = [
  ['Calculadoras', 'calculator'], ['Simuladores', 'calculator'], ['Convertidores de unidades', 'converter'],
  ['Convertidores de archivos (locales)', 'webapp'], ['Generadores de documentos', 'generator'], ['Generadores de contenido', 'generator'],
  ['Herramientas de productividad', 'planner'], ['Herramientas educativas', 'quiz'], ['Minijuegos', 'webapp'], ['Quizzes', 'quiz'],
  ['Directorios', 'directory'], ['Comparadores', 'comparator'], ['Buscadores especializados', 'directory'], ['Editores de imágenes', 'webapp'],
  ['Herramientas de diseño', 'webapp'], ['Herramientas empresariales', 'calculator'], ['Herramientas financieras', 'calculator'],
  ['Herramientas de programación', 'webapp'], ['Herramientas para e-commerce', 'calculator'], ['Herramientas de IA (sin coste por uso)', 'generator'],
  ['Páginas informativas especializadas', 'guide'], ['Guías interactivas', 'guide'], ['Planificadores', 'planner'], ['Aplicaciones web gratuitas', 'webapp'],
];

export function getPageType(type) {
  const t = TYPES.get(type);
  if (!t) throw new Error(`Tipo de página desconocido: ${type}`);
  return t;
}

export function listPageTypes() {
  const rows = Object.fromEntries(q.all('SELECT * FROM page_type_settings').map(r => [r.type, r]));
  return [...TYPES.values()].map(t => ({
    type: t.type, label: t.label, family: t.family, description: t.description, status: t.status,
    costProfile: t.costProfile, requiresBrowserTest: !!t.requiresBrowserTest,
    enabled: rows[t.type] ? !!rows[t.type].enabled : t.defaultEnabled !== false,
    formats: FORMAT_CATALOG.filter(([, ty]) => ty === t.type).map(([f]) => f),
  }));
}

export function enabledTypes() { return listPageTypes().filter(t => t.enabled).map(t => t.type); }

export function setPageTypeEnabled(type, enabled) {
  getPageType(type);
  q.run(`INSERT INTO page_type_settings (type, enabled) VALUES (?, ?) ON CONFLICT(type) DO UPDATE SET enabled = excluded.enabled`, type, enabled ? 1 : 0);
}

export function specSchemaFor(type) { return commonSchema(getPageType(type).toolSchema); }

export function validateSpec(type, spec) {
  const t = getPageType(type);
  const errs = validateCommon(spec);
  if (spec?.tool) { try { errs.push(...t.validate(spec.tool)); } catch (e) { errs.push(`Validación falló: ${e.message}`); } }
  return errs;
}

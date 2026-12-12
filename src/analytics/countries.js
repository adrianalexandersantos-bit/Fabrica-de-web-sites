import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const countries = require('i18n-iso-countries');
countries.registerLocale(require('i18n-iso-countries/langs/es.json'));
countries.registerLocale(require('i18n-iso-countries/langs/en.json'));

/** Normaliza códigos de país: GA4 usa ISO-2 ("US"), Search Console ISO-3 en minúsculas ("usa"). */
export function toAlpha2(code) {
  if (!code) return null;
  const c = String(code).trim();
  if (c.length === 2) return c.toUpperCase();
  if (c.length === 3) return countries.alpha3ToAlpha2(c.toUpperCase()) || null;
  return null;
}
export const countryName = (a2, lang = 'es') => (a2 && countries.getName(a2, lang)) || a2 || 'Desconocido';
export const numericId = (a2) => countries.alpha2ToNumeric(a2) || null;

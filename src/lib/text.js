import crypto from 'node:crypto';

export function slugify(s, max = 80) {
  return String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/g, '') || 'page';
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function stripHtml(html) {
  return String(html).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
}

export const wordCount = (text) => (String(text).match(/[\p{L}\p{N}]+/gu) || []).length;

const STOP = new Set('the a an and or of to in for on with is are be by this that it as at from your you can how what de la el los las y o en un una para por con que es se del al su'.split(' '));

export function normalizeTokens(text) {
  return (String(text).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').match(/[a-z0-9]+/g) || [])
    .filter(t => !STOP.has(t));
}

/** Huella de shingles (k palabras) como hashes cortos, para similitud Jaccard. */
export function fingerprint(text, k = 3, maxShingles = 4000) {
  const toks = normalizeTokens(text);
  const set = new Set();
  for (let i = 0; i + k <= toks.length && set.size < maxShingles; i++) {
    set.add(crypto.createHash('md5').update(toks.slice(i, i + k).join(' ')).digest('hex').slice(0, 10));
  }
  return [...set];
}

export function jaccard(a, b) {
  if (!a.length || !b.length) return 0;
  const sa = new Set(a); let inter = 0;
  for (const x of b) if (sa.has(x)) inter++;
  return inter / (sa.size + new Set(b).size - inter);
}

/** Similitud de títulos/temas (tokens individuales). */
export function topicSimilarity(a, b) {
  return jaccard([...new Set(normalizeTokens(a))], [...new Set(normalizeTokens(b))]);
}

export const contentHash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export function dedupeKey(...parts) {
  return parts.map(p => normalizeTokens(p ?? '').sort().join('-')).join('|');
}

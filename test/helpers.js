// Utilidades de prueba: BD en memoria, servidor HTTP estático para verificar
// publicaciones reales y especificaciones de ejemplo.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, q } from '../src/db/index.js';
import { setSetting, clearSettingsCache } from '../src/lib/settings.js';

export function setupDb() {
  openDb(':memory:');
  clearSettingsCache();
  setSetting('quality.check_source_urls', false); // sin red externa en CI
  setSetting('ai.provider', 'mock');
}

export function tmpDir(prefix = 'wf-test-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

/** Sirve un directorio por HTTP (simula nginx en el VPS). */
export async function staticServer(root) {
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let f = path.join(root, u);
    if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': f.endsWith('.xml') ? 'application/xml' : f.endsWith('.txt') ? 'text/plain' : 'text/html' });
    res.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => server.close(r)) };
}

export function addDomain({ baseUrl, root, adsense = 'none', hostname = 'tools.example.com' }) {
  const id = q.run(`INSERT INTO domains (hostname, base_url, site_name, publish_target, adsense_status, adsense_client_id, ga4_measurement_id) VALUES (?,?,?,?,?,?,?)`,
    hostname, baseUrl, 'Example Tools', JSON.stringify({ type: 'localfs', path: root }), adsense, adsense === 'approved' ? 'ca-pub-1234567890123456' : null, 'G-TEST123').lastInsertRowid;
  return Number(id);
}

const para = (topic, n) => Array.from({ length: n }, (_, i) => `${topic} explanation part ${i + 1}: the body mass index compares weight with height squared, and the World Health Organization uses ranges to classify adults; interpret results together with waist size, age, muscle mass and medical advice from a professional.`);

export function bmiSpec(overrides = {}) {
  return {
    title: 'BMI Calculator for Adults (Metric)',
    meta_description: 'Free BMI calculator: enter your weight in kilograms and height in centimeters to get your body mass index and WHO weight category instantly.',
    h1: 'BMI Calculator', intro: 'Calculate your body mass index from weight and height in metric units.',
    how_to: ['Enter your weight in kilograms.', 'Enter your height in centimeters.', 'Press Calculate to see your BMI.'],
    sections: [{ heading: 'What BMI means', paragraphs: para('BMI', 4) }, { heading: 'Limitations of BMI', paragraphs: para('Limits', 4) }, { heading: 'Formula', paragraphs: ['BMI equals weight in kilograms divided by height in meters squared.'] }],
    faq: [{ q: 'What is a healthy BMI?', a: 'For adults the WHO considers 18.5 to 24.9 a normal range.' }, { q: 'Is BMI accurate for athletes?', a: 'Not always, because muscle weighs more than fat.' }, { q: 'Does BMI apply to children?', a: 'Children use age- and sex-specific percentiles instead.' }, { q: 'Which units are used?', a: 'This calculator uses kilograms and centimeters.' }],
    sources: [{ title: 'WHO — Body mass index', url: 'https://www.who.int/data/gho/data/themes/topics/topic-details/GHO/body-mass-index' }],
    disclaimer: 'For information only; not medical advice.',
    tool: {
      inputs: [{ id: 'weight', label: 'Weight', unit: 'kg', default: 70, min: 20, max: 300, step: 0.1 }, { id: 'height', label: 'Height', unit: 'cm', default: 175, min: 100, max: 250, step: 0.5 }],
      outputs: [{ id: 'bmi', label: 'BMI', unit: 'kg/m²', formula: 'weight / (height/100)^2', decimals: 1 }],
      examples: [
        { inputs: [{ id: 'weight', value: 70 }, { id: 'height', value: 175 }], expected: [{ id: 'bmi', value: 22.86 }] },
        { inputs: [{ id: 'weight', value: 90 }, { id: 'height', value: 180 }], expected: [{ id: 'bmi', value: 27.78 }] },
        { inputs: [{ id: 'weight', value: 50 }, { id: 'height', value: 160 }], expected: [{ id: 'bmi', value: 19.53 }] },
      ],
    },
    ...overrides,
  };
}

export const goodReview = { value: 0.82, originality: 0.75, accuracy: 0.9, policy_ok: true, policy_notes: '', issues: [] };

export function researchResult(extra = {}) {
  return {
    text: 'Analysis...\n```json\n' + JSON.stringify({
      verdict: 'go', reasons: ['Clear demand'], title: 'BMI Calculator for Adults (Metric)', slug: 'bmi-calculator', keyword: 'bmi calculator', category: 'Health calculators',
      recommended_page_type: 'calculator', demand_evidence: ['High search interest'], competitors: [{ name: 'Big site', url: 'https://example.org', weakness: 'Ads heavy' }],
      differentiation: 'Faster, clearer', utility: 0.9, competition: 0.4, seasonality: 0.1, maintenance: 0.1, risk: 0.2, risks: [], est_rpm_usd: 8, ...extra,
    }) + '\n```',
    sources: [{ url: 'https://www.who.int/bmi', title: 'WHO', kind: 'web_search' }, { url: 'https://www.cdc.gov/bmi', title: 'CDC', kind: 'web_search' }],
  };
}

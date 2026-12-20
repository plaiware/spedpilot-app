#!/usr/bin/env node
// SpedPilot auditor evaluation harness.
//
//   node eval/run_eval.mjs rules        score the current rule-based auditor (needs: npm i playwright)
//   node eval/run_eval.mjs ai           redact → AI extraction → score   (needs GROQ_API_KEY or ANTHROPIC_API_KEY;
//                                       pick with --provider groq|anthropic)
//   node eval/run_eval.mjs replay       re-score saved AI responses in eval/ai-responses/ (no API calls)
//   node eval/run_eval.mjs redaction    check that no answer-key PII survives redaction (offline)
//
// Options: --model claude-haiku-5-5   --only 09_TX   --html ./advocate_ai.html   --chrome /path/to/chrome
//
// What is scored, per document, against eval/gold/*.json (hand-labeled):
//   goal recall     = real annual goals found / real annual goals
//   goal precision  = real annual goals found / everything reported as a goal
//   traps           = known non-goals (checkboxes, placement lines, postsecondary goals, objectives…) reported as goals
//   measurable acc. = among goals found, how often the measurable / not-measurable call matches the answer key

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redact, restore } from '../public/lib/redact.js';
import { extractIEP, extractIEPGroq, DEFAULT_MODEL, DEFAULT_GROQ_MODEL } from '../lib/extract.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const mode = args[0] || 'redaction';
const opt = k => { const i = args.indexOf('--' + k); return i > -1 ? args[i + 1] : null; };
const provider = (opt('provider') || process.env.AI_PROVIDER || (process.env.GROQ_API_KEY && !process.env.ANTHROPIC_API_KEY ? 'groq' : 'anthropic')).toLowerCase();
const model = opt('model') || (provider === 'groq' ? (process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL) : (process.env.SPEDPILOT_MODEL || DEFAULT_MODEL));
const apiKey = provider === 'groq' ? process.env.GROQ_API_KEY : process.env.ANTHROPIC_API_KEY;
const only = opt('only');

const norm = s => String(s || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ');
const docs = fs.readdirSync(path.join(HERE, 'ieps')).filter(f => f.endsWith('.txt')).sort()
  .map(f => f.replace(/\.txt$/, '')).filter(id => !only || id.includes(only))
  .map(id => ({ id, text: fs.readFileSync(path.join(HERE, 'ieps', id + '.txt'), 'utf8'), gold: JSON.parse(fs.readFileSync(path.join(HERE, 'gold', id + '.json'), 'utf8')) }));

/** pred: [{ text, measurable }] — what a pipeline says the annual goals are */
function score(gold, pred) {
  const P = pred.map(p => ({ ...p, n: norm(p.text) }));
  const found = gold.goals.map(g => ({ g, p: P.find(p => p.n.includes(g.key)) }));
  const tp = found.filter(x => x.p);
  const realHits = P.filter(p => gold.goals.some(g => p.n.includes(g.key)));
  const trapKeys = [...gold.not_goals, ...(gold.objectives || [])];
  const traps = P.filter(p => !gold.goals.some(g => p.n.includes(g.key)) && trapKeys.some(k => p.n.includes(k))).map(p => p.text.slice(0, 70));
  const other = P.filter(p => !gold.goals.some(g => p.n.includes(g.key)) && !trapKeys.some(k => p.n.includes(k))).map(p => p.text.slice(0, 70));
  const measOk = tp.filter(x => typeof x.p.measurable === 'boolean' && x.p.measurable === x.g.measurable).length;
  const measWrong = tp.filter(x => typeof x.p.measurable === 'boolean' && x.p.measurable !== x.g.measurable).map(x => `${x.g.key} (said ${x.p.measurable ? 'measurable' : 'not measurable'})`);
  return {
    gold: gold.goals.length, predicted: P.length, tp: tp.length, realHits: realHits.length,
    missed: found.filter(x => !x.p).map(x => x.g.key), traps, other, measOk, measWrong
  };
}

function report(name, rows, extra = '') {
  const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '—';
  console.log(`\n${name}${extra}\n` + '-'.repeat(96));
  console.log('document'.padEnd(30) + 'recall'.padStart(8) + 'precision'.padStart(11) + 'traps'.padStart(7) + 'measurable'.padStart(12));
  let G = 0, PR = 0, TP = 0, RH = 0, TR = 0, MO = 0;
  for (const r of rows) {
    const s = r.s; G += s.gold; PR += s.predicted; TP += s.tp; RH += s.realHits; TR += s.traps.length; MO += s.measOk;
    console.log(r.id.padEnd(30) + pct(s.tp, s.gold).padStart(8) + pct(s.realHits, s.predicted).padStart(11) + String(s.traps.length).padStart(7) + `${s.measOk}/${s.tp}`.padStart(12) + (r.err ? '   ERROR: ' + r.err : ''));
    s.missed.forEach(m => console.log('   missed goal: ' + m));
    s.traps.forEach(m => console.log('   trap taken as goal: ' + m));
    s.other.forEach(m => console.log('   other non-goal taken as goal: ' + m));
    s.measWrong.forEach(m => console.log('   measurable call wrong: ' + m));
  }
  console.log('-'.repeat(96));
  console.log('TOTAL'.padEnd(30) + pct(TP, G).padStart(8) + pct(RH, PR).padStart(11) + String(TR).padStart(7) + `${MO}/${TP}`.padStart(12));
  return { recall: TP / G, precision: PR ? RH / PR : 1, traps: TR, measurable: TP ? MO / TP : 0, goals: G };
}

async function runRules() {
  let chromium;
  try { ({ chromium } = await import('playwright')); } catch { console.error('Rules mode needs Playwright: npm i -D playwright && npx playwright install chromium'); process.exit(1); }
  const html = path.resolve(opt('html') || path.join(HERE, '..', 'public', 'index.html'));
  const browser = await chromium.launch(opt('chrome') ? { executablePath: opt('chrome') } : {});
  const page = await browser.newPage();
  // The auditor's rules don't need the CDN styling; block network so the run is fast and offline.
  await page.route(/^https?:\/\//, r => r.fulfill({ body: '', contentType: 'text/plain' }));
  await page.goto('file://' + html);
  await page.waitForFunction(() => window.__spedpilot && window.__spedpilot.audit);
  const rows = [];
  for (const d of docs) {
    const out = await page.evaluate(t => window.__spedpilot.audit(t, {}), d.text);
    if (!out.goalList) { console.error('This copy of advocate_ai.html does not expose goalList; use the copy in this folder.'); process.exit(1); }
    const pred = out.goalList.map(g => ({ text: g, measurable: !out.unmeasurable.includes(g) }));
    rows.push({ id: d.id, s: score(d.gold, pred) });
  }
  await browser.close();
  const totals = report('RULE-BASED AUDITOR (current app)', rows);
  fs.writeFileSync(path.join(HERE, 'results-rules.json'), JSON.stringify({ when: new Date().toISOString(), totals, rows }, null, 1));
}

async function runAI(replay) {
  const dir = path.join(HERE, 'ai-responses', model.replace(/[\/]/g, '_'));
  fs.mkdirSync(dir, { recursive: true });
  if (!replay && !apiKey) { console.error(`Set ${provider === 'groq' ? 'GROQ_API_KEY' : 'ANTHROPIC_API_KEY'} first (or use: replay).`); process.exit(1); }
  const rows = []; let inTok = 0, outTok = 0;
  for (const d of docs) {
    const r = redact(d.text);
    const leaks = d.gold.pii.filter(x => r.text.includes(x));
    const file = path.join(dir, d.id + '.json');
    let data, err = null;
    try {
      if (replay) { if (!fs.existsSync(file)) throw new Error('no saved response'); data = JSON.parse(fs.readFileSync(file, 'utf8')).data; }
      else {
        if (leaks.length) throw new Error('redaction leaked ' + leaks.join(', ') + ' — not sent');
        const out = provider === 'groq' ? await extractIEPGroq(r.text, { apiKey, model }) : await extractIEP(r.text, { apiKey, model });
        if (provider === 'groq') await new Promise(ok => setTimeout(ok, 2500)); // stay under free-tier per-minute limits
        data = out.data; inTok += out.usage ? out.usage.input_tokens : 0; outTok += out.usage ? out.usage.output_tokens : 0;
        fs.writeFileSync(file, JSON.stringify({ model: out.model, usage: out.usage, data }, null, 1));
        process.stdout.write('.');
      }
    } catch (e) { err = e.message; data = { goals: [] }; }
    const restored = restore(data, r.map);
    rows.push({ id: d.id, err, s: score(d.gold, (restored.goals || []).map(g => ({ text: g.text, measurable: g.measurable }))) });
  }
  const totals = report(`AI EXTRACTION (${model})`, rows, replay ? ' — replayed from saved responses' : '');
  if (!replay) console.log(`\nTokens used: ${inTok} in / ${outTok} out across ${docs.length} documents. Check current per-token prices to turn this into cost per scan.`);
  fs.writeFileSync(path.join(HERE, `results-ai-${model.replace(/[\/]/g, '_')}.json`), JSON.stringify({ when: new Date().toISOString(), model, totals, rows }, null, 1));
}

function runRedaction() {
  console.log('\nREDACTION CHECK — answer-key names/IDs that survive redaction (should all be "none")\n' + '-'.repeat(96));
  let bad = 0;
  for (const d of docs) {
    const r = redact(d.text);
    const leaks = d.gold.pii.filter(x => r.text.includes(x));
    const exact = restore(r.text, r.map) === d.text;
    if (leaks.length || !exact) bad++;
    console.log(d.id.padEnd(30) + ('leaks: ' + (leaks.join(', ') || 'none')).padEnd(36) + 'restores exactly: ' + exact + '   replaced: ' + Object.entries(r.counts).map(([k, v]) => k + '×' + v).join(' '));
  }
  console.log('-'.repeat(96) + `\n${bad ? bad + ' document(s) need attention' : 'All documents redacted with nothing left over and restored exactly.'}`);
  process.exitCode = bad ? 1 : 0;
}

if (mode === 'rules') await runRules();
else if (mode === 'ai') await runAI(false);
else if (mode === 'replay') await runAI(true);
else runRedaction();

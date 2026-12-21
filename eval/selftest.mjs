// Offline self-test of the AI code path with a mocked API response (no key, no network).
// It checks the plumbing (request shape → parse → restore → score), NOT the model's accuracy.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { redact, restore } from '../public/lib/redact.js';
import { buildRequest, extractIEP, RECORD_TOOL } from '../lib/extract.js';

const text = fs.readFileSync(new URL('./ieps/11_traps_from_bug_reports.txt', import.meta.url), 'utf8');
const r = redact(text);
const body = buildRequest(r.text);
assert.equal(body.tool_choice.type, 'auto'); assert.equal(body.tools[0].name, 'record_iep');
assert.ok(!/Evie|Lopez|Ramirez|4417092|555-0147/.test(JSON.stringify(body)), 'request must not contain PII');

const mock = async (url, init) => {
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(init.headers['anthropic-version'], '2023-06-01');
  return { ok: true, json: async () => ({ model: 'mock', stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 },
    content: [{ type: 'tool_use', name: RECORD_TOOL.name, input: {
      document_type: 'ARD/IEP', iep_start: '05/08/2025', iep_end: '05/07/2026',
      goals: [{ text: 'By May 7, 2026, during structured play, [Student] will use her AAC device to make requests in 4 of 5 opportunities across 3 consecutive data days.', area: 'Communication', baseline: '[Student] uses single words to request preferred items in 2 of 10 opportunities.', criterion: '4 of 5 opportunities', measurement_method: null, target_date: 'May 7, 2026', measurable: true, measurable_reason: 'Counts requests out of opportunities.' }],
      objectives: [], not_goals: [{ text: '[Student] will attend ECSE for four hours daily.', kind: 'placement' }],
      services: [{ name: 'Speech therapy', provider: null, frequency_text: '30 minutes weekly', minutes_per_week: 30, location: 'speech room' }],
      accommodations: [], progress_reporting: 'every 9 weeks', esy: 'not addressed', placement: 'ECSE four hours daily' } }] }) };
};
const out = await extractIEP(r.text, { apiKey: 'test', fetchImpl: mock });
const back = restore(out.data, r.map);
assert.match(back.goals[0].text, /Evie will use her AAC device/);
assert.match(back.goals[0].baseline, /^Evie uses single words/);
assert.equal(back.not_goals[0].kind, 'placement');
console.log('selftest passed: request has no PII, response parses, names restored on device.');

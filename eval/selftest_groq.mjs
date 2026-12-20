// Offline self-test of the Groq provider path (no key, no network).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { redact, restore } from '../public/lib/redact.js';
import { buildGroqRequest, extractIEPGroq, providerFromEnv, RECORD_TOOL } from '../lib/extract.js';

const text = fs.readFileSync(new URL('./ieps/11_traps_from_bug_reports.txt', import.meta.url), 'utf8');
const r = redact(text);
const body = buildGroqRequest(r.text);
assert.equal(body.tool_choice.function.name, 'record_iep');
assert.equal(body.tools[0].function.parameters, RECORD_TOOL.input_schema);
assert.ok(!/Evie|Lopez|Ramirez|4417092|555-0147/.test(JSON.stringify(body)), 'request must not contain PII');

const args = { document_type: 'ARD/IEP', iep_start: null, iep_end: '05/07/2026',
  goals: [{ text: '[Student] will use her AAC device to make requests in 4 of 5 opportunities.', area: 'Communication', baseline: null, criterion: '4 of 5', measurement_method: null, target_date: 'May 7, 2026', measurable: true, measurable_reason: 'Counts.' }],
  not_goals: [{ text: '[Student] will attend ECSE for four hours daily.', kind: 'placement' }], progress_reporting: null, esy: 'not addressed', placement: null };
const mock = async (url, init) => {
  assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.match(init.headers.Authorization, /^Bearer /);
  return { ok: true, json: async () => ({ model: 'openai/gpt-oss-120b', usage: { prompt_tokens: 10, completion_tokens: 5 },
    choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ type: 'function', function: { name: 'record_iep', arguments: JSON.stringify(args) } }] } }] }) };
};
const out = await extractIEPGroq(r.text, { apiKey: 'test', fetchImpl: mock });
const back = restore(out.data, r.map);
assert.match(back.goals[0].text, /^Evie will use her AAC/);
assert.deepEqual(back.objectives, []);            // missing arrays are filled in
assert.equal(out.usage.input_tokens, 10);

// rate limit surfaces as status 429
const limited = async () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'Rate limit reached' } }) });
await assert.rejects(extractIEPGroq('x', { apiKey: 't', fetchImpl: limited }), e => e.status === 429);

assert.equal(providerFromEnv({ GROQ_API_KEY: 'g' }), 'groq');
assert.equal(providerFromEnv({ ANTHROPIC_API_KEY: 'a' }), 'anthropic');
assert.equal(providerFromEnv({ GROQ_API_KEY: 'g', ANTHROPIC_API_KEY: 'a', AI_PROVIDER: 'anthropic' }), 'anthropic');
assert.equal(providerFromEnv({}), null);
console.log('groq selftest passed: tool call request, parse, restore, rate-limit error, provider selection.');

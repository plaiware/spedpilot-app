// SpedPilot — AI extraction: turns (redacted) IEP text into structured data.
// The AI only READS the document. SpedPilot's existing rules still decide the red flags and citations.

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';

export const SYSTEM_PROMPT = `You read U.S. special education documents (IEPs, ARD/IEP documents, 504 plans, evaluation reports) and extract their structure exactly as written.

Rules:
- Quote the document. Copy goal text, services and accommodations verbatim (fix only PDF line-wrap breaks). Never invent a baseline, date, number or service that is not in the text. Use null when something is missing.
- Names and identifiers have been replaced with placeholders like [Student], [Staff A], [School]. Keep the placeholders exactly as they appear.
- An ANNUAL GOAL is a statement of a skill or behavior the student is expected to achieve during the IEP year. These are NOT annual goals, even though many contain "will":
  - postsecondary / transition goals ("After high school, [Student] will attend college…")
  - placement or service statements ("[Student] will attend ECSE for four hours daily", "will receive speech therapy 30 minutes weekly", "will ride the bus")
  - form checkboxes and consideration statements ("The student will NOT be able to … WITHOUT assistive technology", "will make progress toward IEP goals and objectives with accommodations")
  - progress-reporting statements ("Progress reports will be provided every 9 weeks", "Parent will be notified…")
  - short-term objectives and benchmarks: list them under objectives, linked to their goal
  - present levels, parent concerns, student vision statements
  List each of these under not_goals with its kind, so the reader can see what was set aside and why.
- A goal is MEASURABLE only if it states a numeric or countable criterion for a specific, observable skill (e.g. "4 of 5 opportunities", "90% accuracy", "105 words per minute", "for ten minutes"). "Improve reading skills", "increase reading level", "improve … by 80%" (a percentage of nothing), and "will be successful in 75% of observations" with no named skill are NOT measurable. Explain your call in one short sentence.
- A criterion or measurement method may appear on the lines after the goal (e.g. "Criteria: 4 of 5 trials", "Method of Evaluation: …", "Target date: …"). Attach those lines to the goal they follow.
- minutes_per_week: convert only when the frequency is weekly or daily (daily = 5 school days). Use null for per-month, per-cycle, per-grading-period, "as needed", or blank amounts, and keep the original wording in frequency_text.
- Do not judge whether the IEP is legally adequate. Only report what it says.`;

const str = { type: ['string', 'null'] };
export const RECORD_TOOL = {
  name: 'record_iep',
  description: 'Record the structure of the IEP exactly as written.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['document_type', 'iep_start', 'iep_end', 'goals', 'objectives', 'not_goals', 'services', 'accommodations', 'progress_reporting', 'esy', 'placement'],
    properties: {
      document_type: { type: 'string', enum: ['IEP', 'ARD/IEP', '504 plan', 'evaluation report', 'other'] },
      iep_start: { ...str, description: 'Start date as written' },
      iep_end: { ...str, description: 'End / annual review date as written' },
      goals: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false,
          required: ['text', 'area', 'baseline', 'criterion', 'measurement_method', 'target_date', 'measurable', 'measurable_reason'],
          properties: {
            text: { type: 'string', description: 'The goal, verbatim' },
            area: { ...str, description: 'Reading, Math, Behavior, Communication, etc.' },
            baseline: { ...str, description: 'Baseline / present level tied to this goal, verbatim, or null' },
            criterion: { ...str, description: 'The numeric mastery criterion, or null' },
            measurement_method: { ...str, description: 'How progress is measured, or null' },
            target_date: { ...str, description: 'By when, as written, or null' },
            measurable: { type: 'boolean' },
            measurable_reason: { type: 'string' }
          }
        }
      },
      objectives: {
        type: 'array',
        items: { type: 'object', additionalProperties: false, required: ['text', 'goal_index'], properties: { text: { type: 'string' }, goal_index: { type: ['integer', 'null'], description: '0-based index into goals' } } }
      },
      not_goals: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: ['text', 'kind'],
          properties: { text: { type: 'string' }, kind: { type: 'string', enum: ['postsecondary', 'placement', 'service', 'form_checkbox', 'progress_reporting', 'present_level', 'parent_or_student_statement', 'other'] } }
        }
      },
      services: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: ['name', 'provider', 'frequency_text', 'minutes_per_week', 'location'],
          properties: { name: { type: 'string' }, provider: str, frequency_text: str, minutes_per_week: { type: ['number', 'null'] }, location: str }
        }
      },
      accommodations: { type: 'array', items: { type: 'string' } },
      progress_reporting: str,
      esy: { type: 'string', enum: ['yes', 'no', 'to be determined', 'not addressed'] },
      placement: str
    }
  }
};

/** Body for POST https://api.anthropic.com/v1/messages */
export function buildRequest(redactedText, model = DEFAULT_MODEL) {
  return {
    model,
    max_tokens: 8000,
    temperature: 0,
    system: SYSTEM_PROMPT,
    tools: [RECORD_TOOL],
    tool_choice: { type: 'tool', name: RECORD_TOOL.name },
    messages: [{ role: 'user', content: `Here is the document. Record its structure with the record_iep tool.\n\n<document>\n${redactedText}\n</document>` }]
  };
}

/** Pull the structured result out of a Messages API response. */
export function parseResponse(json) {
  if (json && json.type === 'error') throw new Error(json.error && json.error.message || 'API error');
  const block = (json && json.content || []).find(b => b.type === 'tool_use' && b.name === RECORD_TOOL.name);
  if (!block) throw new Error('The model did not return the IEP structure (stop_reason: ' + (json && json.stop_reason) + ')');
  if (json.stop_reason === 'max_tokens') throw new Error('The response was cut off; the document may be too long for one pass.');
  return block.input;
}

/** Call the API directly (used by the server function and by the eval harness). */
export async function extractIEP(redactedText, { apiKey, model = DEFAULT_MODEL, fetchImpl = fetch } = {}) {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(buildRequest(redactedText, model))
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${json && json.error && json.error.message || 'request failed'}`);
  return { data: parseResponse(json), usage: json.usage || null, model: json.model || model };
}

/* ---------- Groq (OpenAI-compatible chat completions, free tier available) ---------- */
export function buildGroqRequest(redactedText, model = DEFAULT_GROQ_MODEL) {
  return {
    model,
    temperature: 0,
    max_completion_tokens: 8000,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `Here is the document. Record its structure with the record_iep tool.\n\n<document>\n${redactedText}\n</document>` }
    ],
    tools: [{ type: 'function', function: { name: RECORD_TOOL.name, description: RECORD_TOOL.description, parameters: RECORD_TOOL.input_schema } }],
    tool_choice: { type: 'function', function: { name: RECORD_TOOL.name } }
  };
}

export function parseGroqResponse(json) {
  if (json && json.error) throw new Error(json.error.message || 'Groq API error');
  const choice = json && json.choices && json.choices[0];
  if (!choice) throw new Error('Empty response from Groq');
  if (choice.finish_reason === 'length') throw new Error('The response was cut off; the document may be too long for one pass.');
  const call = (choice.message && choice.message.tool_calls || []).find(c => c.function && c.function.name === RECORD_TOOL.name);
  if (!call) throw new Error('The model did not return the IEP structure');
  const data = typeof call.function.arguments === 'string' ? JSON.parse(call.function.arguments) : call.function.arguments;
  // Smaller open models sometimes omit optional arrays; normalise so the app can render safely.
  ['goals', 'objectives', 'not_goals', 'services', 'accommodations'].forEach(k => { if (!Array.isArray(data[k])) data[k] = []; });
  return data;
}

export async function extractIEPGroq(redactedText, { apiKey, model = DEFAULT_GROQ_MODEL, fetchImpl = fetch } = {}) {
  const res = await fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(buildGroqRequest(redactedText, model))
  });
  const json = await res.json();
  if (!res.ok) {
    const msg = json && json.error && json.error.message || 'request failed';
    const err = new Error(`Groq API ${res.status}: ${msg}`); err.status = res.status; throw err;
  }
  return { data: parseGroqResponse(json), usage: json.usage ? { input_tokens: json.usage.prompt_tokens, output_tokens: json.usage.completion_tokens } : null, model: json.model || model };
}

/** Pick the provider from the environment: AI_PROVIDER=groq|anthropic, or whichever key is set (Groq first). */
export function providerFromEnv(env) {
  const want = (env.AI_PROVIDER || '').toLowerCase();
  if (want === 'anthropic' && env.ANTHROPIC_API_KEY) return 'anthropic';
  if (want === 'groq' && env.GROQ_API_KEY) return 'groq';
  if (env.GROQ_API_KEY) return 'groq';
  if (env.ANTHROPIC_API_KEY) return 'anthropic';
  return null;
}

export async function extractWithEnv(redactedText, env) {
  const p = providerFromEnv(env);
  if (p === 'groq') return extractIEPGroq(redactedText, { apiKey: env.GROQ_API_KEY, model: env.GROQ_MODEL || DEFAULT_GROQ_MODEL });
  if (p === 'anthropic') return extractIEP(redactedText, { apiKey: env.ANTHROPIC_API_KEY, model: env.SPEDPILOT_MODEL || DEFAULT_MODEL });
  throw new Error('No AI provider is configured');
}

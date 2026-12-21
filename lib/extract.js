// SpedPilot — AI extraction: turns (redacted) IEP text into structured data.
// The AI only READS the document. SpedPilot's existing rules still decide the red flags and citations.

export const DEFAULT_MODEL = 'claude-sonnet-5-5';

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
- Always answer by calling the record_iep tool exactly once, with no other text.
- Do not judge whether the IEP is legally adequate. Only report what it says.
- suggested_goal: for each goal that is not measurable, or is missing a baseline, a criterion, a measurement method or a target date, write ONE stronger version a parent could propose at the meeting. Keep the same skill area and intent and the student's placeholder (e.g. [Student]). Use only facts already in the document (its dates, baselines, criteria); where a needed number is missing, leave a blank like "[baseline: __]" or "[__%]" instead of inventing one. Shape: "By <date>, given <supports>, [Student] will <observable skill> <criterion>, as measured by <method>." Use null for goals that already have all of these.`;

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
          required: ['text', 'area', 'baseline', 'criterion', 'measurement_method', 'target_date', 'measurable', 'measurable_reason', 'suggested_goal'],
          properties: {
            text: { type: 'string', description: 'The goal, verbatim' },
            area: { ...str, description: 'Reading, Math, Behavior, Communication, etc.' },
            baseline: { ...str, description: 'Baseline / present level tied to this goal, verbatim, or null' },
            criterion: { ...str, description: 'The numeric mastery criterion, or null' },
            measurement_method: { ...str, description: 'How progress is measured, or null' },
            target_date: { ...str, description: 'By when, as written, or null' },
            measurable: { type: 'boolean' },
            measurable_reason: { type: 'string' },
            suggested_goal: { ...str, description: 'A stronger version to propose, using placeholders and blanks for missing numbers; null if the goal is already complete' }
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
    max_tokens: 12000,
    temperature: 0,
    system: SYSTEM_PROMPT,
    tools: [RECORD_TOOL],
    // Some newer models reject a forced tool choice; 'auto' plus the instruction below is accepted by all of them.
    tool_choice: { type: 'auto' },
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
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 55000); // stay under Vercel's 60 s limit
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal: ctl.signal,
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(buildRequest(redactedText, model))
  });
  const json = await res.json().finally(() => clearTimeout(timer));
  if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${json && json.error && json.error.message || 'request failed'}`);
  return { data: parseResponse(json), usage: json.usage || null, model: json.model || model };
}

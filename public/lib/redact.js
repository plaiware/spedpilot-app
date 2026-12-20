// SpedPilot — on-device redaction.
// Runs in the browser (and in Node for tests) BEFORE any IEP text leaves the device.
// Replaces the child's name, staff names, dates of birth, ID numbers, phone numbers,
// emails, street addresses, school and district names with placeholders, and returns
// a map so the app can put the real values back into the results on the device.

const STOP = new Set(('Student Sample Name The This That These Those She He They His Her Their Parent Parents Teacher Teachers ' +
  'Goal Goals Objective Annual Present Reading Math Writing Behavior Speech Communication Services Service Progress ' +
  'Special Education General Classroom School District Campus Grade Date Dates IEP ARD Individualized Program Plan ' +
  'Evaluation Method Baseline Criteria Schedule Accommodations Placement Transition Area Need January February March ' +
  'April May June July August September October November December Monday Tuesday Wednesday Thursday Friday ' +
  'Yes No None Other Primary Disability Eligibility Autism Consultation Related Resource Room Least Restrictive ' +
  'Environment Extended Year Assistive Technology Woodcock Johnson WISC Broad Oral Language Fictitious Information ' +
  'KG PK EE PPCD ECSE Pre Kindergarten Local Enrollment MEDICAID Medicaid Position Signature Funding ID DOB SSN Phone Email Number Age Gender Ethnicity Address Information Massachusetts Texas California Arkansas Tennessee North Carolina Dakota Sample1 Mr Mrs Ms Miss Dr').split(/\s+/));

const NAME_TOKEN = "[A-Z][a-zA-Z'\u2019-]+";
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function addName(set, raw) {
  String(raw || '').replace(/\(([^)]*)\)/g, ' $1 ').split(/[\s,]+/).forEach(t => {
    t = t.replace(/[^A-Za-z'\u2019-]/g, '');
    if (t.length >= 2 && /^[A-Z]/.test(t) && !STOP.has(t)) set.add(t);
  });
}

/**
 * @param {string} text  Raw IEP text (already extracted from the PDF on the device)
 * @param {{names?: string[], school?: string}} [known]  Names the app already knows from the profile
 * @returns {{text: string, map: Record<string,string>, counts: Record<string,number>}}
 */
export function redact(text, known = {}) {
  let t = String(text || '');
  const map = {}; const counts = {};
  const put = (label, value) => {
    // Re-use the same placeholder for the same value; number extra ones (Staff A, Staff B…)
    const mine = k => k === `[${label}]` || new RegExp(`^\\[${esc(label)} [A-Z0-9]+\\]$`).test(k);
    for (const [k, v] of Object.entries(map)) if (v === value && mine(k)) return k;
    const n = Object.keys(map).filter(mine).length;
    const ph = n === 0 && label !== 'Staff' ? `[${label}]` : `[${label} ${label === 'Staff' ? String.fromCharCode(65 + n) : n + 1}]`;
    map[ph] = value; return ph;
  };
  const bump = k => { counts[k] = (counts[k] || 0) + 1; };

  // 0. Form layouts that put the values ABOVE their labels, e.g. Frontline/eSped headers:
  //      "Jane Doe KG 04/21/2021 185903 Oak Elementary"
  //      "Student Name Grade DOB Local ID Campus of Enrollment"
  //    and signature tables: "NAME POSITION DATE SIGNATURE" followed by "Jane Doe School Psychologist 12/18/2026".
  const formNames = new Set(); const formStaff = new Set(); const formParents = new Set();
  const lines = t.split('\n');
  lines.forEach((ln, i) => {
    if (/^\s*(student name|name of student)\b/i.test(ln) && /\b(DOB|date of birth|ID)\b/i.test(ln)) {
      let j = i - 1; while (j >= 0 && !lines[j].trim()) j--;
      if (j < 0) return;
      const v = lines[j];
      const nm = v.match(new RegExp(`^\\s*(${NAME_TOKEN}(?:\\s+${NAME_TOKEN}){1,2})\\b`));
      if (nm) nm[1].split(/\s+/).forEach(w => { if (!STOP.has(w) && !/^[A-Z]{1,3}$/.test(w)) formNames.add(w); });
    }
    if (/^\s*NAME\s+POSITION\b/i.test(ln)) {
      for (let j = i + 1; j < Math.min(lines.length, i + 25); j++) {
        const v = lines[j]; if (/^\s*page \d+/i.test(v) || /\u00a9/.test(v)) break;
        const nm = v.match(new RegExp(`^\\s*(${NAME_TOKEN}(?:\\s+${NAME_TOKEN}){1,2})\\s+(.*)$`));
        if (!nm) continue;
        const who = nm[1].split(/\s+/).filter(w => !STOP.has(w));
        const isParent = /\b(parent|guardian)\b/i.test(nm[2]);
        if (who.length < (isParent ? 1 : 2)) continue;
        (isParent ? formParents : formStaff).add(who.join(' '));
      }
    }
  });
  // Values line: dates and long numbers sitting beside the child's name are DOB / IDs.
  lines.forEach((ln, i) => {
    const next = (lines.slice(i + 1).find(x => x.trim()) || '');
    if (/^\s*(student name|name of student)\b/i.test(next) && /\b(DOB|date of birth|ID)\b/i.test(next)) {
      let v = ln;
      v = v.replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, d => { bump('dob'); return put('DOB', d); });
      v = v.replace(/\b\d{5,}\b/g, d => { bump('id'); return put('ID', d); });
      lines[i] = v;
    }
  });
  t = lines.join('\n');
  [...formStaff].sort((a, b) => b.length - a.length).forEach(n => { t = t.replace(new RegExp(`\\b${esc(n)}\\b`, 'g'), () => { bump('staff'); return put('Staff', n); }); });
  [...formParents].sort((a, b) => b.length - a.length).forEach(n => { t = t.replace(new RegExp(`\\b${esc(n)}\\b`, 'g'), () => { bump('name'); return put('Parent', n); }); });

  // 1. Structured identifiers (do these first so their digits/names don't confuse later steps)
  t = t.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, m => { bump('email'); return put('Email', m); });
  t = t.replace(/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}\b/g, m => { bump('phone'); return put('Phone', m); });
  t = t.replace(/\b(DOB|D\.O\.B\.|Date of Birth|Birth ?date)(\s*[:#]?\s*)([0-9]{1,4}[\/.-][0-9]{1,2}[\/.-][0-9]{2,4}|[A-Z][a-z]+\.? \d{1,2},? \d{4})/gi,
    (m, a, b, d) => { bump('dob'); return a + b + put('DOB', d); });
  t = t.replace(/\b(Student ID|State ID|Local ID|ID ?#|ID No\.?|ID|SSN|Medicaid(?: #| No\.?)?|PEIMS(?: #)?|SSID)(?![A-Za-z])(\s*[:#]?\s*)([A-Z0-9][A-Z0-9-]{3,})\b/g,
    (m, a, b, id) => /^(19|20)\d{2}$/.test(id) ? m : (bump('id'), a + b + put('ID', id)));
  t = t.replace(/\b\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s+(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Boulevard|Way|Ct|Court|Pkwy|Parkway|Cir|Circle|Trl|Trail)\b\.?(?:,?\s*(?:Apt|Unit|#)\s*\w+)?/g,
    m => { bump('address'); return put('Address', m); });
  t = t.replace(/\b[A-Z][a-z]+(?: [A-Z][a-z]+){0,2}, [A-Z]{2} \d{5}(?:-\d{4})?\b/g, m => { bump('address'); return put('City', m); });

  // 2. School and district names
  const schools = new Set(known.school ? [known.school] : []);
  t.replace(/\b(?:Campus|School|Attending School|Home School)\s*:\s*([A-Z][\w.'\u2019 -]{2,40}?)(?=\s{2,}|\s*$|\s+[A-Z][a-z]+:)/gm, (m, s) => { schools.add(s.trim()); return m; });
  t.replace(/\b((?:[A-Z][a-z'\u2019]+\s){1,3}(?:Elementary|Middle|High|Intermediate|Junior High|Primary|Academy)(?:\s+School)?)\b/g, (m, s) => { if (!/^(The|Special|General|Sample)\b/.test(s)) schools.add(s.trim()); return m; });
  [...schools].sort((a, b) => b.length - a.length).forEach(s => {
    t = t.replace(new RegExp(esc(s), 'g'), () => { bump('school'); return put('School', s); });
  });
  t = t.replace(/\b((?:[A-Z][a-z'\u2019]+\s){1,3}(?:ISD|CISD|USD|School District|Public Schools|Unified))\b/g, (m, d) => /^(The|School)\s/.test(d) ? m : (bump('district'), put('District', d)));

  // 3. Staff names with a title (Ms. Ramirez, Mr. Allen, Dr. Lee)
  t = t.replace(new RegExp(`\\b(Mr|Mrs|Ms|Miss|Dr)\\.?\\s+(${NAME_TOKEN})`, 'g'), (m, title, n) => {
    if (STOP.has(n)) return m; bump('staff'); return title + '. ' + put('Staff', n);
  });

  // 4. The child's name: from the profile, from labels, then from how the document talks about them
  const names = new Set(); (known.names || []).forEach(n => addName(names, n)); formNames.forEach(n => names.add(n));
  t.replace(new RegExp(`\\b(?:Student(?:'s)? Name|Student Information|Student|Child(?:'s)? Name|Name of Student)(?:\\s*:\\s*|[ \\t]+)(${NAME_TOKEN}(?:\\s+\\((?:${NAME_TOKEN})\\))?(?:\\s+${NAME_TOKEN}){0,2})`, 'g'),
    (m, n) => { if (!/^[A-Z]{1,3}$/.test(n.split(/\s+/)[0])) addName(names, n); return m; });
  if (!names.size) {
    // Unlabeled documents: the capitalised word that most often acts as the subject ("Henry will…", "Henry solves…")
    const tally = {};
    t.replace(new RegExp(`\\b(${NAME_TOKEN})(?:'s|\\u2019s)?\\s+(?:will|can|is|has|was|reads|solves|uses|decodes|requires|averaged|identifies|remains|combines|demonstrates|attends|chooses|leaves|needs|receives)\\b`, 'g'),
      (m, n) => { if (!STOP.has(n)) tally[n] = (tally[n] || 0) + 1; return m; });
    const best = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] >= 2) names.add(best[0]);
  }
  // Longest first so "Jimmy" isn't half-replaced inside another token
  const ordered = [...names].sort((a, b) => b.length - a.length);
  // The name the document uses most (often a nickname) becomes [Student]; any others become [Student name …]
  const uses = n => (t.match(new RegExp(`\\b${esc(n)}\\b`, 'g')) || []).length;
  const first = ordered.length ? [...names].sort((a, b) => uses(b) - uses(a))[0] : null;
  ordered.forEach(n => {
    const label = n === first || ordered.length === 1 ? 'Student' : 'Student name';
    t = t.replace(new RegExp(`(?<!\\[)\\b${esc(n)}\\b(?![^\\[\\]]*\\])`, 'g'), () => { bump('name'); return put(label, n); });
  });

  return { text: t, map, counts };
}

/** Put the real values back, on the device, into any string or JSON the server returned. */
export function restore(value, map) {
  const keys = Object.keys(map || {}).sort((a, b) => b.length - a.length);
  const fix = s => keys.reduce((acc, k) => acc.split(k).join(map[k]), s);
  if (typeof value === 'string') return fix(value);
  return JSON.parse(fix(JSON.stringify(value)));
}

/** Last-line check the server can run too: does anything that looks like direct PII remain? */
export function residualPII(text) {
  const hits = [];
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)) hits.push('email');
  if (/\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}\b/.test(text)) hits.push('phone');
  if (/\b(SSN|Social Security)\b\s*[:#]?\s*\d/i.test(text)) hits.push('ssn');
  return hits;
}

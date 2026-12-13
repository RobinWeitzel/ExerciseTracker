// Quick-entry notation, matching how sets are written in a notebook:
//
//   100 1x3@7, 90 4x5@7,7,8,8      top single-ish set, then back-off sets
//   4x5 @8                         weight carried over from the previous group
//   60kg 3x10 @ 8 ; w 40 2x5       ';' or a new line also separates groups
//   bw 3x8                         bodyweight (weight 0)
//
// A group is: [type] [weight[kg|lb]] SETSxREPS [@ RPE[,RPE...]]
//   type:  w / warmup, t / top, b / backoff, d / drop, a / amrap (optional)
//   RPE:   one value for all sets, or one per set. Use a dot for decimals (7.5).

const TYPE_TOKENS = {
  w: 'warmup', wu: 'warmup', warmup: 'warmup', 'warm-up': 'warmup',
  t: 'top', top: 'top',
  b: 'backoff', bo: 'backoff', backoff: 'backoff', 'back-off': 'backoff',
  d: 'drop', drop: 'drop',
  a: 'amrap', amrap: 'amrap',
};
const NUM = /^\d+(?:\.\d+)?$/;
const WEIGHT = /^(\d+(?:\.\d+)?)(kg|kgs|lb|lbs)?$/;
const SETS_REPS = /^(\d+)x(\d+)$/;
const UNIT = /^(kg|kgs|lb|lbs)$/;

const unitOf = (u) => (u ? (u.startsWith('lb') ? 'lb' : 'kg') : null);

export function parseQuick(input, { lastWeight = null } = {}) {
  const errors = [];
  const sets = [];
  let unit = null;

  const s = String(input).toLowerCase()
    .replace(/×/g, 'x')
    .replace(/(\d)\s*[x*]\s*(\d)/g, '$1x$2')
    .replace(/rpe/g, '@')
    .replace(/@/g, ' @ ')
    .replace(/(\d)\s+(kg|kgs|lb|lbs)\b/g, '$1$2')
    .replace(/[;\n|]+/g, ' | ')
    .replace(/(\w):/g, '$1 ');
  const tokens = s.split(/[\s,]+/).filter(Boolean);

  let pendingWeight = null;
  let pendingType = null;
  let weight = lastWeight;

  const isWeightToken = (t) => t === 'bw' || WEIGHT.test(t);

  for (let i = 0; i < tokens.length;) {
    const t = tokens[i];
    if (t === '|') { i++; continue; }
    if (TYPE_TOKENS[t]) { pendingType = TYPE_TOKENS[t]; i++; continue; }

    const sr = SETS_REPS.exec(t);
    if (sr) {
      i++;
      const n = Number(sr[1]);
      const reps = Number(sr[2]);
      if (n > 20) {
        errors.push(`"${t}" would be ${n} sets. For weight × reps write e.g. "${n} 1x${reps}".`);
        pendingWeight = null; pendingType = null;
        continue;
      }
      // Weight with an explicit unit may also follow: "4x5 100kg"
      if (pendingWeight == null && i < tokens.length && /^\d+(\.\d+)?(kg|kgs|lb|lbs)$/.test(tokens[i])) {
        const m = WEIGHT.exec(tokens[i]);
        pendingWeight = Number(m[1]); unit = unitOf(m[2]); i++;
      }
      const rpes = [];
      if (tokens[i] === '@') {
        i++;
        while (i < tokens.length && rpes.length < n && NUM.test(tokens[i])) {
          const next = tokens[i + 1];
          // A number followed by SETSxREPS or a unit starts the next group (it is a weight).
          if (next && (SETS_REPS.test(next) || UNIT.test(next) || TYPE_TOKENS[next])) {
            if (rpes.length > 0) break;
          }
          rpes.push(Number(tokens[i])); i++;
        }
        if (!rpes.length) errors.push(`Expected an RPE after "@" in "${t}".`);
      }
      if (pendingWeight != null) weight = pendingWeight;
      const bad = rpes.find((r) => r < 1 || r > 10);
      if (bad != null) errors.push(`RPE ${bad} in "${t}" is outside 1–10.`);
      let perSet;
      if (rpes.length === 0) perSet = Array(n).fill(null);
      else if (rpes.length === 1) perSet = Array(n).fill(rpes[0]);
      else if (rpes.length === n) perSet = rpes;
      else {
        errors.push(`"${t}" has ${n} sets but ${rpes.length} RPE values. Give one RPE for all sets or one per set.`);
        perSet = null;
      }
      if (perSet) {
        for (let k = 0; k < n; k++) {
          sets.push({ type: pendingType || 'working', weight, reps, rpe: perSet[k] });
        }
      }
      pendingWeight = null; pendingType = null;
      continue;
    }

    if (isWeightToken(t)) {
      if (t === 'bw') pendingWeight = 0;
      else {
        const m = WEIGHT.exec(t);
        pendingWeight = Number(m[1]);
        if (m[2]) unit = unitOf(m[2]);
      }
      i++;
      continue;
    }
    if (t === '@') { errors.push('"@" must follow sets×reps, e.g. 4x5@8.'); i++; continue; }
    errors.push(`Didn't understand "${t}".`);
    i++;
  }
  if (pendingWeight != null && !errors.length) errors.push('A weight at the end has no sets×reps after it.');
  return { sets, errors, unit };
}

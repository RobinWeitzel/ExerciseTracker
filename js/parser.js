// Quick-entry notation, matching how sets are written in a notebook:
//
//   100 1x3@7, 90 4x5@7,7,8,8      top single-ish set, then back-off sets
//   4x5 @8                         weight carried over from the previous group
//   60kg 3x10 @ 8 ; w 40 2x5       ';' or a new line also separates groups
//   bw 3x8                         bodyweight (weight 0)
//   90 4x5@8>7,7,8,8               prescribed RPE 8, actual RPE 7, 7, 8, 8
//   90 4x5@8>                      prescribed RPE only (actual filled in later)
//
// A group is: [type] [weight[kg|lb]] SETSxREPS [@ [TARGET>] RPE[,RPE...]]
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

// Own keys only: "constructor" or "toString" must not be read as a set type.
const typeOf = (t) => (Object.hasOwn(TYPE_TOKENS, t) ? TYPE_TOKENS[t] : null);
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
    .replace(/>/g, ' > ')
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
    if (typeOf(t)) { pendingType = typeOf(t); i++; continue; }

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
      // Read a list of up to n RPE values. A number followed by SETSxREPS, a unit or a
      // type starts the next group (it is a weight).
      const readList = () => {
        const out = [];
        while (i < tokens.length && out.length < n && NUM.test(tokens[i])) {
          const next = tokens[i + 1];
          if (out.length > 0 && next && (SETS_REPS.test(next) || UNIT.test(next) || typeOf(next))) break;
          out.push(Number(tokens[i])); i++;
        }
        return out;
      };
      const expand = (vals, what) => {
        if (vals.length === 0) return Array(n).fill(null);
        if (vals.length === 1) return Array(n).fill(vals[0]);
        if (vals.length === n) return vals;
        errors.push(`"${t}" has ${n} sets but ${vals.length} ${what} values. Give one for all sets or one per set.`);
        return null;
      };
      let rpes = [];
      let targets = [];
      if (tokens[i] === '@') {
        i++;
        const first = readList();
        if (tokens[i] === '>') {
          i++;
          targets = first;
          if (!targets.length) errors.push(`Expected a target RPE before ">" in "${t}".`);
          rpes = readList();
        } else {
          rpes = first;
          if (!rpes.length) errors.push(`Expected an RPE after "@" in "${t}".`);
        }
      }
      if (pendingWeight != null) weight = pendingWeight;
      const bad = [...rpes, ...targets].find((r) => r < 1 || r > 10);
      if (bad != null) errors.push(`RPE ${bad} in "${t}" is outside 1–10.`);
      const perSet = expand(rpes, 'RPE');
      const perTarget = expand(targets, 'target RPE');
      if (perSet && perTarget) {
        for (let k = 0; k < n; k++) {
          sets.push({ type: pendingType || 'working', weight, reps, rpe: perSet[k], targetRpe: perTarget[k] });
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
    if (t === '@' || t === '>') { errors.push(`"${t}" must follow sets×reps, e.g. 4x5@8 or 4x5@8>7,8.`); i++; continue; }
    errors.push(`Didn't understand "${t}".`);
    i++;
  }
  if (pendingWeight != null && !errors.length) errors.push('A weight at the end has no sets×reps after it.');
  return { sets, errors, unit };
}

// Tiny declarative validator. A schema is { field: rule }, rule = { type, required, nullable, min, max, maxLen, enum, pattern, items, check }.
// type: 'string' | 'int' | 'number' | 'bool' | 'array' | 'object'.
// validate(schema, input, { partial }) -> { ok, value, errors }. Unknown fields are dropped.

export class ValidationError extends Error {
  constructor(fields, message = 'Invalid input') {
    super(message);
    this.fields = fields;
    this.status = 400;
    this.code = 'validation';
  }
}

function checkOne(rule, v) {
  if (v === null) return rule.nullable ? null : 'must not be null';
  switch (rule.type) {
    case 'string':
      if (typeof v !== 'string') return 'must be a string';
      if (rule.trim !== false) v = v.trim();
      if (rule.min != null && v.length < rule.min) return `must be at least ${rule.min} characters`;
      if (v.length > (rule.maxLen ?? 1000)) return `must be at most ${rule.maxLen ?? 1000} characters`;
      if (rule.pattern && !rule.pattern.test(v)) return 'has an invalid format';
      break;
    case 'int':
      if (typeof v !== 'number' || !Number.isInteger(v)) return 'must be an integer';
      if (rule.min != null && v < rule.min) return `must be >= ${rule.min}`;
      if (rule.max != null && v > rule.max) return `must be <= ${rule.max}`;
      break;
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v)) return 'must be a number';
      if (rule.min != null && v < rule.min) return `must be >= ${rule.min}`;
      if (rule.max != null && v > rule.max) return `must be <= ${rule.max}`;
      break;
    case 'bool':
      if (typeof v !== 'boolean') return 'must be true or false';
      break;
    case 'array':
      if (!Array.isArray(v)) return 'must be an array';
      if (v.length > (rule.maxItems ?? 100)) return `must have at most ${rule.maxItems ?? 100} items`;
      if (rule.items) {
        const out = [];
        for (const item of v) {
          const r = checkOne(rule.items, item);
          if (typeof r === 'string') return `item: ${r}`;
          out.push(r === null ? null : r.ok);
        }
        v = out;
      }
      break;
    case 'object':
      if (typeof v !== 'object' || Array.isArray(v)) return 'must be an object';
      break;
    default:
      throw new Error(`bad rule type ${rule.type}`);
  }
  if (rule.enum && !rule.enum.includes(v)) return `must be one of: ${rule.enum.join(', ')}`;
  if (rule.check) {
    const msg = rule.check(v);
    if (msg) return msg;
  }
  return { ok: v };
}

export function validate(schema, input, { partial = false } = {}) {
  const errors = {};
  const value = {};
  if (input == null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: { _: 'body must be a JSON object' }, value };
  }
  for (const [key, rule] of Object.entries(schema)) {
    const has = Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined;
    if (!has) {
      if (rule.required && !partial) errors[key] = 'is required';
      else if (!partial && 'default' in rule) value[key] = rule.default;
      continue;
    }
    const r = checkOne(rule, input[key]);
    if (r === null) value[key] = null;
    else if (typeof r === 'string') errors[key] = r;
    else value[key] = r.ok;
  }
  return { ok: Object.keys(errors).length === 0, errors, value };
}

/** Throws ValidationError, otherwise returns the cleaned value. */
export function parse(schema, input, opts) {
  const r = validate(schema, input, opts);
  if (!r.ok) throw new ValidationError(r.errors);
  return r.value;
}

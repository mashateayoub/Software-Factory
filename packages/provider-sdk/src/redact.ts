const PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}/g, '[REDACTED_ANTHROPIC_KEY]'],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}/g, '[REDACTED_OPENAI_KEY]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED_JWT]'],
  [/(\bBearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi, '$1[REDACTED]'],
  [
    // `${VAR}` and Compose's `${VAR:?message}` name a value; they are not one. A default (`${VAR:-value}`) is redacted.
    /((?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*(?:=|(?<!\$\{[A-Za-z_]\w*):|:(?!\?))\s*)("?)(?!\$\{[A-Za-z_]\w*(?::?\?[^}]*)?\}\2(?=$|[\s"']))[^\s"']{4,}\2/gi,
    '$1$2[REDACTED]$2',
  ],
  [/(postgres(?:ql)?:\/\/[^:\s/]+:)(?!\$\{[A-Za-z_]\w*\}@)[^@\s]+@/gi, '$1[REDACTED]@'],
];

/** Remove credential-looking values before anything is logged or persisted. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const [re, replacement] of PATTERNS) out = out.replace(re, replacement);
  return out;
}

/** Redact every string inside a JSON-like value (objects, arrays), preserving its shape. */
export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redactSecrets(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v)) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, redactDeep(v)]),
    ) as T;
  return value;
}

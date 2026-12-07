const SENSITIVE_KEYS = new Set([
  'password',
  'currentpassword',
  'newpassword',
  'passwordhash',
  'password_hash',
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'cookie',
  'set-cookie',
  'secret',
  'totpsecret',
  'totp_secret_enc',
  'credential',
  'jwtsecret',
  'backupencryptionkey',
]);

export function redactSensitive(value, depth = 0) {
  if (depth > 8) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redactSensitive(item, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactSensitive(v, depth + 1);
    }
  }
  return out;
}

export const securityLogger = {
  info(event, context = {}) {
    console.log(
      JSON.stringify({
        level: 'info',
        ts: new Date().toISOString(),
        event,
        ...redactSensitive(context),
      })
    );
  },
  warn(event, context = {}) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        ts: new Date().toISOString(),
        event,
        ...redactSensitive(context),
      })
    );
  },
  error(event, context = {}) {
    console.error(
      JSON.stringify({
        level: 'error',
        ts: new Date().toISOString(),
        event,
        ...redactSensitive(context),
      })
    );
  },
};

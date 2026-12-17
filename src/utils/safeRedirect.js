// After login we send the user back to the page they wanted (?next=/account).
// If we trusted any value, an attacker could craft /login?next=https://evil.com
// (an "open redirect"). Only same-site paths are allowed.

function safeRedirectPath(value, fallback = '/') {
  if (typeof value !== 'string') return fallback;
  if (!value.startsWith('/')) return fallback;     // must be a path on this site
  if (value.startsWith('//')) return fallback;     // "//evil.com" is protocol-relative
  if (value.includes('\\')) return fallback;       // browsers treat "/\evil.com" like "//"
  if (/[\r\n]/.test(value)) return fallback;       // no header-injection characters
  return value;
}

module.exports = { safeRedirectPath };
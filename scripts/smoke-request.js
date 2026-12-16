const timeout = Number(process.env.SMOKE_TIMEOUT_MS ?? 5000);
if (!Number.isInteger(timeout) || timeout < 10 || timeout > 60000) {
  throw new Error('SMOKE_TIMEOUT_MS must be 10–60000');
}

module.exports = function smokeRequest(url, init = {}) {
  const target = new URL(url);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  if (/(^|\.)(wealthwiseedu\.com|wealthwise\.ng|socialsky\.app|socialskyapp\.vercel\.app)$/.test(target.hostname.replace(/\.+$/, ''))) {
    throw new Error('Refusing a production smoke target');
  }
  if (!local && (process.env.NODE_ENV === 'test' || target.protocol !== 'https:' ||
      process.env.SMOKE_STAGING_ORIGIN !== target.origin)) {
    throw new Error('Use loopback or explicitly configure SMOKE_STAGING_ORIGIN for HTTPS staging');
  }
  if (target.username || target.password) throw new Error('Do not embed credentials in BASE_URL');
  const headers = new Headers(init.headers);
  if (['/health/metrics', '/metrics'].includes(target.pathname) && process.env.METRICS_TOKEN) {
    headers.set('Authorization', 'Bearer ' + process.env.METRICS_TOKEN);
  }
  // The same abort signal remains active while the response body is being read.
  return fetch(target, { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(timeout) });
};

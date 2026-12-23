import assert from 'node:assert/strict';
import worker from '../src/worker.js';

const env = {
  ALLOWED_ORIGINS: 'https://jolly-grass-f0e7.abdoulouai.workers.dev',
  API_RATE_LIMIT: '3',
  WEB_RATE_LIMIT: '10',
  AI_API_KEY: 'super-secret-do-not-leak'
};

// 1. Main page serves 200 HTML with security headers and zero leaked secrets
const homeRes = await worker.fetch(new Request('https://jolly-grass-f0e7.abdoulouai.workers.dev/'), env);
assert.equal(homeRes.status, 200);
assert.ok(homeRes.headers.get('Content-Security-Policy'));
assert.equal(homeRes.headers.get('X-Frame-Options'), 'DENY');
assert.equal(homeRes.headers.get('X-Content-Type-Options'), 'nosniff');
const html = await homeRes.text();
assert.ok(html.includes('محاكي التوجيه الجامعي الجزائري'));
assert.ok(!html.includes('super-secret-do-not-leak'), 'Secrets must NEVER appear in client HTML');

// 2. Favicon returns 200 SVG (fixes 404 console error)
const favRes = await worker.fetch(new Request('https://jolly-grass-f0e7.abdoulouai.workers.dev/favicon.ico'), env);
assert.equal(favRes.status, 200);
assert.ok(favRes.headers.get('Content-Type').includes('image/svg+xml'));

// 3. CORS blocks untrusted origins on /api/*
const badCors = await worker.fetch(
  new Request('https://jolly-grass-f0e7.abdoulouai.workers.dev/api/health', {
    headers: { Origin: 'https://evil.example.com', 'CF-Connecting-IP': '1.2.3.4' }
  }),
  env
);
assert.equal(badCors.status, 403, 'Untrusted origin must be blocked by CORS policy');

// 4. CORS allows configured origin & rate limiter enforces limit with 429
for (let i = 0; i < 3; i++) {
  const ok = await worker.fetch(
    new Request('https://jolly-grass-f0e7.abdoulouai.workers.dev/api/health', {
      headers: { Origin: 'https://jolly-grass-f0e7.abdoulouai.workers.dev', 'CF-Connecting-IP': '9.9.9.9' }
    }),
    env
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://jolly-grass-f0e7.abdoulouai.workers.dev');
  const body = await ok.json();
  assert.equal(body.secretsConfigured, true);
  assert.equal(JSON.stringify(body).includes('super-secret-do-not-leak'), false);
}

const limited = await worker.fetch(
  new Request('https://jolly-grass-f0e7.abdoulouai.workers.dev/api/health', {
    headers: { Origin: 'https://jolly-grass-f0e7.abdoulouai.workers.dev', 'CF-Connecting-IP': '9.9.9.9' }
  }),
  env
);
assert.equal(limited.status, 429, 'Exceeding rate limit must return 429 Too Many Requests');
assert.ok(limited.headers.get('Retry-After'));

console.log('ALL WORKER SECURITY TESTS PASSED!');

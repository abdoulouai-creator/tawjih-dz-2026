// ============================================================================
// Tawjih DZ v2 — Hardened Cloudflare Worker
// Implements: Strict CORS allowlist, Rate Limiting (binding + fallback),
// Security Headers (CSP/HSTS/XFO), Environment Secrets isolation & SVG Favicon
// ============================================================================

import { INDEX_HTML } from './html-bundle.js';

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0f766e"/><path d="M32 14L8 26l24 12 24-12-24-12zm-14 18v12c0 4 6.3 7 14 7s14-3 14-7V32l-14 7-14-7z" fill="#ffffff"/></svg>`;

// Lightweight per-isolate sliding window fallback when Cloudflare Rate Limiting binding isn't attached
const ipBuckets = new Map();

function checkMemoryRateLimit(key, limit, windowMs = 60_000) {
  const now = Date.now();
  const entry = ipBuckets.get(key);
  if (!entry || now - entry.windowStart >= windowMs) {
    ipBuckets.set(key, { count: 1, windowStart: now });
    // Prevent unbounded map growth under heavy traffic
    if (ipBuckets.size > 5000) {
      for (const [k, v] of ipBuckets) {
        if (now - v.windowStart >= windowMs) ipBuckets.delete(k);
      }
    }
    return { allowed: true, remaining: limit - 1, resetSec: Math.ceil(windowMs / 1000) };
  }
  entry.count += 1;
  const resetSec = Math.max(1, Math.ceil((windowMs - (now - entry.windowStart)) / 1000));
  return {
    allowed: entry.count <= limit,
    remaining: Math.max(0, limit - entry.count),
    resetSec
  };
}

function getAllowedOrigins(env) {
  const raw = env?.ALLOWED_ORIGINS || 'https://jolly-grass-f0e7.abdoulouai.workers.dev';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function buildSecurityHeaders(extra = {}) {
  return {
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'"
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    ...extra
  };
}

function buildCorsHeaders(origin, allowedOrigins) {
  if (!origin) return {};
  if (!allowedOrigins.includes(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

async function applyRateLimit(request, env, isApi) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const key = `${isApi ? 'api' : 'web'}:${ip}`;

  // Prefer Cloudflare native Rate Limiting binding if configured
  if (env?.RATE_LIMITER && typeof env.RATE_LIMITER.limit === 'function') {
    const { success } = await env.RATE_LIMITER.limit({ key });
    return { allowed: success, remaining: success ? 1 : 0, resetSec: 60 };
  }

  const limit = isApi ? Number(env?.API_RATE_LIMIT || 60) : Number(env?.WEB_RATE_LIMIT || 180);
  return checkMemoryRateLimit(key, limit, 60_000);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isApi = url.pathname.startsWith('/api/');
    const allowedOrigins = getAllowedOrigins(env);
    const origin = request.headers.get('Origin');

    // Enforce strict CORS on API routes
    if (isApi) {
      const cors = buildCorsHeaders(origin, allowedOrigins);
      if (origin && cors === null) {
        return new Response(JSON.stringify({ error: 'Origin not allowed by CORS policy' }), {
          status: 403,
          headers: buildSecurityHeaders({ 'Content-Type': 'application/json; charset=utf-8' })
        });
      }

      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: buildSecurityHeaders(cors || {})
        });
      }

      const rl = await applyRateLimit(request, env, true);
      if (!rl.allowed) {
        return new Response(JSON.stringify({ error: 'تم تجاوز الحد المسموح من الطلبات. يرجى المحاولة بعد دقيقة.' }), {
          status: 429,
          headers: buildSecurityHeaders({
            'Content-Type': 'application/json; charset=utf-8',
            'Retry-After': String(rl.resetSec),
            'X-RateLimit-Remaining': '0',
            ...(cors || {})
          })
        });
      }

      if (url.pathname === '/api/health' && request.method === 'GET') {
        // Secrets (e.g. env.AI_API_KEY) remain strictly server-side; only expose boolean presence
        return new Response(
          JSON.stringify({
            status: 'ok',
            app: 'tawjih-dz-v2',
            corsRestricted: true,
            secretsConfigured: Boolean(env?.AI_API_KEY)
          }),
          {
            status: 200,
            headers: buildSecurityHeaders({
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-RateLimit-Remaining': String(rl.remaining),
              ...(cors || {})
            })
          }
        );
      }

      return new Response(JSON.stringify({ error: 'Not Found' }), {
        status: 404,
        headers: buildSecurityHeaders({
          'Content-Type': 'application/json; charset=utf-8',
          ...(cors || {})
        })
      });
    }

    // Only allow GET/HEAD for static web routes
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: buildSecurityHeaders() });
    }

    const rl = await applyRateLimit(request, env, false);
    if (!rl.allowed) {
      return new Response('Too Many Requests', {
        status: 429,
        headers: buildSecurityHeaders({ 'Retry-After': String(rl.resetSec) })
      });
    }

    // Serve crisp SVG favicon cleanly (eliminates 404 in browser console)
    if (url.pathname === '/favicon.ico' || url.pathname === '/favicon.svg') {
      return new Response(FAVICON_SVG, {
        status: 200,
        headers: buildSecurityHeaders({
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=604800'
        })
      });
    }

    // Serve the self-contained HTML application
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return new Response(INDEX_HTML, {
        status: 200,
        headers: buildSecurityHeaders({
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=300'
        })
      });
    }

    return new Response('Not Found', { status: 404, headers: buildSecurityHeaders() });
  }
};

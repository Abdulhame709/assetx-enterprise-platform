/** @type {import('next').NextConfig} */
const isDev = process.env.NODE_ENV === 'development';

// Compensating control for tokens kept in localStorage (see TD-PLT-010): a
// successful XSS still runs, but it cannot load remote scripts or exfiltrate to
// arbitrary origins. Inline scripts are required by the pre-paint theme/lang
// script and Next's bootstrap; a nonce-based policy is the follow-up step.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? ' ws: http: https:' : ''}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), geolocation=(self), microphone=()' },
];

const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  // The dev server only trusts its own hostname (localhost) by default. Opening
  // the app as http://127.0.0.1:3000 otherwise blocks Next's dev endpoints, the
  // client never hydrates, and the login form falls back to a native submit.
  ...(isDev ? { allowedDevOrigins: ['127.0.0.1'] } : {}),
  // The browser must never call a sandbox-local address. API calls use the
  // relative `/api` base (see lib/api/client.ts) and the Next.js server proxies
  // them to the running backend (default http://127.0.0.1:3001, overridable via
  // API_PROXY_TARGET for other environments).
  typescript: { ignoreBuildErrors: false },
  async headers() {
    return [
      {
        // Dynamic/app responses must never be cached by browsers or proxies.
        source: '/:path*',
        headers: [
          ...securityHeaders,
          {
            key: 'Cache-Control',
            value: 'no-store, no-cache, must-revalidate, max-age=0',
          },
        ],
      },
      {
        // Hashed build assets are safe to cache forever. Declared last so it
        // overrides the catch-all no-store above (Next applies the last
        // matching header for a given key).
        source: '/_next/static/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:3001'}/:path*`,
      },
    ];
  },
};

export default nextConfig;

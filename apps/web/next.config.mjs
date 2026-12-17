/** @type {import('next').NextConfig} */
const API = process.env.API_URL || 'http://localhost:4000';

export default {
  output: 'standalone',
  poweredByHeader: false,
  // Same-origin proxy: the refresh cookie stays first-party (SameSite=Strict) and no CORS is needed.
  async rewrites() {
    return [
      { source: '/api/v1/:path*', destination: `${API}/api/v1/:path*` },
      { source: '/api/docs/:path*', destination: `${API}/api/docs/:path*` },
      { source: '/api/openapi.json', destination: `${API}/api/openapi.json` },
    ];
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(self), geolocation=(self), microphone=()' },
        { key: 'Content-Security-Policy', value: "default-src 'self'; img-src 'self' data: blob: https://*.tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : '') + "; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'" },
      ],
    }];
  },
};

/** @type {import('next').NextConfig} */
const path = require("node:path");
const nextConfig = {
  reactStrictMode: true,
  // Prompt #28: standalone server for the small production Docker image.
  // Tracing root is web/ itself now that web is an independent app.
  output: "standalone",
  outputFileTracingRoot: __dirname,
  async rewrites() {
    // Production routes /api through Caddy to the API container on the same origin.
    // On Vercel, set API_ORIGIN to the Render API URL; Vercel then rewrites /api
    // to that origin so the browser stays same-origin and host-only cookies work.
    if (process.env.NODE_ENV === "production") {
      const apiOrigin = (process.env.API_ORIGIN ?? "").replace(/\/+$/, "");
      if (!apiOrigin) return [];
      return [
        {
          source: "/api/:path*",
          destination: `${apiOrigin}/api/:path*`,
        },
      ];
    }
    return {
      beforeFiles: [
        {
          source: "/api/:path*",
          destination: "http://127.0.0.1:4000/api/:path*",
        },
      ],
    };
  },
  webpack: (config, { isServer: _isServer }) => {
    config.resolve.alias["@"] = path.resolve(__dirname, "src");
    return config;
  },
};
module.exports = nextConfig;

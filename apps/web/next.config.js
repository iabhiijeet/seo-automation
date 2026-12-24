/** @type {import('next').NextConfig} */
const path = require("node:path");
const nextConfig = {
  reactStrictMode: true,
  // Prompt #28: standalone server for the small production Docker image.
  output: "standalone",
  outputFileTracingRoot: path.resolve(__dirname, "../.."),
  async rewrites() {
    // Production routes /api through Caddy to the API container on the same origin.
    // The local dev rewrite to 127.0.0.1:4000 must not be active in production.
    if (process.env.NODE_ENV === "production") return [];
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

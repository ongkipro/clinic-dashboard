import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Docker image runs the traced standalone server (DEL-4).
  output: "standalone",
  // No `X-Powered-By: Next.js` on any host (edge drill finding, HYG-AUDIT-79): it only advertises the framework.
  poweredByHeader: false,
  cacheComponents: true,
  experimental: {
    // PR-97 evidence files are up to 5 MB (multipart overhead included); every action
    // still validates its own input sizes.
    serverActions: { bodySizeLimit: "6mb" },
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      // Tailwind for global stylesheets only: "as: *.css" would turn a *.module.css
      // into a plain stylesheet and drop its class-name exports.
      "*.css": {
        condition: { all: [{ not: "foreign" }, { not: { path: "*.module.css" } }] },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

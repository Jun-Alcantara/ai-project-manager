import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Emits .next/standalone with a self-contained server.js and only the
  // node_modules actually imported — keeps the Docker runtime stage small.
  output: "standalone",
};

export default nextConfig;

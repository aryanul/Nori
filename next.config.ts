import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Loads its optional providers by name at runtime, which bundling breaks.
  serverExternalPackages: ["mem0ai"],
};

export default nextConfig;

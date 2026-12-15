import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Keep generated agent notes out of the repository so its text stays under
  // project control and no external generator rewrites tracked files.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  // ADR-001 enforces tenant isolation in the database, not the ORM. Nothing in
  // this config may introduce a second data path.
  typedRoutes: true,
};

export default nextConfig;

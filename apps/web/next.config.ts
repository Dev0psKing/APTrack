import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // ADR-001 enforces tenant isolation in the database, not the ORM. Nothing in
  // this config may introduce a second data path.
  typedRoutes: true,
};

export default nextConfig;

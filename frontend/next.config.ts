import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.NEXT_PUBLIC_PAGES === "true"
    ? { output: "export" as const, basePath: "/aerocopilot" }
    : {}),
  reactStrictMode: true,
  devIndicators: false,
};

export default nextConfig;

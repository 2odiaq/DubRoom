import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // vinext checks multipart POSTs here before routing them to the media API.
    // Allow a 25 MiB file plus its multipart headers and metadata.
    serverActions: { bodySizeLimit: "26mb" },
  },
};

export default nextConfig;

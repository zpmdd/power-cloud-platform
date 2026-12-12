/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  async redirects() {
    return ["/", "/dashboard"].map((source) => ({
      source,
      destination: "/dashboard/energy",
      permanent: false,
    }));
  },
};

export default nextConfig;

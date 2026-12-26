/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  async redirects() {
    return ["/", "/dashboard"].map((source) => ({
      source,
      destination: "/dashboard/work/home",
      permanent: false,
    }));
  },
};

export default nextConfig;

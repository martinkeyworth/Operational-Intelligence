/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  experimental: {
    // Payslip PDFs (up to 3 MB each) are uploaded one per server action call.
    serverActions: { bodySizeLimit: "4mb" },
  },
}

export default nextConfig

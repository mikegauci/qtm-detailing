import type { NextConfig } from "next";

function getSupabaseHostname(): string | undefined {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();

  if (!supabaseUrl) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "SUPABASE_URL is required for production builds. Set it in your deployment environment.",
      );
    }
    return undefined;
  }

  try {
    return new URL(supabaseUrl).hostname;
  } catch {
    throw new Error("SUPABASE_URL must be a valid URL.");
  }
}

const supabaseHost = getSupabaseHostname();

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["@ffmpeg-installer/ffmpeg"],
  outputFileTracingIncludes: {
    "/api/google-drive/thumbnail/*": ["./node_modules/@ffmpeg-installer/linux-x64/**/*"],
    "/api/admin/photos": ["./node_modules/@ffmpeg-installer/linux-x64/**/*"],
    "/api/admin/video/*": ["./node_modules/@ffmpeg-installer/linux-x64/**/*", "./public/qtm-logo.png"],
  },
  experimental: {
    optimizePackageImports: ["lucide-react", "motion"],
  },
  async redirects() {
    return [
      {
        source: "/pricing",
        destination: "/qtm-detailing-pricing-page",
        permanent: true,
      },
    ];
  },
  images: supabaseHost
    ? {
        remotePatterns: [
          {
            protocol: "https",
            hostname: supabaseHost,
            pathname: "/storage/v1/object/public/**",
          },
          {
            protocol: "https",
            hostname: supabaseHost,
            pathname: "/storage/v1/object/sign/**",
          },
        ],
      }
    : undefined,
};

export default nextConfig;

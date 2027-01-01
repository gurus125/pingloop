import { NextResponse } from "next/server";

// Digital Asset Links for Android App Links verification.
// Set ANDROID_SHA256_CERT_FINGERPRINTS to your signing certificate fingerprint(s)
// (keytool -list -v -keystore pingloop-release.jks), comma-separated.
export function GET() {
  const fingerprints = (process.env.ANDROID_SHA256_CERT_FINGERPRINTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!fingerprints.length) return NextResponse.json([], { headers: { "cache-control": "public, max-age=300" } });
  return NextResponse.json(
    [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: { namespace: "android_app", package_name: process.env.ANDROID_PACKAGE_NAME ?? "app.pingloop.mobile", sha256_cert_fingerprints: fingerprints },
      },
    ],
    { headers: { "cache-control": "public, max-age=3600" } },
  );
}

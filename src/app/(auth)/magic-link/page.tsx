import type { Metadata } from "next";
import { MagicLink } from "./magic";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function MagicLinkPage({ searchParams }: PageProps<"/magic-link">) {
  const sp = await searchParams;
  return <MagicLink token={typeof sp.token === "string" ? sp.token : ""} />;
}

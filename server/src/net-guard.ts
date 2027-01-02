import { lookup } from "node:dns/promises";
import net from "node:net";
import { env } from "./env";

/** True for loopback, private, link-local, CGNAT, multicast, reserved and unspecified ranges. */
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === "::" || v === "::1") return true;
    if (v.startsWith("::ffff:")) return isPrivateAddress(v.slice(7));
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v);
  }
  return true;
}

const PROD_SMTP_PORTS = new Set([25, 465, 587, 2525]);
const PROD_HTTP_PORTS = new Set([443, 8443]);
const PROD_IMAP_PORTS = new Set([993, 143]);

export class UnsafeHostError extends Error {}

/**
 * Vet a user-supplied outbound host (SSRF protection). In production (unless
 * ALLOW_PRIVATE_HOSTS=true) private addresses and unusual ports are refused. Returns the
 * resolved IP to connect to, so a later DNS change can't redirect the connection (rebinding).
 */
export async function vetOutboundHost(host: string, port: number, kind: "smtp" | "https" | "imap" = "smtp"): Promise<{ address: string; pinned: boolean }> {
  const allowPrivate = !env.isProd || process.env.ALLOW_PRIVATE_HOSTS === "true";
  if (!host || host.length > 253 || /[\s/@]/.test(host)) throw new UnsafeHostError("Invalid host name");
  const ports = kind === "smtp" ? PROD_SMTP_PORTS : kind === "imap" ? PROD_IMAP_PORTS : PROD_HTTP_PORTS;
  if (!allowPrivate && !ports.has(port)) throw new UnsafeHostError(`Port ${port} is not allowed; use ${[...ports].join(", ")}`);
  if (allowPrivate) return { address: host, pinned: false };
  let addresses: { address: string }[];
  try {
    addresses = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  } catch {
    throw new UnsafeHostError(`Could not resolve ${host}`);
  }
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new UnsafeHostError(`${host} resolves to a private or reserved address, which is not allowed`);
  }
  return { address: addresses[0].address, pinned: true };
}

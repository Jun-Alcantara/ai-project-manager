import * as dns from 'dns/promises';
import { URL } from 'url';

function ipToBytes(ip: string): number[] {
  const parts = ip.split('.');
  return parts.map((p) => parseInt(p, 10));
}

function ipv6ToBytes(ip: string): number[] {
  const bytes: number[] = [];
  const parts = ip.split(':');

  let i = 0;
  while (i < parts.length) {
    if (parts[i] === '') {
      const remaining = parts.length - i - 1;
      const fill = 8 - bytes.length / 2 - remaining;
      for (let j = 0; j < fill; j++) {
        bytes.push(0, 0);
      }
    } else {
      const num = parseInt(parts[i], 16);
      bytes.push((num >> 8) & 0xff, num & 0xff);
    }
    i++;
  }

  while (bytes.length < 16) {
    bytes.push(0);
  }

  return bytes.slice(0, 16);
}

function isPrivateIPv4(ip: string): boolean {
  const bytes = ipToBytes(ip);
  if (bytes.length !== 4) return false;

  // 0.0.0.0/8
  if (bytes[0] === 0) return true;
  // 10.0.0.0/8
  if (bytes[0] === 10) return true;
  // 127.0.0.0/8
  if (bytes[0] === 127) return true;
  // 169.254.0.0/16
  if (bytes[0] === 169 && bytes[1] === 254) return true;
  // 172.16.0.0/12
  if (bytes[0] === 172 && bytes[1] >= 16 && bytes[1] <= 31) return true;
  // 192.168.0.0/16
  if (bytes[0] === 192 && bytes[1] === 168) return true;
  // 224.0.0.0/4 (multicast)
  if (bytes[0] >= 224 && bytes[0] <= 239) return true;
  // 240.0.0.0/4 (reserved)
  if (bytes[0] >= 240) return true;

  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const bytes = ipv6ToBytes(ip);
  if (bytes.length < 16) return false;

  // ::1/128 loopback
  const isLoopback = bytes.every((b, i) => (i < 15 ? b === 0 : b === 1));
  if (isLoopback) return true;
  // ::/128 unspecified
  const isUnspecified = bytes.every((b) => b === 0);
  if (isUnspecified) return true;
  // fc00::/7 unique local
  if ((bytes[0] & 0xfe) === 0xfc) return true;
  // fe80::/10 link-local
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true;
  // ff00::/8 multicast
  if (bytes[0] === 0xff) return true;

  return false;
}

export async function validateUrl(rawUrl: string): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(
      `Invalid URL: "${rawUrl}". Provide a full URL with scheme (https://...).`,
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Unsupported protocol "${parsed.protocol}". Only http and https are allowed.`,
    );
  }

  let addresses: { address: string; family: number }[];
  try {
    addresses = await dns.lookup(parsed.hostname, { all: true });
  } catch {
    throw new Error(
      `DNS lookup failed for "${parsed.hostname}". The domain may not exist.`,
    );
  }

  for (const addr of addresses) {
    const ip = addr.address;
    if (addr.family === 4 && isPrivateIPv4(ip)) {
      throw new Error(
        `Access denied: "${parsed.hostname}" resolves to a private/restricted IP address (${ip}).`,
      );
    }
    if (addr.family === 6 && isPrivateIPv6(ip)) {
      throw new Error(
        `Access denied: "${parsed.hostname}" resolves to a private/restricted IP address (${ip}).`,
      );
    }
  }

  return parsed.href;
}

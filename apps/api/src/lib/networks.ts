import { BlockList, isIP } from 'node:net';

/**
 * A list of networks as `ADMIN_ALLOWED_NETWORKS` gives them (plan §2.5.1):
 * comma-separated CIDRs or single addresses, IPv4 and IPv6 mixed.
 */
export interface NetworkList {
  /** Whether the address lies in one of the networks. */
  contains(address: string | undefined): boolean;
  /** The entries as configured, for the start message. */
  readonly entries: readonly string[];
}

/**
 * The IPv4 address inside an IPv4-mapped IPv6 address (`::ffff:192.0.2.1`),
 * which is how Node reports IPv4 clients on a dual-stack socket — otherwise
 * the address unchanged. Without it, a `192.168.0.0/16` entry would never
 * match a client that is plainly in that network.
 */
function unmapped(address: string): string {
  const match = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  return match?.[1] ?? address;
}

/**
 * Parses a network list. Throws on the first malformed entry, so a typo stops
 * the start instead of silently opening (or closing) the admin area.
 */
export function parseNetworkList(value: string): NetworkList {
  const blockList = new BlockList();
  const entries = value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');

  for (const entry of entries) {
    const [address = '', prefixText, ...rest] = entry.split('/');
    const family = isIP(address);
    if (family === 0 || rest.length > 0) throw new Error(`Not an IP address or CIDR: ${entry}`);
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (prefixText === undefined) {
      blockList.addAddress(address, type);
      continue;
    }
    const prefix = Number(prefixText);
    const maxPrefix = family === 4 ? 32 : 128;
    if (!/^\d+$/.test(prefixText) || prefix > maxPrefix) {
      throw new Error(`Not a valid prefix length in: ${entry}`);
    }
    blockList.addSubnet(address, prefix, type);
  }

  return {
    entries,
    contains(rawAddress) {
      if (rawAddress === undefined) return false;
      const address = unmapped(rawAddress);
      const family = isIP(address);
      if (family === 0) return false;
      return blockList.check(address, family === 4 ? 'ipv4' : 'ipv6');
    },
  };
}

import type { ChannelId } from "../contracts/composer.ts";

const CHANNEL_HOST_ORIGINS: Readonly<Partial<Record<ChannelId, readonly string[]>>> = {
  x: ["https://x.com/*", "https://twitter.com/*"],
  "x-article": ["https://x.com/*", "https://twitter.com/*"],
  "x-long": ["https://x.com/*", "https://twitter.com/*"],
  substack: ["https://substack.com/*", "https://*.substack.com/*"],
  "substack-note": ["https://substack.com/*", "https://*.substack.com/*"],
  medium: ["https://medium.com/*"],
  linkedin: ["https://www.linkedin.com/*"],
  "linkedin-article": ["https://www.linkedin.com/*"],
  threads: ["https://www.threads.net/*"],
  bsky: ["https://bsky.app/*"],
  instagram: ["https://www.instagram.com/*"],
  reddit: ["https://www.reddit.com/*"],
  farcaster: ["https://farcaster.xyz/*", "https://warpcast.com/*"],
};

export function getHostOriginsForChannels(channels: readonly ChannelId[]): string[] {
  const seen = new Set<string>();
  for (const ch of channels) {
    const list = CHANNEL_HOST_ORIGINS[ch];
    if (!list) continue;
    for (const origin of list) {
      seen.add(origin);
    }
  }
  return [...seen];
}

export async function hasChannelHostPermissions(channels: readonly ChannelId[]): Promise<boolean> {
  const origins = getHostOriginsForChannels(channels);
  if (origins.length === 0) return true;
  if (typeof chrome === "undefined" || !chrome.permissions?.contains) return true;
  try {
    return await chrome.permissions.contains({ origins });
  } catch {
    return false;
  }
}

export function requestChannelHostPermissions(channels: readonly ChannelId[]): Promise<boolean> {
  const origins = getHostOriginsForChannels(channels);
  if (origins.length === 0) return Promise.resolve(true);
  if (typeof chrome === "undefined" || !chrome.permissions?.request) return Promise.resolve(true);
  try {
    return chrome.permissions.request({ origins }).catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

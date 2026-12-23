import { cityOriginPattern, isBuiltInCityHost } from "./city-registry.ts";

export async function hasCityHostPermission(
  host: string,
  protocol?: "https" | "http",
): Promise<boolean> {
  if (isBuiltInCityHost(host)) return true;
  if (typeof chrome === "undefined" || !chrome.permissions?.contains) return true;
  const origin = cityOriginPattern({
    host,
    ...(protocol ? { protocol } : {}),
  });
  try {
    return await chrome.permissions.contains({ origins: [origin] });
  } catch {
    return false;
  }
}

export function requestCityHostPermission(
  host: string,
  protocol?: "https" | "http",
): Promise<boolean> {
  if (isBuiltInCityHost(host)) return Promise.resolve(true);
  if (typeof chrome === "undefined" || !chrome.permissions?.request) return Promise.resolve(true);
  const origin = cityOriginPattern({
    host,
    ...(protocol ? { protocol } : {}),
  });
  try {
    return chrome.permissions.request({ origins: [origin] }).catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

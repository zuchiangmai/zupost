import { defineConfig } from "wxt";
import wasm from "vite-plugin-wasm";

const OFFICIAL_EXTENSION_PUBLIC_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwFBQmTmAz91CutlhBcRt" +
  "tXk50GXRSQJr22AnAcuEsRt7TVWH85riGPmN1bo581ZtvG3DX+nlevzIktb6yZuM" +
  "yLHCexvjZleqrDgLCWtTFf0c+rRa4qBbdEug/pGsYzD8p4sK/kPQ3E7FKBemFvk1" +
  "zm1zUdK4UOMkLMAGzMlsFfROT8yPeMbU9XfzhAY7jEmN8mOjus1ZMUchbaUSVW5j" +
  "7t1tTq78lfnLLgnxYqwBtLkfw14qDVuFOpK+CXI2Wp+IsOYOiS/2Q4j2RKbFLf4K" +
  "m6DYMAotku+AJK0Kr+LStl18KGYCQGUwrFO5T6dVEdpXuDOaSex8BRKxr+cEOsrt" +
  "swIDAQAB";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  vite: () => ({
    plugins: [wasm()],
    build: {
      target: "esnext",
    },
  }),
  hooks: {
    "build:manifestGenerated": (wxt, manifest) => {
      if (wxt.config.mode === "development" || !manifest.content_scripts) return;
      for (const cs of manifest.content_scripts) {
        if (cs.matches) {
          cs.matches = cs.matches.filter((m) => m !== "http://127.0.0.1/*");
        }
      }
    },
  },
  manifest: ({ mode }) => {
    const devHosts = mode === "development" ? ["http://127.0.0.1/*"] : [];
    const iconMap = {
      16: "icon/16.png",
      32: "icon/32.png",
      48: "icon/48.png",
      128: "icon/128.png",
    };
    return {
      default_locale: "en",
      name: "__MSG_appName__",
      short_name: "ZuPost",
      description: "__MSG_appDesc__",
      key: OFFICIAL_EXTENSION_PUBLIC_KEY,
      icons: iconMap,
      permissions: [
        "tabs",
        "tabGroups",
        "scripting",
        "storage",
        "cookies",
        "sidePanel",
      ],
      host_permissions: [
        "https://polis.exe.xyz/*",
        "https://zuchiangmai.com/*",
        "https://*.zuzalu.ink/*",
        ...devHosts,
      ],
      optional_host_permissions: [
        "https://*/*",
        "https://x.com/*",
        "https://twitter.com/*",
        "https://*.substack.com/*",
        "https://substack.com/*",
        "https://medium.com/*",
        "https://www.linkedin.com/*",
        "https://www.threads.net/*",
        "https://bsky.app/*",
        "https://www.instagram.com/*",
        "https://www.reddit.com/*",
        "https://farcaster.xyz/*",
        "https://warpcast.com/*",
      ],
      externally_connectable: {
        matches: [
          "https://zuchiangmai.com/*",
          "https://*.zuzalu.ink/*",
          ...devHosts,
        ],
      },
      action: {
        default_title: "__MSG_actionTitle__",
        default_icon: iconMap,
      },
      side_panel: {
        default_path: "sidepanel.html",
      },
      content_security_policy: {
        extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
      },
    };
  },
});

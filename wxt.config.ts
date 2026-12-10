import { defineConfig } from "wxt";
import wasm from "vite-plugin-wasm";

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
      name: "ZuPost",
      short_name: "ZuPost",
      description: "Multi-platform creator studio and draft composer bridged with zuchiangmai.com identity and Archive.",
      icons: iconMap,
      permissions: [
        "tabs",
        "tabGroups",
        "scripting",
        "storage",
        "cookies",
        "sidePanel",
        "contextMenus",
      ],
      host_permissions: [
        "https://zuchiangmai.com/*",
        "https://*.zuzalu.ink/*",
        ...devHosts,
      ],
      optional_host_permissions: [
        "https://x.com/*",
        "https://*.substack.com/*",
        "https://substack.com/*",
        "https://medium.com/*",
        "https://www.linkedin.com/*",
        "https://www.threads.net/*",
        "https://bsky.app/*",
        "https://www.instagram.com/*",
        "https://www.reddit.com/*",
      ],
      externally_connectable: {
        matches: [
          "https://zuchiangmai.com/*",
          "https://*.zuzalu.ink/*",
          ...devHosts,
        ],
      },
      action: {
        default_title: "Open ZuPost Side Panel",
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

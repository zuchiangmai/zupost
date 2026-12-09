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
  manifest: {
    name: "ZuPost",
    short_name: "ZuPost",
    description: "Multi-platform creator studio and draft composer bridged with zuchiangmai.com identity and Archive.",
    permissions: [
      "tabs",
      "tabGroups",
      "scripting",
      "storage",
      "cookies",
      "sidePanel",
      "contextMenus",
      "notifications",
    ],
    host_permissions: [
      "https://zuchiangmai.com/*",
      "https://*.zuzalu.ink/*",
      "http://127.0.0.1/*",
      "https://x.com/*",
      "https://*.substack.com/*",
      "https://substack.com/*",
      "https://medium.com/*",
      "https://www.linkedin.com/*",
      "https://www.threads.net/*",
      "https://bsky.app/*",
      "https://www.instagram.com/*",
      "https://www.reddit.com/*",
      "https://warpcast.com/*",
    ],
    externally_connectable: {
      matches: [
        "https://zuchiangmai.com/*",
        "https://*.zuzalu.ink/*",
        "http://127.0.0.1/*",
      ],
    },
    action: {
      default_title: "Open ZuPost Side Panel",
    },
    side_panel: {
      default_path: "sidepanel.html",
    },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
  },
});

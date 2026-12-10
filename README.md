# ZuPost

Multi-platform creator studio and draft composer Chrome extension (WXT + Manifest V3 + `Tiptap + Loro`), bridged with `zuchiangmai.com` (`pol`) for identity (`did:zu` entities) and Archive materials.

## Highlights

- **Three-Stage Calm Workflow**:
  - **Workspace Hub**: Separate **My Content** (`Drafts`, `Published` with live external links and inline referenced materials) from **City Archive** (`Media Library` with 7-column month calendar popover and searchable event picker).
  - **Calm Archival Editor**: Frameless warm paper canvas (`Essay`, `Short / Thread`, `Photos`, `Clip`), on-demand pure media drawer, and asset detail lightbox with one-click **Convert to Essay**.
  - **Two-Column Distribute Studio**: Per-platform format selection, full scrollable long-article preview, inline card editing with mobile fold line, sequential canonical link relay, and **draft-only safety** (never auto-clicks final public Publish).
- **Multi-Format Overseas Matrix (v1)**:
  - **X**: `X Article` (`x.com/compose/articles`), `Thread`, `Long Post` (up to 25,000 chars)
  - **LinkedIn**: `Feed Post` (with fold line), `LinkedIn Article` (`linkedin.com/article/new/`)
  - **Substack**: `Full Post`, `Substack Note`
  - **Bluesky**, **Instagram** (`4:5` carousel), **Reddit**, **Medium**, **Threads**, **Farcaster**
- **Zero Credential Export**: Reuses your existing local Chrome login sessions without uploading cookies or tokens, and avoids `<all_urls>` or `debugger` permissions.

## Official Chrome Web Store Identity

- **Extension ID**: `mjbnpdpglidodmhpfkealfefkohbkobc`
- **Chrome Web Store URL**: `https://chromewebstore.google.com/detail/zupost/mjbnpdpglidodmhpfkealfefkohbkobc`
- **Privacy Policy**: [PRIVACY.md](PRIVACY.md)

## Build & Load in Chrome

```sh
npm install
npm run verify:static
npm test
npm run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `.output/chrome-mv3`.
3. Sign in to `https://zuchiangmai.com/post` in Chrome, then open **ZuPost** from the toolbar side panel or Studio tab.

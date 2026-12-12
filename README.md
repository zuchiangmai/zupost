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

## Preparing an event recap

1. In Pol Post, open a generated event draft in ZuPost. Choose **Illustrated story** or **Edited transcript** in the editor. Each edition has its own local edits. A new Pol revision opens separately from earlier edits.
2. Review images, captions and source materials. ZuPost uses explicit companion draft IDs. If an event has several speakers, open the speaker’s specific draft.
3. Open **Distribute**, choose signed-in channels and prepare the drafts together. ZuPost renders SVG slides as PNG before handoff. Review and publish each draft on its platform.
4. Check **Published** for the links. If ZuPost cannot detect a link, paste the published URL when prompted. Pending receipts stay in this browser and retry when the same city and viewer sync again.

For an offline editor preview, serve the build directory as a local static site and open `/studio.html?demo=1&draft=event-story`. This preview uses sample material and simulated channels.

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

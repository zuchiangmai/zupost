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

### Choose a version for each account

In Post, select a saved language version for each connected account. Open ZuPost and check the title, introduction, images and captions for that account. Only explicitly linked editions appear together. A different article from the same event stays separate. If a version changed or a connection expired, return to Post to confirm it again.

Each queued draft keeps its own text, media and credits. A retry uses that snapshot. For a task with several versions, update an older extension before opening the task. Unconnected users can still edit and store their work.

### Save an illustrated article to several X accounts

In **Distribute**, choose **X Article** for each signed-in account. Keep the X editor open while ZuPost adds the cover, body images and captions. ZuPost checks the account again after switching and reopens each saved article before advancing. **Saved in X** means the draft has passed that check. Publishing remains a separate action in X.

If saving stops, leave the article open and use **Retry** on the same delivery. ZuPost checks its saved address before filling missing items. If the address was lost, a single exact title match in the visible X list can recover an interrupted draft when the text matches and ZuPost image markers remain. Conflicting accounts, duplicate titles and changes to text or existing captions stop recovery. Keep your edits in X and review the draft before continuing.

For an offline editor preview, serve the build directory as a local static site and open `/studio.html?demo=1&draft=event-story`. This preview uses sample material and simulated channels.

## Official Chrome Web Store Identity

- **Extension ID**: `mjbnpdpglidodmhpfkealfefkohbkobc`
- **Chrome Web Store URL**: `https://chromewebstore.google.com/detail/zupost/mjbnpdpglidodmhpfkealfefkohbkobc`
- **Privacy Policy**: [PRIVACY.md](PRIVACY.md)

## Build & Load in Chrome

```sh
npm install
npm run verify
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `.output/chrome-mv3`.
3. Sign in to `https://zuchiangmai.com/post` in Chrome, then open **ZuPost** from the toolbar side panel or Studio tab.

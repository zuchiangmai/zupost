# zupost

Independent multi-platform creator publishing browser extension (Manifest V3, built on **WXT + React + Tiptap + Loro**). `zupost` utilizes native Chrome Extension capabilities — a full-tab **Studio Workbench**, a persistent **Chrome Side Panel** (`chrome.sidePanel`), local zero-OAuth browser session reuse, and single-concurrency tab-group draft injection — while coupling with `zuchiangmai.com` (`pol`) **strictly for Identity (`did:zu` & entity roles) and Data (`Archive` / `Vault` material libraries, `ZuTalk` quotes, `Decks`, `Loro` synced manuscripts, and unified `post/note` receipts)**.

## How the 4 Content Types Are Solved

| Content Type | Contract Payload | Pipeline & Browser Injection |
|---|---|---|
| **Long-Form Article** (`文章`) | `ArticleWork` (`Tiptap + Loro`) | Clean semantic HTML paste + reverse-`blockIndex` image pasting on X Articles (`x-article`), ProseMirror injection on `substack`, `medium`, `linkedin-article`. |
| **Tweet & Thread** (`推文 / 串推`) | `ShortPostWork` (`segments[]`) | Auto-splits under platform char budgets (`280` X / `300` Bluesky / `500` Threads), optional Wave-1 → Wave-2 canonical article URL relay into closing post, multi-segment composer stepping (`x`, `bsky`, `threads`, `substack-note`, `farcaster`). |
| **Image-Text Carousel** (`图文 / 轮播`) | `ShortPostWork` (`media[]` / `deckPdf`) | Selects matching `AspectSlot` crop (`4:5` / `1:1` / `16:9`), generates `4:5` `ZuTalk` waveform `Quote Card` PNGs, attaches native PDF Deck to LinkedIn Shadow DOM composer or multi-image `DataTransfer` to Instagram / Reddit. |
| **Video** (`视频`) | `VideoWork` + `AssetRef.stream` | Short clips (`<= 15 MB`) flow directly into native `<input type="file">` (`x`, `threads`, `instagram`, `youtube`); large `100 MB+` talks route through the reserved `AssetRef.stream` v2 chunked uploader seam with zero core refactor. |

## Load Unpacked Extension in Chrome

```sh
npm install
npm run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Select **Load unpacked** and pick `.output/chrome-mv3`.
3. Select the **ZuPost** toolbar icon to open the **Chrome Side Panel**, or select **Open Studio** for the full 3-column workbench.

## Documentation & Attribution

- Product & Architecture Specification (PRD v2): [docs/PRD.md](docs/PRD.md)
- Upstream Open-Source Attribution (pinned commit SHAs): [UPSTREAM.md](UPSTREAM.md)
- Repository Rules & Invariants: [AGENTS.md](AGENTS.md)

## Verification

```sh
npm run verify:static
npm test
npm run build
```

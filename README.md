# zupost

Independent multi-platform creator publishing browser extension (Manifest V3, built on **WXT + React + Tiptap + Loro**). `zupost` utilizes native Chrome Extension capabilities — a full-tab **Studio Workbench**, a persistent **Chrome Side Panel** (`chrome.sidePanel`), local zero-OAuth browser session reuse, and tab-group sequential media/draft injection — while coupling with `zuchiangmai.com` (`pol`) **strictly for Identity (`did:zu` & entity roles) and Data (`Archive` / `Vault` material libraries, `ZuTalk` quotes, `Decks`, `Loro` synced manuscripts, and `post/note` receipts)**.

## Documentation

- Product & Architecture Specification (PRD): [docs/PRD.md](docs/PRD.md)
- Repository Rules & Invariants: [AGENTS.md](AGENTS.md)

## Scope

1. **v1 Overseas Full Matrix**: X Articles (`x-article`), X Posts & Multi-Tweet Threads (`x`), Substack Newsletters & Notes (`substack`, `substack-note`), Medium (`medium`), LinkedIn Posts / PDF Slide Carousels & Articles (`linkedin`, `linkedin-article`), Threads (`threads`), Bluesky (`bsky`), Instagram Carousels (`instagram`), Reddit (`reddit`), and Farcaster (`farcaster`).
2. **zuchiangmai.com Data & Identity Bridge**: Browse and insert event `Photos`, speaker `Decks`, `ZuTalk` timestamped quotes, and `Notes` directly from `Archive` and `Vault`; sync collaborative manuscripts with `svc-agent` via `Loro`; write published URLs back to `Garden` and `Echo`.
3. **v2 Reserved Seams**: Domestic adapters (`wechat-mp`, `rednote`) + pluggable `PreflightHook` compliance stage, and `AssetRef.stream` for large `video` / `audio` deliveries.

## Verification

```sh
npm run verify:static
npm test
```

# zupost

Browser extension (Manifest V3, built on WXT + Vite + TypeScript) that bridges `Pol Post` (`zuchiangmai.com/post` and sister Zu cities) directly into external creator draft editors — including X Articles, WeChat Official Accounts, Substack, and RedNote — without server API fees, OAuth developer keys, or cookie exfiltration.

## Documentation

- Product & Architecture Requirements (PRD): [docs/PRD.md](docs/PRD.md)
- Repository Rules & Security Invariants: [AGENTS.md](AGENTS.md)

## Architecture Summary

1. **Zero-Config Domain Binding**: Binds exclusively to allowlisted city domains via Chrome `externally_connectable` (`https://zuchiangmai.com/*`, `https://*.zuzalu.ink/*`, `http://127.0.0.1:*/*`). No pairing tokens, no extension popup editor, and zero persistent DOM injection on social sites.
2. **Single Sequential Composer Core + Composable Capability Bricks**: Runs a single tab-group sequential runner (`ZuChiangMai Drafts`) across selected channels while each thin platform adapter composes shared format-morphing, media-delivery, editor-write, and rate-pacing primitives.
3. **Future-Ready Seams**: `AssetRef` reserves `stream` for large video and podcast files; `PublishWork` reserves `video` and `audio` variants; `PublishJob` accepts both `web` clicks and signed `agent` outbox tasks from `svc-agent`.

## Verification

```sh
npm run verify
```

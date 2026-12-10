# Upstream Open-Source Attribution

`zupost` directly reuses and adapts battle-tested permissive open-source modules rather than re-inventing fragile DOM selectors or editor primitives:

| Upstream Project | License | Pinned Commit SHA | Reused Modules |
|---|---|---|---|
| [`leaperone/MultiPost-Extension`](https://github.com/leaperone/MultiPost-Extension) | Apache-2.0 | `5522ca01100a58572de3a652aebd7851f5fa648a` | Overseas composer DOM injectors (`xarticle.ts`, `substack.ts`, `medium.ts`, `x.ts`, `linkedin.ts`, `threads.ts`, `bluesky.ts`, `instagram.ts`, `reddit.ts`, `dynamic/substack.ts`, `video/youtube.ts`), stripped of auto-publish clicks to enforce the draft-only safety invariant. |
| [`JimLiu/baoyu-skills`](https://github.com/JimLiu/baoyu-skills) | MIT | `bf1ff076e25f8da4a339eb1c8cf03361fea5ea4c` | Multilingual X Articles selectors (`baoyu-post-to-x/scripts/x-article.ts`), Draft.js contenteditable target (`.DraftEditor-editorContainer`), and reverse-block-order image pasting. The CDP/`Input.insertText` launcher is not vendored. |
| [`vercel/chatbot`](https://github.com/vercel/chatbot) | Apache-2.0 | `a8989b522fa3672a2ae52f053105e40993b36ca1` | Native ProseMirror inline suggestion decoration plugin (`lib/editor/suggestions.tsx`). |
| [`loro-dev/loro`](https://github.com/loro-dev/loro) & [`loro-prosemirror`](https://github.com/loro-dev/loro-prosemirror) | MIT | npm dependency | CRDT manuscript state tree, `LoroSyncPlugin`, and `LoroUndoPlugin`. |
| [`zuchiangmai/pol`](https://github.com/zuchiangmai/pol) (`market/post`, `ui-theme`) | MIT | workspace sibling | `Paper & Ink Civic` design tokens (`tokens.css`) and Archive material-shelf interaction patterns (`article-reference.tsx`). |

X Articles and X post filling borrows technique only from additional projects (synthetic `ClipboardEvent` with `DataTransfer` populated before the event, file-input attachment, and a manual rich-text paste fallback). GPL-3.0 sources such as `wechatsync/Wechatsync` are not copied. This repository has no `LICENSE` file, so it stays all-rights-reserved; MIT and Apache-2.0 code already listed above may be adapted here only with the notices in `NOTICE`.

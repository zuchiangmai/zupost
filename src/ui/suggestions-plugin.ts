import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { StoredSuggestion } from "../core/manuscript-loro.ts";

export interface PositionedSuggestion extends StoredSuggestion {
  readonly from: number;
  readonly to: number;
}

export interface SuggestionsPluginState {
  readonly decorations: DecorationSet;
  readonly items: readonly PositionedSuggestion[];
}

export const suggestionsPluginKey = new PluginKey<SuggestionsPluginState>("zupost-suggestions");

export function findTextSpanInDoc(
  doc: ProseMirrorNode,
  needle: string,
): { readonly from: number; readonly to: number } | null {
  if (!needle) return null;
  let found: { readonly from: number; readonly to: number } | null = null;
  doc.nodesBetween(0, doc.content.size, (node, pos) => {
    if (node.isText && node.text) {
      const idx = node.text.indexOf(needle);
      if (idx !== -1) {
        found = { from: pos + idx, to: pos + idx + needle.length };
        return false;
      }
    }
    return true;
  });
  return found;
}

export function buildSuggestionDecorations(
  doc: ProseMirrorNode,
  suggestions: readonly StoredSuggestion[],
  onResolve: (id: string, accept: boolean) => void,
  labels?: { readonly accept: string; readonly dismiss: string },
): SuggestionsPluginState {
  const decos: Decoration[] = [];
  const positioned: PositionedSuggestion[] = [];

  for (const s of suggestions) {
    const span = s.targetText ? findTextSpanInDoc(doc, s.targetText) : null;
    const from = span?.from ?? Math.max(1, doc.content.size - 1);
    const to = span?.to ?? from;
    positioned.push({ ...s, from, to });

    if (span && span.to > span.from) {
      decos.push(
        Decoration.inline(span.from, span.to, {
          class: "zp-suggest-highlight",
        }),
      );
    }

    decos.push(
      Decoration.widget(
        to,
        () => {
          const wrap = document.createElement("span");
          wrap.className = "zp-suggest-pill";
          const label = document.createElement("span");
          label.textContent = s.summary;
          const acceptBtn = document.createElement("button");
          acceptBtn.type = "button";
          acceptBtn.className = "zp-suggest-btn accept";
          acceptBtn.textContent = labels?.accept ?? "Accept";
          acceptBtn.onclick = () => onResolve(s.id, true);
          const dismissBtn = document.createElement("button");
          dismissBtn.type = "button";
          dismissBtn.className = "zp-suggest-btn";
          dismissBtn.textContent = labels?.dismiss ?? "Dismiss";
          dismissBtn.onclick = () => onResolve(s.id, false);
          wrap.append(label, acceptBtn, dismissBtn);
          return wrap;
        },
        { side: 1 },
      ),
    );
  }

  return {
    decorations: DecorationSet.create(doc, decos),
    items: positioned,
  };
}

export function createSuggestionsPlugin(): Plugin<SuggestionsPluginState> {
  return new Plugin<SuggestionsPluginState>({
    key: suggestionsPluginKey,
    state: {
      init() {
        return { decorations: DecorationSet.empty, items: [] };
      },
      apply(tr: Transaction, prev: SuggestionsPluginState) {
        const meta = tr.getMeta(suggestionsPluginKey) as SuggestionsPluginState | undefined;
        if (meta) return meta;
        return {
          decorations: prev.decorations.map(tr.mapping, tr.doc),
          items: prev.items,
        };
      },
    },
    props: {
      decorations(state) {
        return suggestionsPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
      },
    },
  });
}

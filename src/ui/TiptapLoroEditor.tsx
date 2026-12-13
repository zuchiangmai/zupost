import { Extension } from "@tiptap/core";
import { ArticleImageNode } from "./article-image.ts";
import Placeholder from "@tiptap/extension-placeholder";
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { type LoroDocType, LoroSyncPlugin, LoroUndoPlugin } from "loro-prosemirror";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import type { StoredSuggestion } from "../core/manuscript-loro.ts";
import {
  buildSuggestionDecorations,
  createSuggestionsPlugin,
  findTextSpanInDoc,
  suggestionsPluginKey,
} from "./suggestions-plugin.ts";

function escapeAttr(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export interface TiptapLoroEditorProps {
  readonly loroDoc: LoroDocType;
  readonly initialHtml: string;
  readonly previews?: readonly { readonly asset: { readonly cid: string }; readonly previewUrl?: string }[];
  readonly placeholder: string;
  readonly acceptLabel: string;
  readonly dismissLabel: string;
  readonly suggestions: readonly StoredSuggestion[];
  readonly onEditorReady?: (editor: Editor) => void;
  readonly onStateTick?: () => void;
  readonly onUpdateContent: (html: string, plainText: string) => void;
  readonly onResolveSuggestion: (id: string, accept: boolean) => void;
}

export function TiptapLoroEditor(props: TiptapLoroEditorProps): ReactNode {
  const {
    loroDoc,
    initialHtml,
    previews,
    placeholder,
    acceptLabel,
    dismissLabel,
    suggestions,
    onEditorReady,
    onStateTick,
    onUpdateContent,
    onResolveSuggestion,
  } = props;
  const seededRef = useRef(false);

  const collabExtension = useMemo(
    () =>
      Extension.create({
        name: "zupostLoroCollab",
        addProseMirrorPlugins() {
          return [
            LoroSyncPlugin({ doc: loroDoc }),
            LoroUndoPlugin({ doc: loroDoc }),
            createSuggestionsPlugin(),
          ];
        },
      }),
    [loroDoc],
  );

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        undoRedo: false,
        link: {
          openOnClick: false,
        },
      }),
      ArticleImageNode,
      Placeholder.configure({
        placeholder,
      }),
      collabExtension,
    ],
    content: "",
    onSelectionUpdate() {
      onStateTick?.();
    },
    onUpdate({ editor: active }) {
      onUpdateContent(active.getHTML(), active.getText());
      onStateTick?.();
    },
  });

  useEffect(() => {
    if (!editor) return;
    onEditorReady?.(editor);
    if (!seededRef.current && initialHtml) {
      seededRef.current = true;
      queueMicrotask(() => {
        if (
          !editor.isDestroyed &&
          editor.getText().trim().length === 0 &&
          !editor.getHTML().includes("<img")
        ) {
          editor.commands.setContent(initialHtml);
        }
      });
    }
  }, [editor, initialHtml, onEditorReady]);

  useEffect(() => {
    if (!editor || !previews?.length) return;
    const urls = new Map(previews.map((item) => [item.asset.cid, item.previewUrl]));
    queueMicrotask(() => {
      if (editor.isDestroyed) return;
      const update = editor.state.tr;
      editor.state.doc.descendants((node, position) => {
        if (node.type.name !== "image") return;
        const src = urls.get(node.attrs["data-cid"]);
        if (src && src !== node.attrs.src) update.setNodeMarkup(position, undefined, { ...node.attrs, src });
      });
      if (update.docChanged) editor.view.dispatch(update.setMeta("addToHistory", false));
    });
  }, [editor, previews]);

  useEffect(() => {
    if (!editor) return;
    const applyDecos = () => {
      if (editor.isDestroyed) return;
      const state = buildSuggestionDecorations(
        editor.state.doc,
        suggestions,
        (id, accept) => {
          const target = suggestions.find((s) => s.id === id);
          if (accept && target) {
            if (target.kind === "replace-text" && target.proposedText) {
              const span = target.targetText ? findTextSpanInDoc(editor.state.doc, target.targetText) : null;
              if (span && span.to > span.from) {
                editor.chain().focus().insertContentAt({ from: span.from, to: span.to }, target.proposedText).run();
              } else {
                editor
                  .chain()
                  .focus()
                  .insertContentAt(editor.state.doc.content.size, `<p>${escapeAttr(target.proposedText)}</p>`)
                  .run();
              }
            } else if (target.kind === "insert-figure" && target.figureCid) {
              const span = target.targetText ? findTextSpanInDoc(editor.state.doc, target.targetText) : null;
              let insertPos = editor.state.doc.content.size;
              if (span) {
                const resolved = editor.state.doc.resolve(span.to);
                insertPos = resolved.depth >= 1 ? resolved.after(1) : span.to;
              }
              const alt = escapeAttr(target.figureLabel ?? "");
              const cid = escapeAttr(target.figureCid);
              const previewUrl = previews?.find((p) => p.asset.cid === target.figureCid)?.previewUrl;
              const srcAttr = previewUrl ? ` src="${escapeAttr(previewUrl)}"` : "";
              editor
                .chain()
                .focus()
                .insertContentAt(insertPos, `<img data-cid="${cid}" alt="${alt}"${srcAttr} />`)
                .run();
            }
          }
          onResolveSuggestion(id, accept);
        },
        { accept: acceptLabel, dismiss: dismissLabel },
      );
      const tr = editor.state.tr.setMeta(suggestionsPluginKey, state);
      editor.view.dispatch(tr);
    };
    const timer = setTimeout(applyDecos, 40);
    return () => clearTimeout(timer);
  }, [acceptLabel, dismissLabel, editor, suggestions, onResolveSuggestion]);

  return (
    <div className="zp-tiptap-surface">
      <EditorContent editor={editor} />
    </div>
  );
}

import { Extension, mergeAttributes, Node } from "@tiptap/core";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { type LoroDocType, LoroSyncPlugin, LoroUndoPlugin } from "loro-prosemirror";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import type { StoredSuggestion } from "../core/manuscript-loro.ts";
import {
  buildSuggestionDecorations,
  createSuggestionsPlugin,
  suggestionsPluginKey,
} from "./suggestions-plugin.ts";

const ArticleImageNode = Node.create({
  name: "image",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: "" },
      title: { default: "" },
      "data-cid": { default: null },
      "data-slide": { default: null },
    };
  },
  parseHTML() {
    return [{ tag: "img[src]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["img", mergeAttributes({ class: "zp-inline-slide-img" }, HTMLAttributes)];
  },
});

export interface TiptapLoroEditorProps {
  readonly loroDoc: LoroDocType;
  readonly initialHtml: string;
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
      }),
      ArticleImageNode,
      Link.configure({
        openOnClick: false,
      }),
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
    if (!editor) return;
    const applyDecos = () => {
      if (editor.isDestroyed) return;
      const state = buildSuggestionDecorations(
        editor.state.doc,
        suggestions,
        (id, accept) => {
          const target = suggestions.find((s) => s.id === id);
          if (accept && target?.proposedText) {
            editor.chain().focus().insertContent(`<p>${target.proposedText}</p>`).run();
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

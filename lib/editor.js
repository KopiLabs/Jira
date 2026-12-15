"use client";
import { useState } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";

// [label, hint, is it on, what a click does]
const BUTTONS = [
  [<b key="b">B</b>, "Bold (Ctrl+B)", (e) => e.isActive("bold"), (c) => c.toggleBold()],
  [<i key="i">I</i>, "Italic (Ctrl+I)", (e) => e.isActive("italic"), (c) => c.toggleItalic()],
  [<u key="u">U</u>, "Underline (Ctrl+U)", (e) => e.isActive("underline"), (c) => c.toggleUnderline()],
  [<s key="s">S</s>, "Strikethrough", (e) => e.isActive("strike"), (c) => c.toggleStrike()],
  null,
  ["• List", "Bullet list", (e) => e.isActive("bulletList"), (c) => c.toggleBulletList()],
  ["1. List", "Numbered list", (e) => e.isActive("orderedList"), (c) => c.toggleOrderedList()],
  ["❝", "Quote", (e) => e.isActive("blockquote"), (c) => c.toggleBlockquote()],
  ["</>", "Code block", (e) => e.isActive("codeBlock"), (c) => c.toggleCodeBlock()],
  null,
  ["Left", "Align left", (e) => e.isActive({ textAlign: "left" }), (c) => c.setTextAlign("left")],
  ["Center", "Align center", (e) => e.isActive({ textAlign: "center" }), (c) => c.setTextAlign("center")],
  ["Right", "Align right", (e) => e.isActive({ textAlign: "right" }), (c) => c.setTextAlign("right")],
  null,
  ["↶", "Undo (Ctrl+Z)", () => false, (c) => c.undo()],
  ["↷", "Redo (Ctrl+Y)", () => false, (c) => c.redo()],
];

export default function Editor({ name, initial, required }) {
  const [html, setHtml] = useState(initial);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, defaultProtocol: "https" } }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
    ],
    content: initial,
    immediatelyRender: false, // the server cannot draw the editor
    editorProps: { attributes: { class: "rich", "aria-label": "Description", role: "textbox", "aria-multiline": "true" } },
    onUpdate: ({ editor }) => setHtml(editor.isEmpty ? "" : editor.getHTML()),
  });
  const state = useEditorState({
    editor,
    selector: ({ editor }) => editor && {
      on: BUTTONS.map((b) => b?.[2](editor)),
      level: [1, 2, 3].find((level) => editor.isActive("heading", { level })) ?? 0,
      link: editor.isActive("link"),
    },
  });
  const run = (command) => command(editor.chain().focus()).run();
  const keep = (e) => e.preventDefault(); // keep the text selected while clicking a button

  function toggleLink() {
    if (editor.isActive("link")) return run((c) => c.unsetLink());
    const url = window.prompt("Link address");
    if (url) run((c) => c.setLink({ href: /^(https?:|mailto:)/i.test(url) ? url : `https://${url}` }));
  }

  return (
    <div className="editor">
      {!required && <input type="hidden" name={name} value={html} />}
      {editor && (
        <div className="toolbar" role="toolbar" aria-label="Text formatting">
          <select aria-label="Text style" value={state?.level ?? 0}
            onChange={(e) => {
              const level = Number(e.target.value);
              run((c) => (level ? c.setHeading({ level }) : c.setParagraph()));
            }}>
            <option value="0">Normal text</option>
            <option value="1">Heading 1</option>
            <option value="2">Heading 2</option>
            <option value="3">Heading 3</option>
          </select>
          {BUTTONS.map((b, i) =>
            b ? (
              <button key={i} type="button" title={b[1]} aria-label={b[1]} aria-pressed={state?.on[i] ?? false}
                onMouseDown={keep} onClick={() => run(b[3])}>{b[0]}</button>
            ) : <span key={i} className="divider" />)}
          <button type="button" title="Link" aria-pressed={state?.link ?? false} onMouseDown={keep} onClick={toggleLink}>Link</button>
        </div>
      )}
      <EditorContent editor={editor} />
      {/* an invisible real input, so the browser itself blocks submit while the box is empty */}
      {required && (
        <input className="proxy" name={name} value={html} required tabIndex={-1} aria-hidden="true"
          onChange={() => {}} onFocus={() => editor?.commands.focus()} />
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { Extension } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { AlignCenter, AlignLeft, AlignRight, Bold, Heading1, Heading2, Heading3, ImagePlus, List, ListOrdered, Redo2, Trash2, Undo2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { joinAlignment, MAX_IMAGES_PER_SIDE, splitAlignment, strokesToPath, type Align, type CardImage, type CardSettings, type GrayRaster, type SidePreview } from "@/lib/cards";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { surfaceCss } from "@/lib/surface-css";
import { PictureLayer } from "@/components/cards/picture-layer";

// Same approach as the blog editor (StarterKit + @tiptap/markdown v3, content in and out as
// Markdown), cut down to what a pen can draw: three heading sizes, bold, bullet and numbered
// lists. Typing "# ", "## ", "- ", "1. " or **text** converts as you type; Cmd/Ctrl+B bolds.

/**
 * Per-block horizontal alignment as a node attribute on paragraphs and headings (the same shape as
 * TipTap's TextAlign extension, which is not a dependency here). It is stored in the markdown as a
 * trailing <!--align:center--> comment: lib/cards/markdown.ts splits it out on load and joins it back
 * on every change, so the markdown the app saves is the only source of truth.
 */
/**
 * The pen collapses repeated and leading spaces, so the editor never shows them: a typed or pasted space
 * is dropped when it would sit at the start of a line of text or next to another space.
 */
const PenSpaces = Extension.create({
  name: "penSpaces",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleTextInput(view, from, to, text) {
            if (text !== " ") return false;
            const $from = view.state.doc.resolve(from);
            const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
            const after = view.state.doc.resolve(to).parent.textBetween(view.state.doc.resolve(to).parentOffset, view.state.doc.resolve(to).parent.content.size, undefined, "\ufffc");
            return before.length === 0 || before.endsWith(" ") || after.startsWith(" ");
          },
          // The pen only breaks a line at a space. Browsers also break after a hyphen or slash or before a bracket, so
          // each punctuation mark is kept glued to its neighbours (see .cs-nb in screen-css.ts).
          decorations(state) {
            const decos: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (!node.isText || !node.text) return;
              const t = node.text;
              // Union of the "punctuation plus its neighbours" ranges, so one unbroken span covers a whole run.
              let start = -1;
              let end = -1;
              const flush = () => {
                if (start >= 0 && end - start > 1) decos.push(Decoration.inline(pos + start, pos + end, { class: "cs-nb" }));
              };
              for (let i = 0; i < t.length; i++) {
                if (/[A-Za-z0-9\s]/.test(t[i])) continue;
                const from = i > 0 && !/\s/.test(t[i - 1]) ? i - 1 : i;
                const to = i + 1 < t.length && !/\s/.test(t[i + 1]) ? i + 2 : i + 1;
                if (start >= 0 && from <= end) end = Math.max(end, to);
                else {
                  flush();
                  start = from;
                  end = to;
                }
              }
              flush();
            });
            return DecorationSet.create(state.doc, decos);
          },
          transformPastedText: (text) => text.replace(/[ \t\r\n\u00a0]+/g, " ").replace(/^ /, ""),
        },
      }),
    ];
  },
});

const ALIGN_TYPES = ["paragraph", "heading"];
const TextAlignment = Extension.create({
  name: "textAlignment",
  addGlobalAttributes() {
    return [
      {
        types: ALIGN_TYPES,
        attributes: {
          textAlign: {
            default: "left",
            parseHTML: (el: HTMLElement) => el.style.textAlign || "left",
            renderHTML: (attrs: Record<string, unknown>) => (attrs.textAlign && attrs.textAlign !== "left" ? { style: `text-align:${String(attrs.textAlign)}` } : {}),
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setTextAlignment:
        (align: Align) =>
        ({ commands }: { commands: { updateAttributes: (type: string, attrs: Record<string, unknown>) => boolean } }) =>
          ALIGN_TYPES.map((t) => commands.updateAttributes(t, { textAlign: align })).some(Boolean),
    } as never;
  },
});

/** Blocks the pen draws, in document order: the same blocks parseMarkdown yields (non-empty text blocks). */
function textBlocks(editor: Editor): { pos: number; align: Align }[] {
  const out: { pos: number; align: Align }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (ALIGN_TYPES.includes(node.type.name)) {
      if (node.textContent.trim()) out.push({ pos, align: (node.attrs.textAlign as Align) ?? "left" });
      return false;
    }
    return true;
  });
  return out;
}

function toMarkdown(editor: Editor): string {
  return joinAlignment(editor.getMarkdown(), textBlocks(editor).map((b) => b.align));
}

function applyAlignments(editor: Editor, aligns: Align[]) {
  const blocks = textBlocks(editor);
  if (blocks.length !== aligns.length || aligns.every((a) => a === "left")) return;
  const tr = editor.state.tr;
  blocks.forEach((b, i) => {
    if (aligns[i] === "left") return;
    tr.setNodeMarkup(b.pos, undefined, { ...editor.state.doc.nodeAt(b.pos)!.attrs, textAlign: aligns[i] });
  });
  tr.setMeta("addToHistory", false);
  editor.view.dispatch(tr);
}

function Tool({ on, onClick, label, children }: { on?: boolean; onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => {
        e.preventDefault(); // keep the selection in the editor
        onClick();
      }}
      title={label}
      aria-label={label}
      aria-pressed={on}
      className={cn("rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground", on && "bg-accent text-foreground")}
    >
      {children}
    </button>
  );
}

function align(editor: Editor, a: Align) {
  (editor.chain().focus() as unknown as { setTextAlignment: (a: Align) => { run: () => boolean } }).setTextAlignment(a).run();
}

export function CardEditor({
  value,
  onChange,
  label,
  settings,
  side,
  header,
  images,
  rasters,
  onImages,
  onAddFiles,
  uploading,
}: {
  value: string;
  onChange: (markdown: string) => void;
  label: string;
  settings: CardSettings;
  side: SidePreview;
  /** Controls shown above the card (Front/Back, orientation). */
  header?: React.ReactNode;
  /** Pictures on this side, their grayscale copies (by id), and how to change or add them. */
  images: CardImage[];
  rasters: Record<string, GrayRaster | undefined>;
  onImages: (update: (cur: CardImage[]) => CardImage[]) => void;
  /** `at` is where a file was dropped, in page millimetres. */
  onAddFiles: (files: File[], at?: { x: number; y: number }) => void;
  uploading: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const patch = (id: string, p: Partial<CardImage>) => onImages((cur) => cur.map((im) => (im.id === id ? { ...im, ...p } : im)));
  const selected = images.find((im) => im.id === selectedId) ?? null;
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const [initial] = useState(() => splitAlignment(value));
  const changeRef = useRef(onChange);
  useEffect(() => {
    changeRef.current = onChange;
  });

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        blockquote: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        italic: false,
        strike: false,
        underline: false,
        link: false,
        // The pen joins the lines of a paragraph with a space, so a hard break would show a line the pen does not draw.
        hardBreak: false,
      }),
      PenSpaces,
      Placeholder.configure({ placeholder: "Start writing. Type # for a heading, - for a bullet." }),
      TextAlignment,
      Markdown,
    ],
    content: initial.markdown,
    contentType: "markdown",
    editorProps: {
      attributes: {
        "aria-label": label,
        spellcheck: "true",
        class: "cs-prose",
      },
    },
    onCreate: ({ editor }) => applyAlignments(editor, initial.aligns),
    onUpdate: ({ editor }) => changeRef.current(toMarkdown(editor)),
  });

  const { w: pw, h: ph } = side.page;
  const m = settings.margin;
  const portrait = settings.orientation === "portrait";
  const pen = "#1d2433";
  return (
    <div className="space-y-2">
      {header}
      <div className="rounded-md border border-border focus-within:ring-1 focus-within:ring-ring">
        {editor && (
          <div className="flex flex-wrap items-center gap-0.5 border-b border-border px-1.5 py-1">
            <Tool label="Heading 1" on={editor.isActive("heading", { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}><Heading1 size={15} /></Tool>
            <Tool label="Heading 2" on={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}><Heading2 size={15} /></Tool>
            <Tool label="Heading 3" on={editor.isActive("heading", { level: 3 })} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}><Heading3 size={15} /></Tool>
            <span className="mx-1 h-4 w-px bg-border" />
            <Tool label="Bold" on={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={15} /></Tool>
            <Tool label="Bullet list" on={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={15} /></Tool>
            <Tool label="Numbered list" on={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={15} /></Tool>
            <span className="mx-1 h-4 w-px bg-border" />
            <Tool label="Align left" on={editor.isActive({ textAlign: "left" })} onClick={() => align(editor, "left")}><AlignLeft size={15} /></Tool>
            <Tool label="Align centre" on={editor.isActive({ textAlign: "center" })} onClick={() => align(editor, "center")}><AlignCenter size={15} /></Tool>
            <Tool label="Align right" on={editor.isActive({ textAlign: "right" })} onClick={() => align(editor, "right")}><AlignRight size={15} /></Tool>
            <span className="mx-1 h-4 w-px bg-border" />
            <Tool label="Undo" onClick={() => editor.chain().focus().undo().run()}><Undo2 size={15} /></Tool>
            <Tool label="Redo" onClick={() => editor.chain().focus().redo().run()}><Redo2 size={15} /></Tool>
            <span className="mx-1 h-4 w-px bg-border" />
            <Tool label={images.length >= MAX_IMAGES_PER_SIDE ? "Picture limit reached" : "Add a picture"} onClick={() => images.length < MAX_IMAGES_PER_SIDE && fileRef.current?.click()}>
              <ImagePlus size={15} />
            </Tool>
          </div>
        )}
        <div className="bg-muted/30 p-3">
          <style>{surfaceCss(settings, pw)}</style>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            className="hidden"
            aria-label="Choose a picture"
            onChange={(e) => {
              onAddFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <div
            ref={cardRef}
            onDragOverCapture={(e) => {
              // A dropped file would otherwise be handled by the text editor (or the browser, which opens it).
              if (!hasFiles(e)) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = "copy";
              setDropping(true);
            }}
            onDragLeave={() => setDropping(false)}
            onDropCapture={(e) => {
              if (!hasFiles(e)) return;
              e.preventDefault();
              e.stopPropagation();
              setDropping(false);
              const r = cardRef.current!.getBoundingClientRect();
              onAddFiles(Array.from(e.dataTransfer.files), { x: ((e.clientX - r.left) / r.width) * pw, y: ((e.clientY - r.top) / r.height) * ph });
            }}
            className={cn("cs-card relative mx-auto w-full overflow-hidden rounded-sm border border-border bg-[#faf7f0] text-[#1d2433] shadow-sm", portrait ? "max-w-[22rem]" : "max-w-[40rem]", dropping && "ring-2 ring-primary")}
            style={{ aspectRatio: `${pw} / ${ph}`, containerType: "inline-size" }}
          >
            <PictureLayer part="below" images={images} rasters={rasters} page={side.page} selectedId={selectedId} onSelect={setSelectedId} onChange={patch} />
            <svg viewBox={`0 0 ${pw} ${ph}`} className="pointer-events-none absolute inset-0 size-full" aria-hidden>
              {side.overflow && <rect x={0} y={side.contentBottom} width={pw} height={Math.max(0, ph - side.contentBottom)} fill="#f59e0b" fillOpacity={0.18} />}
              <rect x={m} y={m} width={pw - 2 * m} height={ph - 2 * m} fill="none" stroke="#b9b2a2" strokeWidth={0.2} strokeDasharray="1 1" />
              {/* Text is shown in the pen's own font; only pictures are drawn as pen lines. */}
              {side.pictureStrokes.length > 0 && (
                <path d={strokesToPath(side.pictureStrokes)} fill="none" stroke="#2563eb" strokeOpacity={0.55} strokeWidth={0.35} strokeLinecap="round" strokeLinejoin="round" />
              )}
            </svg>
            <div
              className="cs-text absolute inset-0 overflow-y-auto"
              style={{ color: pen }}
              onMouseDown={(e) => {
                // Blank card area (above or below the text) puts the cursor at the end.
                if (e.target === e.currentTarget && editor) {
                  e.preventDefault();
                  editor.commands.focus("end");
                }
              }}
            >
              <EditorContent editor={editor} />
            </div>
            <PictureLayer part="frame" images={images} rasters={rasters} page={side.page} selectedId={selectedId} onSelect={setSelectedId} onChange={patch} />
            {dropping && <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-primary/10 text-sm font-medium">Drop to add a picture</div>}
          </div>
        </div>
      </div>
      {(images.length > 0 || uploading) && (
        <div className="space-y-3 rounded-md border border-border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs uppercase tracking-wide text-muted-foreground">Pictures</span>
            {images.map((im, i) => (
              <Button key={im.id} type="button" size="sm" variant={im.id === selectedId ? "default" : "outline"} onClick={() => setSelectedId(im.id === selectedId ? null : im.id)}>
                Picture {i + 1}
              </Button>
            ))}
            {uploading && <span className="text-xs text-muted-foreground" role="status">Adding picture...</span>}
          </div>
          {selected ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <Tabs value={selected.style} onValueChange={(v) => patch(selected.id, { style: v as CardImage["style"] })}>
                  <TabsList aria-label="How the picture is drawn">
                    <TabsTrigger value="outline">Outline</TabsTrigger>
                    <TabsTrigger value="shaded">Shaded</TabsTrigger>
                  </TabsList>
                </Tabs>
                <div className="ml-auto flex gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setSelectedId(null)}><X />Done</Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onImages((cur) => cur.filter((im) => im.id !== selected.id));
                      setSelectedId(null);
                    }}
                  >
                    <Trash2 />Remove
                  </Button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {selected.style === "outline"
                  ? "Outline traces the edges. Best for logos, icons and line art."
                  : "Shaded hatches with more lines where the picture is darker. Best for photos, and slower to draw."}
              </p>
              <label className="block space-y-1.5">
                <span className="flex justify-between text-xs text-muted-foreground">
                  <span>{selected.style === "outline" ? "Fewer edges" : "Lighter shading"}</span>
                  <span>{selected.style === "outline" ? "More edges" : "Darker shading"}</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={selected.detail}
                  onChange={(e) => patch(selected.id, { detail: Number(e.target.value) })}
                  aria-label={selected.style === "outline" ? "How many edges to draw" : "How dense the shading is"}
                  className="h-6 w-full touch-none accent-primary"
                />
              </label>
              {(() => {
                const info = side.images.find((i) => i.id === selected.id);
                if (!info) return null;
                return (
                  <p className="text-xs text-muted-foreground" role="status">
                    {info.missing
                      ? "This picture is not available. Remove it and add it again."
                      : `${info.strokes} pen lines, about ${Math.max(1, Math.round(info.seconds / 60))} min to draw.${info.capped ? " Simplified so the card does not take too long." : ""}`}
                  </p>
                );
              })()}
              <p className="text-xs text-muted-foreground">Drag the picture to move it and the corner square to resize. The blue lines are what the pen will draw for the picture. Text and pictures may overlap.</p>
            </div>
          ) : (
            images.length > 0 && <p className="text-xs text-muted-foreground">Select a picture, here or with the move button on the card, to move it, resize it or change how it is drawn.</p>
          )}
        </div>
      )}
    </div>
  );
}

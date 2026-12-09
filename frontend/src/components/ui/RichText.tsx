import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Underline from '@tiptap/extension-underline'
import { Table } from '@tiptap/extension-table'
import TableRow from '@tiptap/extension-table-row'
import TableHeader from '@tiptap/extension-table-header'
import TableCell from '@tiptap/extension-table-cell'
import DOMPurify from 'dompurify'
import {
  Bold, Italic, Underline as UnderlineIcon, List, ListOrdered, Maximize2, Minimize2,
  Table2, Rows3, Columns3, Trash2, Save,
} from 'lucide-react'

// Shared rich-text editing + display pair, reused across modules (see also
// TopManPage's local variant, which additionally supports a table mode that
// isn't needed here). Content is stored as sanitized HTML; legacy plain-text
// values (not starting with '<') still render fine via the whitespace-pre-wrap
// fallback in RichDisplay.

export function RichTextEditor({
  content, onChange, placeholder, minHeight = 96, resizable = false, enableTable = false,
  onSave, saveDisabled = false,
}: {
  content: string
  onChange: (html: string) => void
  placeholder?: string
  minHeight?: number
  // When true, the editor's own box (toolbar + text area, not the surrounding
  // modal/card) gets a drag handle in its bottom-right corner so it can be
  // expanded or shrunk both horizontally and vertically, independently of the
  // modal, plus a maximize button that blows the box up to fill the whole
  // screen (restore with the same button or Esc) — see Top-Man "My Tasks"
  // Notes field. Drag is driven by Pointer Events (not CSS `resize`, which
  // most mobile browsers don't render a draggable handle for) so it works
  // with touch as well as mouse.
  resizable?: boolean
  // When true, adds an "insert table" toolbar button (plus add row/column and
  // delete-table controls while the cursor is inside one) — see Top-Man
  // "My Tasks" Notes field. Off by default so existing callers (Messenger,
  // Policies, ISO 9001) keep their current toolbar.
  enableTable?: boolean
  // When provided, adds a Save toolbar button and a Ctrl/Cmd+S shortcut
  // (scoped to while this editor has focus, via TipTap's own key handling)
  // — see Top-Man "My Tasks" Notes field, whose fullscreen mode covers the
  // rest of the task modal's own Save button.
  onSave?: () => void
  saveDisabled?: boolean
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  const [height, setHeight] = useState(minHeight)
  const [fullscreen, setFullscreen] = useState(false)
  const resizeState = useRef<{ startX: number; startY: number; startWidth: number; startHeight: number } | null>(null)

  const handleResizePointerDown = (e: React.PointerEvent) => {
    e.preventDefault()
    const startWidth = width ?? containerRef.current?.getBoundingClientRect().width ?? 320
    resizeState.current = { startX: e.clientX, startY: e.clientY, startWidth, startHeight: height }
    const onMove = (ev: PointerEvent) => {
      if (!resizeState.current) return
      setWidth(Math.max(240, resizeState.current.startWidth + (ev.clientX - resizeState.current.startX)))
      setHeight(Math.max(60, resizeState.current.startHeight + (ev.clientY - resizeState.current.startY)))
    }
    const onUp = () => {
      resizeState.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  // Escape restores from full-screen, mirroring the button.
  useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFullscreen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreen])

  // Ctrl/Cmd+S saves while this field is on screen — a window-level, capture
  // phase listener rather than TipTap's own editorProps.handleKeyDown, since
  // that only fires while the ProseMirror content itself has focus and would
  // miss the shortcut right after clicking a toolbar button (e.g. Expand),
  // leaving the browser's native Save-page dialog to fire instead.
  useEffect(() => {
    if (!onSave) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (!saveDisabled) onSave()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onSave, saveDisabled])

  const editor = useEditor({
    extensions: enableTable
      ? [StarterKit, Underline, Table.configure({ resizable: false }), TableRow, TableHeader, TableCell]
      : [StarterKit, Underline],
    content: content || '',
    editorProps: {
      attributes: { class: 'rich-content text-sm text-gray-800 px-3 py-2', style: `min-height:${minHeight}px` },
    },
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
  })

  useEffect(() => {
    if (editor && !editor.isDestroyed && content !== editor.getHTML()) {
      editor.commands.setContent(content || '')
    }
  }, [content, editor])

  if (!editor) return null

  const btn = (active: boolean, onClick: () => void, icon: React.ReactNode, title: string) => (
    <button type="button" title={title} onClick={onClick}
      className={`p-1 rounded transition-colors ${active ? 'bg-blue-100 text-blue-700' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700'}`}>
      {icon}
    </button>
  )

  const toolbar = (
    <div className="flex items-center gap-0.5 px-2 py-1 border-b bg-gray-50 flex-shrink-0">
      {btn(editor.isActive('bold'),        () => editor.chain().focus().toggleBold().run(),        <Bold size={13} />,         'Bold')}
      {btn(editor.isActive('italic'),      () => editor.chain().focus().toggleItalic().run(),      <Italic size={13} />,       'Italic')}
      {btn(editor.isActive('underline'),   () => editor.chain().focus().toggleUnderline().run(),   <UnderlineIcon size={13} />, 'Underline')}
      <div className="w-px h-4 bg-gray-300 mx-1" />
      {btn(editor.isActive('bulletList'),  () => editor.chain().focus().toggleBulletList().run(),  <List size={13} />,         'Bullet list')}
      {btn(editor.isActive('orderedList'), () => editor.chain().focus().toggleOrderedList().run(), <ListOrdered size={13} />,  'Numbered list')}
      {enableTable && (
        <>
          <div className="w-px h-4 bg-gray-300 mx-1" />
          {editor.isActive('table') ? (
            <>
              {btn(false, () => editor.chain().focus().addRowAfter().run(), <Rows3 size={13} />, 'Add row')}
              {btn(false, () => editor.chain().focus().addColumnAfter().run(), <Columns3 size={13} />, 'Add column')}
              {btn(false, () => editor.chain().focus().deleteTable().run(), <Trash2 size={13} />, 'Delete table')}
            </>
          ) : (
            btn(false, () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), <Table2 size={13} />, 'Insert table')
          )}
        </>
      )}
      {(resizable || onSave) && <div className="flex-1" />}
      {onSave && btn(false, () => { if (!saveDisabled) onSave() }, <Save size={13} />, saveDisabled ? 'Saving…' : 'Save (Ctrl+S)')}
      {resizable && btn(false, () => setFullscreen(f => !f), fullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />, fullscreen ? 'Restore' : 'Expand to full screen')}
    </div>
  )

  const editorArea = (
    <div className={fullscreen ? 'relative flex-1 min-h-0' : resizable ? 'relative' : undefined}>
      <EditorContent
        editor={editor}
        placeholder={placeholder}
        className={fullscreen ? 'h-full overflow-y-auto' : resizable ? 'overflow-y-auto' : undefined}
        style={fullscreen ? undefined : resizable ? { height } : undefined}
      />
      {resizable && !fullscreen && (
        <div
          onPointerDown={handleResizePointerDown}
          title="Drag to resize"
          style={{ touchAction: 'none' }}
          className="absolute bottom-0 right-0 w-6 h-6 cursor-nwse-resize flex items-end justify-end p-1 text-gray-300 hover:text-gray-500"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
            <path d="M9 1 1 9M9 5 5 9M9 9 9 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
        </div>
      )}
    </div>
  )

  if (fullscreen) {
    // Portalled to <body> — the field can sit inside an already-transformed
    // (drag-positioned) modal, and a `fixed` box inside a transformed
    // ancestor would only cover that ancestor's box, not the real viewport.
    return createPortal(
      <>
        <div className="fixed inset-0 z-[1000] bg-black/50" onClick={() => setFullscreen(false)} />
        <div className="fixed inset-4 sm:inset-10 z-[1001] bg-white rounded-xl shadow-2xl flex flex-col overflow-hidden focus-within:ring-2 focus-within:ring-blue-500">
          {toolbar}
          {editorArea}
        </div>
      </>,
      document.body
    )
  }

  return (
    <div
      ref={containerRef}
      className="border rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-blue-500"
      style={resizable && width != null ? { width } : undefined}
    >
      {toolbar}
      {editorArea}
    </div>
  )
}

export function RichDisplay({
  content, compact, className,
}: { content: string | null | undefined; compact?: boolean; className?: string }) {
  if (!content) return <span className="text-gray-300">—</span>
  if (content.trimStart().startsWith('<')) {
    const clean = DOMPurify.sanitize(content)
    return (
      <div
        className={`rich-content text-gray-700 text-sm ${compact ? 'line-clamp-3' : ''} ${className || ''}`}
        dangerouslySetInnerHTML={{ __html: clean }}
      />
    )
  }
  return (
    <span className={`whitespace-pre-wrap ${compact ? 'text-gray-500 line-clamp-2' : 'text-gray-500'} ${className || ''}`}>
      {content}
    </span>
  )
}

// Plain-text preview for single-line contexts (table cells, title attributes)
// where HTML markup can't be rendered.
export function stripHtmlPreview(content: string | null | undefined, maxLen?: number): string {
  if (!content) return ''
  let text = content
  if (content.trimStart().startsWith('<')) {
    const div = document.createElement('div')
    div.innerHTML = DOMPurify.sanitize(content)
    text = div.textContent || ''
  }
  text = text.replace(/\s+/g, ' ').trim()
  if (maxLen && text.length > maxLen) text = text.slice(0, maxLen) + '…'
  return text
}

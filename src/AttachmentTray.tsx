import { useEffect, useId, useRef, useState } from 'react'
import Paperclip from 'lucide-react/dist/esm/icons/paperclip.js'
import FileText from 'lucide-react/dist/esm/icons/file-text.js'
import X from 'lucide-react/dist/esm/icons/x.js'
import './attachments.css'

interface AttachmentTrayProps {
  files: File[]
  disabled: boolean
  onAdd: (files: File[]) => void
  onRemove: (index: number) => void
}

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function AttachmentPreview({ file }: { file: File }) {
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null)
  const image = /^image\/(png|jpeg|webp)$/i.test(file.type)
    || (!file.type && /\.(png|jpe?g|webp)$/i.test(file.name))

  useEffect(() => {
    if (!image) return
    const url = URL.createObjectURL(file)
    setPreview({ file, url })
    return () => URL.revokeObjectURL(url)
  }, [file, image])

  return (
    <span className="attachment-tray__preview" aria-hidden="true">
      {image ? (
        preview?.file === file && <img src={preview.url} alt="" />
      ) : (
        <><FileText size={22} /><span>PDF</span></>
      )}
    </span>
  )
}

export function AttachmentControl({
  disabled,
  onAdd,
}: Pick<AttachmentTrayProps, 'disabled' | 'onAdd'>) {
  const input = useRef<HTMLInputElement>(null)
  const hintId = useId()

  return (
    <div className="attachment-tray__toolbar">
      <button
        type="button"
        className="attachment-tray__attach"
        disabled={disabled}
        aria-describedby={hintId}
        onClick={() => input.current?.click()}
      >
        <Paperclip size={16} aria-hidden="true" />
        Attach files
      </button>
      <span className="attachment-tray__hint" id={hintId}>
        PNG, JPG, WebP, PDF · up to 3 files, 8 MB total
      </span>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept="image/png,image/jpeg,image/webp,application/pdf,.png,.jpg,.jpeg,.webp,.pdf"
        aria-label="Attach images or PDFs"
        aria-describedby={hintId}
        disabled={disabled}
        onChange={(event) => {
          const added = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          if (added.length) onAdd(added)
        }}
      />
    </div>
  )
}

export function AttachmentPreviews({
  files,
  disabled,
  onRemove,
}: Omit<AttachmentTrayProps, 'onAdd'>) {
  const keys = useRef(new WeakMap<File, string>())
  const nextId = useRef(0)

  if (!files.length) return null

  return (
    <ul className="attachment-tray__files" aria-label="Attached files">
      {files.map((file, index) => {
        let key = keys.current.get(file)
        if (!key) {
          key = 'file-' + nextId.current++
          keys.current.set(file, key)
        }
        return (
          <li className="attachment-tray__card" key={key}>
            <AttachmentPreview file={file} />
            <span className="attachment-tray__info">
              <span className="attachment-tray__name" title={file.name}>{file.name}</span>
              <span className="attachment-tray__size">{fileSize(file.size)}</span>
            </span>
            <button
              type="button"
              className="attachment-tray__remove"
              aria-label={'Remove ' + file.name}
              title={'Remove ' + file.name}
              disabled={disabled}
              onClick={() => onRemove(index)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export function AttachmentTray({ files, disabled, onAdd, onRemove }: AttachmentTrayProps) {
  return (
    <div className="attachment-tray">
      <AttachmentControl disabled={disabled} onAdd={onAdd} />
      <AttachmentPreviews files={files} disabled={disabled} onRemove={onRemove} />
    </div>
  )
}

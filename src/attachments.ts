import { SignInRequired } from './analysis.ts'

const MAX_FILES = 3
const MAX_TOTAL_BYTES = 8 * 1024 * 1024
const MAX_EXTRACTED_CHARS = 500000

const ALLOWED_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
])

const EXTENSION_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
}

function resolveMimeType(file: File): string {
  const declared = file.type.trim().toLowerCase()
  if (declared) return ALLOWED_TYPES.has(declared) ? declared : ''
  const dot = file.name.lastIndexOf('.')
  if (dot < 0) return ''
  const ext = file.name.slice(dot).toLowerCase()
  return EXTENSION_TYPES[ext] ?? ''
}

function isStrictTextPayload(value: unknown): value is { text: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const keys = Object.keys(value)
  if (keys.length !== 1 || keys[0] !== 'text') return false
  const text = (value as Record<string, unknown>).text
  return typeof text === 'string' && text.trim().length > 0 && text.length <= MAX_EXTRACTED_CHARS
}

function statusError(status: number): Error {
  if (status === 401) {
    return new SignInRequired('Sign in to extract text from attachments.')
  }
  if (status === 413) {
    return new Error('Attachment is too large to extract. Use files up to 8 MB total.')
  }
  if (status === 415) {
    return new Error('Unsupported attachment type. Use PNG, JPEG, WebP, or PDF files.')
  }
  if (status === 422) {
    return new Error('Could not extract readable text. Try a clearer image or a shorter PDF (up to 500,000 characters).')
  }
  if (status === 502 || status === 503 || status === 504) {
    return new Error('Attachment extraction is temporarily unavailable. Please try again.')
  }
  return new Error('Could not extract text from this attachment. Please try again.')
}

export function validateAttachments(files: File[]): string {
  if (files.length > MAX_FILES) {
    return `You can attach up to ${MAX_FILES} files.`
  }

  let totalBytes = 0
  for (const file of files) {
    if (file.size <= 0) {
      return 'Attachments cannot be empty.'
    }
    if (!resolveMimeType(file)) {
      return 'Only PNG, JPEG, WebP, and PDF files are supported.'
    }
    totalBytes += file.size
    if (totalBytes > MAX_TOTAL_BYTES) {
      return 'Attachments must be 8 MB or smaller in total.'
    }
  }

  return ''
}

export async function extractAttachment(
  file: File,
  signal: AbortSignal,
  token?: string,
): Promise<string> {
  const validationError = validateAttachments([file])
  if (validationError) throw new Error(validationError)

  const contentType = resolveMimeType(file)
  let response: Response
  try {
    response = await fetch('/api/v1/analysis/extract', {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: file,
      signal,
      redirect: 'error',
      cache: 'no-store',
    })
  } catch {
    throw new Error('Could not reach the attachment extraction service. Please try again.')
  }

  if (response.status !== 200) {
    throw statusError(response.status)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new Error('Could not read the extracted attachment text. Please try again.')
  }

  if (!isStrictTextPayload(payload)) {
    throw new Error('Attachment extraction returned an invalid response. Please try again.')
  }

  return payload.text.trim()
}

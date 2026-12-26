/** Shown instead of a KYC / student-ID document whose link is not HTTPS. */
export const INSECURE_DOC_LABEL = 'Blocked: insecure (non-HTTPS) link';

/**
 * KYC / student-ID documents are short-lived presigned links. Only `https:` URLs may be rendered or opened:
 * `http:`, `javascript:`, `data:`, relative or malformed values return null (callers show INSECURE_DOC_LABEL).
 */
export function safeDocUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

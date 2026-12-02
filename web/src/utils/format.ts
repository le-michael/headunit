import { SubsonicApiError } from '../api/types';

/**
 * Formats a duration in seconds as `M:SS` (under 1 hour) or `H:MM:SS`.
 * Non-finite or non-positive values format as `0:00`.
 */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '0:00';
  }

  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

/**
 * Formats a byte count using 1024-based units (`B`, `KB`, `MB`, `GB`).
 * Non-finite or non-positive values format as `0 B`.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }

  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;

  if (bytes < kb) {
    return `${Math.floor(bytes)} B`;
  }
  if (bytes < mb) {
    return `${(bytes / kb).toFixed(1)} KB`;
  }
  if (bytes < gb) {
    return `${(bytes / mb).toFixed(2)} MB`;
  }
  return `${(bytes / gb).toFixed(2)} GB`;
}

/**
 * Returns true when the given signal was aborted or the error represents an AbortError.
 */
export function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  if (err instanceof Error || (typeof DOMException !== 'undefined' && err instanceof DOMException)) {
    return err.name === 'AbortError';
  }
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * Formats a Subsonic API or transport error into a human-readable message.
 */
export function formatApiError(err: unknown): string {
  if (err instanceof SubsonicApiError) {
    return err.subsonicMessage.trim() !== ''
      ? `Subsonic error ${err.code}: ${err.subsonicMessage}`
      : `Subsonic error ${err.code}`;
  }
  if (err instanceof Error && err.message.trim() !== '') {
    return err.message;
  }
  return 'Request failed — unable to reach server.';
}

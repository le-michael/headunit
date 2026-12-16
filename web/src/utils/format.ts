import { SUBSONIC_ERROR_CODES, SubsonicApiError } from '../api/types';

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
 * Returns true when the given signal was aborted or the error represents an AbortError.
 */
export function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  if (
    err instanceof Error ||
    (typeof DOMException !== 'undefined' && err instanceof DOMException)
  ) {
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
 * Formats an API or network error into a user-friendly message without
 * exposing raw protocol jargon.
 */
export function formatApiError(
  err: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  if (err instanceof SubsonicApiError) {
    if (err.code === SUBSONIC_ERROR_CODES.WRONG_CREDENTIALS) {
      return 'Incorrect username or password.';
    }
    if (err.code === SUBSONIC_ERROR_CODES.NOT_AUTHORIZED) {
      return 'You are not authorized to perform this action.';
    }
    if (err.code === SUBSONIC_ERROR_CODES.NOT_FOUND) {
      return 'The requested item could not be found.';
    }
    const detail = err.subsonicMessage.trim();
    return detail !== '' ? detail : fallback;
  }
  return fallback;
}

import { GatewayError } from '../engine';

interface ErrorBody {
  status?: number;
  code?: string;
  message?: string;
  details?: unknown;
}

/**
 * Errors reach an app in several shapes, because they cross from Contentful's
 * web app into ours as plain messages. This collects what each shape offers.
 */
function read(error: unknown): ErrorBody {
  const e = (error ?? {}) as Record<string, unknown>;
  let body: ErrorBody = {
    status: Number(e.status ?? e.statusCode) || undefined,
    code: String(e.code ?? e.name ?? ''),
    message: typeof e.message === 'string' ? e.message : String(error),
    details: e.details,
  };
  try {
    const parsed = JSON.parse(body.message ?? '') as Record<string, unknown>;
    body = {
      status: Number(parsed.status) || body.status,
      code: ((parsed.sys as { id?: string })?.id ?? String(parsed.name ?? parsed.code ?? body.code)) || body.code,
      message: typeof parsed.message === 'string' ? parsed.message : body.message,
      details: parsed.details ?? body.details,
    };
  } catch {
    // The message was ordinary text.
  }
  return body;
}

export function isRateLimit(error: unknown): boolean {
  const { status, code } = read(error);
  return status === 429 || /RateLimit|TooManyRequests/i.test(code ?? '');
}

export function isServerTrouble(error: unknown): boolean {
  const { status, code } = read(error);
  return (status ?? 0) >= 500 || /ServerError|BadGateway|ServiceUnavailable|GatewayTimeout/i.test(code ?? '');
}

export function toGatewayError(error: unknown): GatewayError {
  if (error instanceof GatewayError) return error;
  const { status, code = '', message = '', details } = read(error);
  if (status === 409 || /VersionMismatch|Conflict/i.test(code)) return new GatewayError('conflict', 'This entry was just changed by someone else.');
  if (status === 403 || /AccessDenied|Forbidden/i.test(code)) return new GatewayError('forbidden', 'Your role doesn’t allow this change.');
  if (status === 404 || /NotFound/i.test(code)) return new GatewayError('missing', 'This no longer exists.');
  if (status === 422 || /ValidationFailed|InvalidEntry|UnresolvedLinks/i.test(code)) {
    return new GatewayError('invalid', `Contentful didn’t accept the entry. ${firstDetail(details) ?? message}`.trim());
  }
  if (isRateLimit(error)) return new GatewayError('other', 'Contentful is busy with other requests. Try again in a minute.');
  return new GatewayError('other', message || 'Contentful didn’t answer.');
}

function firstDetail(details: unknown): string | null {
  const errors = (details as { errors?: { details?: string; name?: string; path?: unknown[] }[] })?.errors;
  const first = Array.isArray(errors) ? errors[0] : undefined;
  if (!first) return null;
  const where = Array.isArray(first.path) ? String(first.path[1] ?? first.path[0] ?? '') : '';
  return `${first.details ?? first.name ?? 'A field rule was broken.'}${where ? ` (field: ${where})` : ''}`;
}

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
  if (status === 422 || /ValidationFailed|InvalidEntry|UnresolvedLinks|UnknownField/i.test(code)) {
    return new GatewayError('invalid', `Contentful didn’t accept the entry. ${firstDetail(details) ?? message}`.trim());
  }
  if (isRateLimit(error)) return new GatewayError('other', 'Contentful is busy with other requests. Try again in a minute.');
  return new GatewayError('other', message || 'Contentful didn’t answer.');
}

/** Contentful names the rule that was broken but often doesn't explain it. */
const BROKEN: Record<string, string> = {
  type: 'The value is too long or of the wrong kind for the field.',
  size: 'The text is too long or too short for the field.',
  regexp: 'The text doesn’t fit the pattern the field requires.',
  prohibitRegexp: 'The text contains something the field doesn’t allow.',
  in: 'The value isn’t in the field’s list of allowed values.',
  required: 'A required field is empty.',
  unique: 'Another entry already uses this value, and it has to be unique.',
  notResolvable: 'It links to something that no longer exists.',
  linkContentType: 'It links to a content type the field doesn’t allow.',
  unknown: 'The field no longer exists.',
};

function firstDetail(details: unknown): string | null {
  const errors = (details as { errors?: { details?: string; name?: string; path?: unknown[] }[] })?.errors;
  const first = Array.isArray(errors) ? errors[0] : undefined;
  if (!first) return null;
  const where = Array.isArray(first.path) ? String(first.path[1] ?? first.path[0] ?? '') : '';
  const why = BROKEN[first.name ?? ''] ?? first.details ?? 'A field rule was broken.';
  return where ? `In the field “${where}”: ${why}` : why;
}

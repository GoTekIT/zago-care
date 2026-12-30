/** Lightweight helpers shared by FanpageAutoCommentService. */
import { buildHeaders } from './FacebookUtils';

export function fbHeadersFromCookie(cookie: string): Record<string, string> {
  return {
    ...buildHeaders(cookie, undefined, 'www.facebook.com'),
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  };
}

export function buildPostConfig(url: string, formData: Record<string, string>, cookie: string) {
  const body = new URLSearchParams(formData).toString();
  return {
    url,
    method: 'POST' as const,
    data: body,
    headers: {
      ...buildHeaders(cookie, body.length, 'www.facebook.com'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    timeout: 25_000,
  };
}

export function parseFBResponse(text: string): any {
  try {
    return JSON.parse(String(text || '{}').replace(/^for\s*\(;;\);/, '').trim());
  } catch {
    return {};
  }
}

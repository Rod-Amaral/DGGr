/** Bound a draft handed to the operating system. Reports are never submitted by DGGr. */
export const MAX_REPORT_BODY = 12000;
export const REPORT_EMAIL = 'contact@destiny.gg';
export const REPORT_SUBJECT = 'Public destiny.gg chat message report';

export function hasReportTime(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && Number.isFinite(new Date(value).valueOf());
}

export function reportBody(sender: string, time: string, message: string, reason: string): string {
  const details = ['Sender: ' + sender, 'Time (UTC): ' + time, '', 'Message:', message];
  if (reason.trim()) details.push('', 'Reason:', reason.trim());
  return details.join('\n');
}

export function reportMailto(body: unknown): string | null {
  if (typeof body !== 'string' || !body.trim() || body.length > MAX_REPORT_BODY || body.includes('\0')) return null;
  const fields = new URLSearchParams({ subject: REPORT_SUBJECT, body: body.replace(/\r\n?|\n/g, '\r\n') });
  return 'mailto:' + REPORT_EMAIL + '?' + fields.toString().replace(/\+/g, '%20');
}

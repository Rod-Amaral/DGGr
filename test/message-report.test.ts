import { describe, expect, it } from 'vitest';
import { hasReportTime, MAX_REPORT_BODY, reportBody, reportMailto } from '../src/shared/message-report';

describe('public message report draft', () => {
  it('requires a valid protocol timestamp for the report', () => {
    expect(hasReportTime(1796605200000)).toBe(true);
    for (const value of [undefined, null, '', 'not a time', 0, NaN, -1, 1e17]) expect(hasReportTime(value)).toBe(false);
  });

  it('preserves the quoted text and optional reason', () => {
    const draft = reportBody('Alice', '2026-12-07T01:00:00.000Z', 'a+&\n文字', '  a reason  ');
    expect(draft).toBe(
      'Sender: Alice\nTime (UTC): 2026-12-07T01:00:00.000Z\n\nMessage:\na+&\n文字\n\nReason:\na reason',
    );
    expect(reportBody('Alice', 'now', 'selected', ' ')).not.toContain('Reason:');
  });

  it('keeps recipient and headers fixed when the selected text contains email or URI delimiters', () => {
    const body = 'a&bcc=bad@example.com\rBcc: other@example.com\n+%23#? 文字';
    const url = new URL(reportMailto(body)!);
    expect(url.protocol).toBe('mailto:');
    expect(url.pathname).toBe('contact@destiny.gg');
    expect([...url.searchParams.keys()]).toEqual(['subject', 'body']);
    expect(url.searchParams.get('body')).toBe(body.replace(/\r|\n/g, '\r\n'));
    expect(url.hash).toBe('');
  });

  it('rejects invalid IPC values and oversized drafts', () => {
    for (const body of [null, 3, '', '  ', 'a\0b', 'x'.repeat(MAX_REPORT_BODY + 1)]) {
      expect(reportMailto(body)).toBeNull();
    }
    expect(reportMailto('x'.repeat(MAX_REPORT_BODY))).toBeTruthy();
  });
});

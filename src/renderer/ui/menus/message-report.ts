import type { Chat } from '../../chat';
import { REPORT_EMAIL, reportBody } from '../../../shared/message-report';
import type { UserMessage } from '../messages';
import { h } from '../dom';
import { Menu } from './base';

export class MessageReportMenu extends Menu {
  private returnFocus: HTMLElement | null = null;
  constructor(chat: Chat) {
    super(chat, 'message-report', 'Report to destiny.gg', { className: 'message-report' });
  }

  openFor(message: UserMessage): void {
    if (
      !message.isPublicUserLine ||
      !message.publicChatLine ||
      !message.user ||
      !message.timestamp.isValid() ||
      !this.chat.mainWindow.visible ||
      !this.chat.mainWindow.messages.includes(message) ||
      !message.el.isConnected
    )
      return;
    this.returnFocus = message.el;
    const sender = message.user.displayName;
    const time = message.timestamp.toISOString();
    const text = message.message;
    const reason = h('textarea', { rows: 2, maxlength: 1000 });
    const preview = h('pre', { class: 'report-preview', tabindex: 0 }, reportBody(sender, time, text, ''));
    const status = h('div', { role: 'status' });
    const email = h('button', { type: 'button' }, 'Open email draft');
    const copy = h('button', { type: 'button' }, 'Copy report');
    const cancel = h('button', { type: 'button' }, 'Cancel');
    const body = () => reportBody(sender, time, text, reason.value);
    reason.addEventListener('input', () => {
      preview.textContent = body();
      status.textContent = '';
    });
    email.addEventListener('click', async () => {
      email.disabled = true;
      const opened = await this.chat.bridge.composeDestinyReport(body()).catch(() => false);
      email.disabled = false;
      status.textContent = opened
        ? 'Review and send the draft in your email app.'
        : 'Couldn’t open an email app. Copy the report to send it yourself.';
    });
    copy.addEventListener('click', async () => {
      try {
        if (this.chat.bridge.copyText) {
          if (!(await this.chat.bridge.copyText(body()))) throw new Error('Clipboard unavailable');
        } else {
          await navigator.clipboard.writeText(body());
        }
        status.textContent = 'Report copied.';
      } catch {
        status.textContent = 'Select and copy the report text above.';
      }
    });
    cancel.addEventListener('click', () => this.hide());
    this.body.replaceChildren(
      h('p', null, 'Your email app will open a draft to ' + REPORT_EMAIL + '. You choose whether to send it.'),
      preview,
      h('label', null, 'Reason (optional)', reason),
      h('div', { class: 'report-buttons' }, email, copy, cancel),
      status,
    );
    this.show();
    cancel.focus();
  }

  protected override onHide(): void {
    this.body.replaceChildren();
    if (this.returnFocus?.isConnected && this.chat.mainWindow.visible) this.returnFocus.focus({ preventScroll: true });
    this.returnFocus = null;
  }
}

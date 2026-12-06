// Drag and drop for "Upload pasted and dropped images and videos" (desktop):
// files dropped anywhere on the chat window, the message box included, go to the
// upload site like a paste (Chat.uploadFiles). While files are dragged over the
// window, a highlight says where they'll go. Text and links dragged around the
// page aren't touched.

import { IMGUR_MANUAL_UPLOAD, type UploadHost } from '../../shared/uploads';
import { h } from './dom';

export interface DropTarget {
  /** Whether dropped images and videos are uploaded (the app pref). */
  dropUploadOn(): boolean;
  /** The upload site selected in Settings. */
  uploadSite(): UploadHost;
  /** Upload the dropped files (images and videos are picked out there). */
  uploadDropped(files: File[]): void;
}

/** Only drags that carry files (from Explorer, a browser's image, …). */
function hasFiles(e: DragEvent): boolean {
  return !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
}

export function setupDropUpload(root: HTMLElement, target: DropTarget): void {
  const label = h('span', { class: 'drop-upload-label' });
  const overlay = h('div', { class: 'drop-upload-overlay', hidden: true, 'aria-hidden': 'true' }, label);
  root.append(overlay);
  // dragenter/dragleave fire for every child element: count them to know when the drag leaves the window.
  let depth = 0;
  const hide = () => {
    depth = 0;
    overlay.hidden = true;
  };

  const unavailableHint = () => {
    if (target.uploadSite().id === 'imgur') return IMGUR_MANUAL_UPLOAD;
    if (!target.dropUploadOn())
      return 'Turn on “Upload pasted and dropped images and videos” in Settings to upload files by dropping them';
    return null;
  };

  document.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    depth += 1;
    const hint = unavailableHint();
    label.textContent = hint ?? `Drop to upload to ${target.uploadSite().label}`;
    overlay.classList.toggle('off', hint !== null);
    overlay.hidden = false;
  });
  document.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    depth -= 1;
    if (depth <= 0) hide();
  });
  document.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    // Without this the drop would open the file (Chromium's default).
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = unavailableHint() ? 'none' : 'copy';
  });
  document.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    hide();
    if (!target.dropUploadOn()) return;
    target.uploadDropped([...(e.dataTransfer?.files ?? [])]);
  });
  // A drag cancelled with Esc, or dropped outside the window.
  window.addEventListener('blur', hide);
  document.addEventListener('dragend', hide);
}

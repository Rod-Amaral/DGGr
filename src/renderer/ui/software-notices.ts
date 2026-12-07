import { h } from './dom';

type Notice = [string, string];

function loadNotices(file: 'software-notices.js' | 'android-notices.js'): Promise<Notice[]> {
  return new Promise((resolve, reject) => {
    const script = h('script', { src: file });
    script.addEventListener('notices', (event) => resolve((event as CustomEvent<Notice[]>).detail), { once: true });
    script.onload = () => script.remove();
    script.onerror = () => {
      script.remove();
      reject(new Error('Missing local notices'));
    };
    document.head.append(script);
  });
}

export function softwareNotices(android: boolean): HTMLElement {
  const content = h('div');
  const section = h(
    'details',
    { class: 'settings-section software-notices' },
    h('summary', null, 'Software licenses and notices'),
    content,
  );
  let loading = false;
  section.addEventListener('toggle', async () => {
    if (!section.open || loading) return;
    loading = true;
    try {
      const entries = await loadNotices('software-notices.js');
      if (android) entries.push(...(await loadNotices('android-notices.js')));
      const select = h(
        'select',
        { class: 'form-control', 'aria-label': 'Software component' },
        entries.map(([name], index) => h('option', { value: String(index) }, name)),
      );
      const license = h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' } });
      const display = () => {
        license.textContent = entries[select.selectedIndex]?.[1] ?? '';
      };
      select.addEventListener('change', display);
      display();
      content.replaceChildren(select, license);
    } catch {
      content.textContent = 'Could not open the bundled notices. Close and reopen this section to try again.';
      loading = false;
    }
  });
  return section;
}

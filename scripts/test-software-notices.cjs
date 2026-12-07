// Exercise the offline notices through the same Settings controls on desktop and Android.
module.exports = async function checkSoftwareNotices(R, waitFor, componentPrefix) {
  const section = "document.querySelector('[data-menu=settings] .software-notices')";
  await R(`${section}.querySelector('summary').click();`);
  try {
    if (!(await waitFor(() => R(`return !!${section}.querySelector('select');`), 10000))) return false;
    return await R(`
      const section = ${section};
      const license = section.querySelector('pre');
      const select = section.querySelector('select');
      const hasAttribution = license.textContent.includes('Creative Commons Attribution-ShareAlike') &&
        license.textContent.includes('destinygg/chat-gui');
      const option = [...select.options].find((o) => o.textContent.startsWith(${JSON.stringify(componentPrefix)}));
      if (!hasAttribution || !option) return false;
      const previous = license.textContent;
      select.value = option.value;
      select.dispatchEvent(new Event('change'));
      return license.textContent !== previous && license.textContent.trim().length > 100;
    `);
  } finally {
    await R(`${section}.open = false;`);
  }
};

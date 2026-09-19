const info = window.electronAPI.about.info;

const set = (id: string, value: string) => {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
};

document.title = `About ${info.name}`;
set('product-name', info.name);
set('description', info.description);
set('version', info.version);
set('electron', info.electron);
set('chrome', info.chrome);
set('node', info.node);
set('platform', `${info.platform} (${info.architecture})`);
set('copyright', `Copyright © ${info.copyrightYear} Execute Software. All rights reserved.`);

const close = () => void window.electronAPI.about.close();
document.getElementById('close')?.addEventListener('click', close);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') close();
});

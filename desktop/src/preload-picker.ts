import { ipcRenderer } from 'electron';

/** What the shell tells the picker: its words and the sources to show. */
interface Data {
  words: { title: string; screens: string; windows: string; cancel: string };
  sources: { id: string; name: string; kind: 'screen' | 'window'; thumbnail: string }[];
}

// The picker has no script of its own: this preload builds the list from what the shell sends, with text set as text, never as markup.
window.addEventListener('DOMContentLoaded', () => {
  void (async () => {
    const data = await ipcRenderer.invoke('picker:data') as Data | null;
    const root = document.querySelector('main');
    if (data === null || root === null) return;
    const choose = (id: string | null): void => ipcRenderer.send('picker:pick', id);
    document.title = data.words.title;
    const heading = document.createElement('h1');
    heading.textContent = data.words.title;
    root.append(heading);
    for (const [kind, label] of [['screen', data.words.screens], ['window', data.words.windows]] as const) {
      const sources = data.sources.filter((s) => s.kind === kind);
      if (sources.length === 0) continue;
      const title = document.createElement('h2');
      title.textContent = label;
      const grid = document.createElement('div');
      grid.className = 'grid';
      for (const source of sources) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset['source'] = source.id;
        if (source.thumbnail !== '') {
          const picture = document.createElement('img');
          picture.src = source.thumbnail;
          picture.alt = '';
          button.append(picture);
        }
        const name = document.createElement('span');
        name.textContent = source.name;
        button.append(name);
        button.addEventListener('click', () => choose(source.id));
        grid.append(button);
      }
      root.append(title, grid);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.dataset['cancel'] = '';
    cancel.className = 'cancel';
    cancel.textContent = data.words.cancel;
    cancel.addEventListener('click', () => choose(null));
    root.append(cancel);
    window.addEventListener('keydown', (event) => { if (event.key === 'Escape') choose(null); });
  })();
});

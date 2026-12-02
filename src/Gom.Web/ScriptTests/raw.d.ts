/** A file's text, as Vite reads it for a `?raw` import (the service worker is tested from its own source). */
declare module '*?raw' {
  const text: string;
  export default text;
}

/** Every file a pattern matches, each as its text, keyed by its path (Vite's `import.meta.glob`, eager and raw). */
interface ImportMeta {
  glob(pattern: string, options: { query: '?raw'; import: 'default'; eager: true }): Record<string, string>;
}

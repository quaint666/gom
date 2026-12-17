import { useRef } from 'preact/hooks';
import { useOnce } from '../view/hooks.js';

/** A page that mounts itself into an element (the owner's, storage, My stickers), mounted once into its place when this is drawn. */
export function Embed({ mount }: { mount: (el: HTMLElement) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useOnce(() => { if (box.current) mount(box.current); });
  return <div class="embed" ref={box} />;
}

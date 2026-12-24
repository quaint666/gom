/** A QR code's squares as a picture: black on white in every theme, as cameras read it best. `code` is on it for tests. */
export function QrCode({ cells, label, code }: { cells: boolean[][]; label: string; code: string }) {
  const size = cells.length;
  const squares = cells.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return (
    <svg class="qrcode" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shape-rendering="crispEdges" data-code={code}>
      <rect width={size} height={size} fill="#fff" />
      <path d={squares} fill="#000" />
    </svg>
  );
}

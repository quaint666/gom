/**
 * What the address names: an invite or reset link's secret comes after "#", which a browser keeps to itself (INV-14); a link
 * made before has it as the second part of the path, where /add/<gomId> has its Gom ID.
 */
export function fromAddress(at: { pathname: string; hash: string }): string {
  const part = at.pathname.split('/')[2] ?? '';
  if (part === '') return at.hash.slice(1);
  try { return decodeURIComponent(part); } catch { return ''; }
}

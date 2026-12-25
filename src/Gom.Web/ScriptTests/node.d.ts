/** The little of Node that a test uses; the pages' code has no Node types. */
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
}

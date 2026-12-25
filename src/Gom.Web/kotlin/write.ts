// How the generated Kotlin is written: one place for the header, the package and the quoting.

/** The package of the Android module the files go to (android/shared). */
export const PACKAGE = 'io.github.quaint666.gom.shared';

/** A Kotlin string literal. `$` would start a template. */
export const quoted = (text: string): string =>
  `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}"`;

/** A whole generated file. */
export const file = (from: string, body: string): string => `// Written by the build from ${from} (src/Gom.Web/kotlin). Do not edit: change the source.\npackage ${PACKAGE}\n\n${body}`;

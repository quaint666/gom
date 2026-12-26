/** The package ships no types for its one-file build. */
declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  const libheif: () => import('./decode.js').Libheif;
  export default libheif;
}

/**
 * The words only the Android app shows, so that no browser downloads them (build.mjs, the main script's limit). They are written into
 * the app's Kotlin beside vi.ts and en.ts (kotlin/words.ts): a section of a name those have takes these lines too.
 */
export const vi = {
  settings: {
    /** Under an owner's row of the Android app's Settings whose part is the web's. */
    opensInBrowser: 'Mở trong trình duyệt',
  },
};

export const en: typeof vi = {
  settings: {
    /** Under an owner's row of the Android app's Settings whose part is the web's. */
    opensInBrowser: 'Opens in the browser',
  },
};

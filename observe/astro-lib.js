// Loads the vendored Astronomy Engine (MIT; vendor/astronomy-engine/). In the browser, observe.html loads the
// UMD bundle as a classic script, which defines globalThis.Astronomy. Under Node (the tests), the same file is
// require()d, so the tests exercise exactly the code the page ships.
let lib = globalThis.Astronomy;
if (!lib && typeof process !== 'undefined' && process.versions && process.versions.node) {
  const { createRequire } = await import('node:module');
  lib = createRequire(import.meta.url)('./vendor/astronomy-engine/astronomy.browser.min.js');
}
if (!lib) throw new Error('Astronomy Engine is not loaded (vendor/astronomy-engine/astronomy.browser.min.js)');
export default lib;

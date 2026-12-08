/**
 * Icon-generation preset, consumed by:
 *
 *   npx -y @vite-pwa/assets-generator@1.0.4 --config pwa-assets.config.ts
 *
 * (wired up as `npm run pwa:icons`). Deliberately *not* a devDependency: the
 * generator pulls `sharp` plus ~29 platform binaries, and it only runs when the
 * icon art changes — once every few months. The output PNGs are committed, so a
 * normal `npm ci` never needs image tooling. The version is pinned in the script
 * so the generated set stays reproducible.
 *
 * `defineConfig` is not imported for the same reason: importing it would make
 * this file require the absent package at typecheck time.
 */
export default {
  headLinkOptions: { preset: '2023' },
  preset: {
    transparent: { sizes: [64, 192, 512], favicons: [[48, 'favicon.ico']] },
    // Maskable icons are cropped to a circle: pad the art into the 80% safe zone
    // and fill the padding with the app background so no transparent fringe
    // shows through on Android launchers.
    maskable: { sizes: [512], padding: 0.3, resizeOptions: { background: '#15171a' } },
    apple: { sizes: [180], padding: 0.12, resizeOptions: { background: '#15171a' } },
  },
  images: ['public/favicon.svg'],
}

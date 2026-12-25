Trystero 0.27.0 (Dan Motzenbecker, MIT, LICENSE), https://github.com/dmotz/trystero, npm "trystero" ->
@trystero-p2p/nostr 0.27.0 -> @trystero-p2p/core 0.27.0, plus @noble/secp256k1 3.3.0 (Paul Miller, MIT,
LICENSE.noble-secp256k1). Checked before use: npm names and repository (github.com/dmotz/trystero,
github.com/paulmillr/noble-secp256k1), no install hooks (no preinstall/install/postinstall scripts).
Bundled by esbuild 0.24 from entry: export { joinRoom, defaultRelayUrls } from 'trystero';
  esbuild entry.js --bundle --format=esm --minify --target=es2020 --legal-comments=eof --outfile=trystero.js
Loaded by src/net/trystero.js with a dynamic import, only when a player joins a room.

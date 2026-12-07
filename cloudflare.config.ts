import {
  bindings,
  defineConfig,
  defineWorker,
  exports as cfExports,
} from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "passket",
    entrypoint: "./cloudflare-entry.ts",
    compatibilityDate: "2026-12-07",
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    exports: {
      VaultStore: cfExports.durableObject({ storage: "sqlite" }),
    },
    env: {
      ASSETS: bindings.assets(),
      VAULT_STORE: bindings.durableObject({
        worker: "passket",
        exportName: "VaultStore",
      }),
      // Server-side AES-256-GCM key for vault entries (NEW generated value,
      // set via `wrangler secret put ENCRYPT_KEY`; never committed).
      // Replaces the original CryptoJS passphrase env `ENCRPT` (utils/aes.ts).
      ENCRYPT_KEY: bindings.secret(),
    },
  }),
});

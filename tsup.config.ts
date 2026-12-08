import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts"],

  // The server entry is ESM (package.json has type=module). Generated Prisma
  // client code relies on import.meta, so producing a CJS bundle is invalid.
  format: ["esm"],

  target: "esnext",

  outDir: "dist",

  clean: true,

  bundle: true,

  splitting: false,

  sourcemap: true,

  // Add this banner to shim require() for CJS dependencies

  banner: {
    js: `

   import { createRequire } from 'module';

   const require = createRequire(import.meta.url);

  `,
  },
});

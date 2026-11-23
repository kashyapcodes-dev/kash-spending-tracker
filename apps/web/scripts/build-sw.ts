/** Compile src/sw/sw.ts to public/sw.js. The build id changes whenever the worker is rebuilt. */
import { build } from "esbuild";

await build({
  entryPoints: ["src/sw/sw.ts"],
  outfile: "public/sw.js",
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2020",
  define: {
    __BUILD_ID__: JSON.stringify(
      process.env.KASH_BUILD_ID ?? String(Date.now()),
    ),
  },
});

import esbuild from "esbuild";

const watch = process.argv.includes("--watch");
const development = watch || process.argv.includes("--development");
const options = {
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian"],
  format: "cjs",
  platform: "browser",
  target: "es2018",
  define: { __VAULT_SYNC_DEV__: JSON.stringify(development) },
  outfile: "main.js",
  sourcemap: watch ? "inline" : false,
  treeShaking: true,
  logLevel: "info",
};

if (watch) {
  const context = await esbuild.context(options);
  await context.watch();
} else {
  await esbuild.build(options);
}

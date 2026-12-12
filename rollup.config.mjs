import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import terser from "@rollup/plugin-terser";
import typescript from "@rollup/plugin-typescript";

const watching = Boolean(process.env.ROLLUP_WATCH);

export default {
  input: "src/plugin.ts",
  output: {
    file: "me.alexcarvalho.rexdeck.sdPlugin/bin/plugin.js",
    sourcemap: watching
  },
  plugins: [
    // The Lua bridge and the logo go into plugin.js as strings: files shipped in a Marketplace plugin are encrypted.
    {
      name: "text",
      transform(code, id) {
        if (!/\.(lua|svg)$/.test(id)) return null;
        return { code: `export default ${JSON.stringify(code)};`, map: null };
      }
    },
    typescript(),
    nodeResolve({ browser: false, exportConditions: ["node"], preferBuiltins: true }),
    commonjs(),
    !watching && terser(),
    {
      name: "module-package",
      generateBundle() {
        this.emitFile({ fileName: "package.json", source: "{\"type\":\"module\"}", type: "asset" });
      }
    }
  ]
};

// The phone version of Coach: the same screens, with a small backend in the browser
// (src/phone) instead of Tauri. Build with `pnpm build-phone`; the result is dist-phone/.
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const src = resolve(import.meta.dirname, "src");

export default defineConfig({
    root: resolve(src, "phone"),
    // Relative, so that it works from any folder of a site.
    base: "./",
    publicDir: resolve(import.meta.dirname, "public-phone"),
    plugins: [react({ compiler: true })],
    build: {
        outDir: resolve(import.meta.dirname, "dist-phone"),
        emptyOutDir: true,
        target: "safari16",
        rolldownOptions: {
            output: {
                // Not every host serves .mjs files as scripts, and the PDF reader's worker is one.
                assetFileNames: (a) =>
                    `assets/[name]-[hash]${a.names[0]?.endsWith(".mjs") ? ".js" : "[extname]"}`,
            },
        },
    },
    resolve: {
        alias: [
            { find: "@", replacement: src },
            // Everything the screens import from Tauri comes from one stand-in.
            { find: /^@tauri-apps\/.*$/, replacement: resolve(src, "phone/tauri.ts") },
        ],
    },
    define: {
        "import.meta.env.VITE_PHONE": JSON.stringify("1"),
        "import.meta.env.VITE_PLATFORM": JSON.stringify("web"),
    },
});

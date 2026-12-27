/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";

// In production Caddy serves uploaded images at /media/. In development this
// does the same from MEDIA_DIR (the folder `myquiz api` writes to).
function devMedia(): Plugin {
  const dir = resolve(process.env.MEDIA_DIR ?? "../data/media");
  return {
    name: "myquiz-dev-media",
    configureServer(server) {
      server.middlewares.use("/media", async (req, res, next) => {
        const key = (req.url ?? "").replace(/^\//, "");
        if (!/^[0-9a-f]{32}\.webp$/.test(key)) return next();
        try {
          const body = await readFile(join(dir, key));
          res.setHeader("Content-Type", "image/webp");
          res.setHeader("X-Content-Type-Options", "nosniff");
          res.end(body);
        } catch {
          res.statusCode = 404;
          res.end();
        }
      });
    },
  };
}

// The arena and the skill workshop are plain files in public/, so their names
// stay the same from one release to the next and browsers (and Cloudflare)
// would keep using the old ones for hours. Every build therefore adds its own
// number to the addresses these pages load.
const PLAIN_PAGES: Record<string, string[]> = {
  "skills/index.html": ["/skills/server.js"],
  "skills/server.js": ["/skills/workshop.js"],
  "arena/index.html": ["arena.js"],
  "arena/arena.js": ["./config.js", "./engine.js", "./stage.js", "./game.js", "arena.wasm", "themes.json"],
  "arena/stage.js": ["./gl2d.js"],
};

function versionPlainPages(): Plugin {
  let out = "";
  return {
    name: "myquiz-version-plain-pages",
    apply: "build",
    configResolved(config) {
      out = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const version = Date.now().toString(36);
      for (const [page, files] of Object.entries(PLAIN_PAGES)) {
        let text = await readFile(join(out, page), "utf8");
        for (const file of files) {
          const next = text.replace(new RegExp(`(["'])${file.replaceAll(".", "\\.")}\\1`, "g"), `$1${file}?v=${version}$1`);
          if (next === text) throw new Error(`${page} no longer loads ${file}: update PLAIN_PAGES`);
          text = next;
        }
        await writeFile(join(out, page), text);
      }
    },
  };
}

// In development, Vite proxies /api and /ws to the Rust servers so the
// browser sees one origin, as it will behind Caddy in production.
export default defineConfig({
  plugins: [react(), tailwindcss(), devMedia(), versionPlainPages()],
  server: {
    proxy: {
      "/api": "http://localhost:8080",
      "/ws": { target: "ws://localhost:8081", ws: true },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
  },
});

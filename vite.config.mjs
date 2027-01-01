import { defineConfig } from "vite";
import { pages, renderPage } from "./site.mjs";

// Static HTML entries share a shell at build time. Capacitor packages only the atlas.
export default defineConfig(({ mode }) =>
  mode === "mobile"
    ? {}
    : {
        build: {
          rolldownOptions: {
            input: [
              "index.html",
              ...Object.keys(pages).map((name) => name + ".html"),
            ],
          },
        },
        plugins: [
          {
            name: "landform-pages",
            transformIndexHtml: {
              order: "pre",
              handler(html, ctx) {
                const name = ctx.path.slice(1).replace(/\.html$/, "");
                if (Object.hasOwn(pages, name)) return renderPage(name, html);
              },
            },
          },
        ],
      },
);

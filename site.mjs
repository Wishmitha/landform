export const pages = {
  about: [
    "About",
    "Landform · A free interactive physical atlas",
    "Explore mountains, ocean trenches and settlements in a physical atlas. Draw elevation profiles from the seafloor to the summits.",
  ],
  support: [
    "Support",
    "Support and frequently asked questions · Landform",
    "Learn how to read the map, find places, draw elevation profiles, use location controls and report a problem with Landform.",
  ],
  privacy: [
    "Privacy",
    "Privacy policy · Landform",
    "How the Landform website and Android app handle location, searches, map requests and local storage, and how to manage your information.",
  ],
};

const brand = `<a class="brand" href="/about"><svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 3 4 8 5-5 5 15H2Z"/><path d="m4.14 14 3.86-3 3.5 3 2.5-2 2.5 2 2.5-1.5"/></svg>Landform</a>`;
const explore = `<a class="cta" href="/">Explore the Atlas <span aria-hidden="true">↗</span></a>`;

export function renderPage(name, content) {
  const [, title, description] = pages[name];
  const url = "https://landform.earth/" + name;
  const links = Object.entries(pages)
    .map(
      ([id, [label]]) =>
        `<a href="/${id}"${id === name ? ' aria-current="page"' : ""}>${label}</a>`,
    )
    .join("");
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Landform">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="https://landform.earth/showcase/share.webp">
<meta property="og:image:alt" content="Landform map of the Himalayan foothills and Tibetan Plateau">
<link rel="stylesheet" href="/site.css">
</head><body>
<a href="#content" class="skip">Skip to content</a>
<header><div class="wrap bar">${brand}<nav aria-label="Main">${links}</nav>${explore}</div></header>
<main id="content">${content.replaceAll("<!--explore-->", explore)}</main>
<footer><div class="wrap bar">${brand}<nav aria-label="Footer">${links}<a href="https://github.com/Wishmitha/landform">GitHub</a></nav>${explore}</div></footer>
</body></html>`;
}

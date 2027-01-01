// Regenerate the native marks from the same Lucide MountainSnow used by the header.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MountainSnow } from "lucide-react";
import { chromium } from "playwright";
import { writeFile } from "node:fs/promises";

const svg = renderToStaticMarkup(
  createElement(MountainSnow, {
    size: "100%",
    color: "#faf9f3",
    strokeWidth: 1.7,
  }),
);
const paths = [...svg.matchAll(/<path d="([^"]+)"/g)];
if (paths.length !== 2) throw Error("Review the new Lucide mountain geometry");
await writeFile(
  "android/app/src/main/res/drawable/ic_launcher_foreground.xml",
  `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="42" android:viewportHeight="42">
    <group android:translateX="9" android:translateY="9">
${paths
  .map(
    ([
      ,
      d,
    ]) => `        <path android:strokeColor="#faf9f3" android:strokeWidth="1.7"
            android:strokeLineCap="round" android:strokeLineJoin="round"
            android:pathData="${d}" />`,
  )
  .join("\n")}
    </group>
</vector>\n`,
);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  for (const [size, mark, path] of [
    [1024, 640, "AppIcon.appiconset/AppIcon-512@2x.png"],
    [2732, 380, "Splash.imageset/splash-2732x2732.png"],
  ]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<!doctype html><body style="background:#193d37;margin:0;display:grid;place-content:center;height:100vh"><div style="width:${mark}px;height:${mark}px">${svg}</div>`,
    );
    await page.screenshot({ path: "ios/App/App/Assets.xcassets/" + path });
  }
} finally {
  await browser.close();
}

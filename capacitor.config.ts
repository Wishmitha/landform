import type { CapacitorConfig } from "@capacitor/cli";

export default {
  appId: "io.github.wishmitha.landform",
  appName: "Landform",
  webDir: "dist-mobile",
  backgroundColor: "#faf9f3",
  server: {
    hostname: "localhost",
    androidScheme: "https",
    iosScheme: "capacitor",
  },
  ios: { contentInset: "never" },
  plugins: {
    SystemBars: {
      insetsHandling: "native",
      initialViewportFitValueHint: "cover",
      style: "LIGHT",
    },
  },
} satisfies CapacitorConfig;

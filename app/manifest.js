export default function manifest() {
  return {
    name: "Corkboard",
    short_name: "Corkboard",
    start_url: "/",
    display: "standalone",
    background_color: "#F4E6CC",
    theme_color: "#2A1A12",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}

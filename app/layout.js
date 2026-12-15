import { Archivo, Figtree, Geist } from "next/font/google";
import "./globals.css";

const app = Geist({ subsets: ["latin"], variable: "--f-app" });
const head = Archivo({ subsets: ["latin"], variable: "--f-head" });
const body = Figtree({ subsets: ["latin"], variable: "--f-body" });

export const metadata = { title: "Corkboard", description: "Projects for your team", icons: { icon: "/icon.svg" } };
export const viewport = { width: "device-width", initialScale: 1, themeColor: "#2A1A12" };

export default function Layout({ children }) {
  return (
    <html lang="en" className={`${app.variable} ${head.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}

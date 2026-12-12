import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-manrope",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Dompet Saffron — Kartu Loyalty Kedai Kopi & Minuman",
  description:
    "Satu dompet web untuk mengumpulkan stamp atau poin lintas cabang kedai kopi dan minuman.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#211F1B",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className={manrope.variable}>
      <body data-theme="wallet">{children}</body>
    </html>
  );
}

import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Dompet Saffron — Kartu Loyalty Kedai Kopi & Minuman",
  description:
    "Satu dompet web untuk mengumpulkan stamp atau poin lintas cabang kedai kopi dan minuman.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}

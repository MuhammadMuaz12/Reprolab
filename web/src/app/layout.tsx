import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ReproLab — Make research reproducible",
  description: "A local-first research workspace for organizing datasets, running experiments, and verifying reproducibility.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}

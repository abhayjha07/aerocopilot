import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "AeroCopilot — Computational Aerodynamics Workbench",
  description:
    "Deterministic NeuralFoil polar solver, AeroSandbox 3D VLM studio, XFLR5 XML exporter, 2,100+ UIUC airfoil explorer, and Hybrid RAG engineering assistant.",
};

export const viewport: Viewport = {
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`dark ${inter.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-dvh bg-[#000000] font-sans text-[#FAFAFA] antialiased selection:bg-zinc-700 selection:text-white">
        {children}
      </body>
    </html>
  );
}

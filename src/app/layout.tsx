import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/providers/Providers";
import { RuntimeConfig } from "@/components/providers/RuntimeConfig";
import { SkipToMainLink } from "@/components/layout/SkipToMainLink";

// Force dynamic rendering so RuntimeConfig reads process.env at request time.
// Without this, the layout is statically prerendered at build time and the
// server component's output (including window.__RUNTIME_CONFIG__) is baked in.
export const dynamic = 'force-dynamic';

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Tripper Diary",
  description: "Your encrypted diary - secure, private, end-to-end encrypted",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-TW"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col bg-[var(--background)] text-[var(--foreground)]">
        <RuntimeConfig />
        <SkipToMainLink />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
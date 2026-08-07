import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { Montserrat, Crimson_Text, JetBrains_Mono } from "next/font/google";
import "./globals.css";

// Typography roles (globals.css): Montserrat = font-heading (titles/UI/badges/
// key-value), Crimson = font-prose (body/subtitles), JetBrains Mono =
// font-system (tool names/URLs/code). Mono numerals retired 2026-07-24.
const montserrat = Montserrat({
  variable: "--font-montserrat",
  subsets: ["latin"],
});

const crimsonText = Crimson_Text({
  variable: "--font-crimson",
  weight: ["400", "600"],
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "StayOps",
  description: "Chat-first property operations for short-term rentals",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const inner = (
    <html
      lang="en"
      className={`${montserrat.variable} ${crimsonText.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );

  // Clerk mounts once the publishable key is provisioned; without it (CI /
  // build without secrets) the app renders unwrapped and the proxy.ts key-gate
  // passes requests through. `signInUrl` points client components (e.g.
  // redirectToSignIn from a Clerk control component) at our local sign-in
  // page; the middleware carries the same value in its own options (proxy.ts).
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) return inner;

  return <ClerkProvider signInUrl="/sign-in">{inner}</ClerkProvider>;
}

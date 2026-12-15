import type { Metadata } from "next";
import { cookies } from "next/headers";
import { localeCookie, pageText, readLocale } from "@/lib/language";
import { LocaleProvider } from "@/lib/locale";
import "./globals.css";
import "./workshop.css";

async function requestLocale() {
  return readLocale((await cookies()).get(localeCookie)?.value);
}

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...pageText[await requestLocale()],
    referrer: "same-origin",
    icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await requestLocale();
  return (
    <html lang={locale} className="dark">
      <body className="antialiased">
        <LocaleProvider initialLocale={locale}>{children}</LocaleProvider>
      </body>
    </html>
  );
}

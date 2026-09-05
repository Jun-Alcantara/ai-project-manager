import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AuthProvider } from "@/contexts/auth-context";
import { ThemeInitializer } from "@/components/theme-initializer";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const APP_NAME = "AI Joe";
const APP_DESCRIPTION =
  "The kanban board your coding agent actually works from. Ask for a feature and your agent researches the repo, files a real ticket, cuts the branch, and reports back on the card.";

/*
 * `template` is what puts the product name in the tab behind whatever a page
 * calls itself, so a shared task reads "APRAS-014 · Fix the exporter · AI Joe".
 * A page that wants its own title verbatim opts out with `title: { absolute }`
 * — the docs page does exactly that.
 *
 * The openGraph/twitter blocks are what Slack, Facebook and the rest read when
 * someone pastes a link. No image by choice: without og:image both render a
 * compact text card, which is the intended look.
 */
export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: APP_DESCRIPTION,
  applicationName: APP_NAME,
  openGraph: {
    type: "website",
    siteName: APP_NAME,
    title: APP_NAME,
    description: APP_DESCRIPTION,
  },
  twitter: {
    card: "summary",
    title: APP_NAME,
    description: APP_DESCRIPTION,
  },
};

/*
 * Runs before the first paint so remembered preferences never flash their
 * default first. Light is the default theme; the sidebar starts expanded.
 * `data-sidebar` is what the CSS in globals.css sizes the rail from.
 */
const bootScript = `(function(){var e=document.documentElement;try{e.classList.toggle('dark',localStorage.getItem('theme')==='dark');}catch(x){}try{e.setAttribute('data-sidebar',localStorage.getItem('sidebar_collapsed')==='1'?'collapsed':'expanded');}catch(x){e.setAttribute('data-sidebar','expanded');}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: bootScript }} />
      </head>
      <body
        className="min-h-full flex flex-col bg-background text-foreground"
        suppressHydrationWarning
      >
        <ThemeInitializer />
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}

import { Analytics } from '@vercel/analytics/next';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { DESCRIPTION, SEO_TITLE, SITE_NAME, SITE_URL, jsonLd } from '@/lib/seo';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SEO_TITLE, template: '%s | Waybill' },
  description: DESCRIPTION,
  applicationName: SITE_NAME,
  authors: [{ name: 'Asif Uddin Ahmed Hemel', url: 'https://hemel18681.netlify.app' }],
  keywords: ['event-driven architecture', 'AWS SQS', 'AWS SNS', 'dead letter queue', 'outbox pattern', 'NestJS', 'order processing demo'],
  // './' gives every page its own address as the canonical one.
  alternates: { canonical: './' },
  openGraph: { type: 'website', siteName: SITE_NAME, title: SEO_TITLE, description: DESCRIPTION, url: './', locale: 'en_US' },
  twitter: { card: 'summary_large_image', title: SEO_TITLE, description: DESCRIPTION },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = { themeColor: '#15202b', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@100..125,600..800&family=IBM+Plex+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400&display=swap"
          rel="stylesheet"
        />
      </head>
      {/* Browser extensions add attributes to <body> before React loads; that is not an app error. */}
      <body suppressHydrationWarning>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd()) }} />
        {children}
        <Analytics />
      </body>
    </html>
  );
}

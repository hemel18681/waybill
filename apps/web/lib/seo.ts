/** What search engines and link previews are told about the demo. */

/** The one public address. Vercel's other aliases would split search ranking, so they are not used. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://waybill-orders-demo.vercel.app').replace(/\/$/, '');
export const SITE_NAME = 'Waybill';
export const SEO_TITLE = 'Waybill: event-driven order processing on AWS, live demo';
export const DESCRIPTION =
  'Waybill is an event-driven order pipeline on AWS (API Gateway, SNS, SQS, Lambda) with a live dashboard: watch orders move through queues, retries, dead letters and the outbox, and place test orders in the store.';
export const REPO_URL = 'https://github.com/hemel18681/waybill';
export const AUTHOR = { name: 'Asif Uddin Ahmed Hemel', url: 'https://hemel18681.netlify.app', github: 'https://github.com/hemel18681' };

/** Public pages listed in the sitemap. Sign-in, admin and single-record pages stay out of search. */
export const PUBLIC_PAGES = [
  '/',
  '/how-it-works',
  '/store',
  '/orders',
  '/queues',
  '/events',
  '/outbox',
  '/dead-letters',
  '/stuck',
  '/metrics',
  '/products',
];

/** Structured data for the home page: the site, the app and who built it. */
export function jsonLd() {
  const author = { '@type': 'Person', name: AUTHOR.name, url: AUTHOR.url, sameAs: [AUTHOR.github] };
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': `${SITE_URL}/#website`, url: SITE_URL, name: SITE_NAME, description: DESCRIPTION, inLanguage: 'en' },
      {
        '@type': 'WebApplication',
        '@id': `${SITE_URL}/#app`,
        name: SITE_NAME,
        url: SITE_URL,
        description: DESCRIPTION,
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Web',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        author,
        sameAs: [REPO_URL],
      },
      {
        '@type': 'SoftwareSourceCode',
        name: `${SITE_NAME} source code`,
        codeRepository: REPO_URL,
        programmingLanguage: ['TypeScript', 'NestJS', 'Next.js'],
        runtimePlatform: 'Node.js',
        author,
      },
    ],
  };
}

import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Waybill',
    short_name: 'Waybill',
    description: 'Event-driven order processing: queues, retries and dead letters you can watch.',
    start_url: '/',
    display: 'standalone',
    background_color: '#e9ecef',
    theme_color: '#15202b',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/apple-icon', sizes: '180x180', type: 'image/png' },
    ],
  };
}

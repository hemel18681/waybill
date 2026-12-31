import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';

// The overview carries the full search title (lib/seo.ts SEO_TITLE); each section's layout sets its own. The template is
// repeated here because Next.js drops it below a layout whose title is a plain string.
export const metadata = { title: { absolute: 'Waybill: event-driven order processing on AWS, live demo', template: '%s | Waybill' } };

export default function AppLayout({ children }: { children: ReactNode }) {
  return <Shell>{children}</Shell>;
}

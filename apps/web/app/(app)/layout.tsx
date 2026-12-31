import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';
import { SEO_TITLE } from '@/lib/seo';

// The overview carries the full search title; each section's layout sets its own. The template is
// repeated here because Next.js drops it below a layout whose title is a plain string.
export const metadata = { title: { absolute: SEO_TITLE, template: '%s | Waybill' } };

export default function AppLayout({ children }: { children: ReactNode }) {
  return <Shell>{children}</Shell>;
}

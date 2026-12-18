import { PageLoader } from '@/components/ui';

/** Shown while a page outside the dashboard frame (sign-in, store) loads. */
export default function RootLoading() {
  return <PageLoader label="Loading Waybill" />;
}

import { ImageResponse } from 'next/og';

export const alt = 'Waybill: event-driven order processing on AWS, live demo';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** The link-preview card: the parcel tag mark, the name and what the demo shows. */
export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 72, background: '#15202B', color: '#ffffff' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
          <svg width="96" height="96" viewBox="0 0 30 30">
            <path d="M3 8 L9 3 H27 V27 H9 L3 22 Z" fill="#F2A900" />
            <circle cx="9.5" cy="15" r="2.6" fill="#15202B" />
            <path d="M14 11 H23 M14 15 H23 M14 19 H20" stroke="#15202B" strokeWidth="2" />
          </svg>
          <div style={{ fontSize: 72, fontWeight: 800 }}>Waybill</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ fontSize: 56, fontWeight: 700, lineHeight: 1.15 }}>Event-driven order processing on AWS</div>
          <div style={{ fontSize: 32, color: '#cdd3da' }}>Queues, retries, dead letters and an outbox you can watch live.</div>
        </div>
        <div style={{ display: 'flex', gap: 16, fontSize: 26, color: '#F2A900' }}>API Gateway · SNS · SQS · Lambda · NestJS · Next.js</div>
      </div>
    ),
    size,
  );
}

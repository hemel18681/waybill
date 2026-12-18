import { ImageResponse } from 'next/og';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

/** Home-screen icon for phones: the parcel tag on the ink square, same drawing as icon.svg. */
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#15202B' }}>
        <svg width="128" height="128" viewBox="0 0 30 30">
          <path d="M3 8 L9 3 H27 V27 H9 L3 22 Z" fill="#F2A900" />
          <circle cx="9.5" cy="15" r="2.6" fill="#15202B" />
          <path d="M14 11 H23 M14 15 H23 M14 19 H20" stroke="#15202B" strokeWidth="2" />
        </svg>
      </div>
    ),
    size,
  );
}

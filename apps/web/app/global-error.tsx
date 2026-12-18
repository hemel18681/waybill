'use client';

/** Last resort if the root layout itself fails. It can't use the stylesheet, so it styles itself. */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#e9ecef', color: '#15202b', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ background: '#fff', border: '1px solid #cdd3da', borderRadius: 6, padding: 24, maxWidth: 420 }}>
          <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Waybill couldn't start</h1>
          <p style={{ color: '#5a6675', margin: '0 0 16px' }}>Something broke before the page could load. Try again in a moment.</p>
          <button onClick={reset} style={{ background: '#15202b', color: '#fff', border: 0, borderRadius: 6, padding: '10px 16px', font: 'inherit', cursor: 'pointer' }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}

import Link from 'next/link';
import { laneNote, laneState, parcels } from '@/lib/flow';
import type { QueueRow } from '@/lib/types';

const STATE_WORD = { paused: 'paused', stuck: 'stuck', busy: 'busy', idle: 'idle' } as const;

/**
 * The one drawing on the dashboard: the order topic on the left fans out to one lane per queue.
 * Amber boxes are messages waiting, outlined boxes are being worked on right now, and the bin
 * on the right holds the dead letters (messages that failed three times).
 */
export function FlowMap({ queues, link = true }: { queues: QueueRow[]; link?: boolean }) {
  return (
    <div>
      <div className="flow">
        <div className="flow-topic">
          <strong>Order events</strong>
          <span>One topic, sent to each queue by event type</span>
        </div>
        <div className="lanes">
          {queues.map((q) => {
            const state = laneState(q);
            const waiting = parcels(q.visible);
            const working = parcels(q.inFlight, 4);
            const label = `${q.label}: ${STATE_WORD[state]}, ${laneNote(q).toLowerCase()}, ${q.deadLetters} in dead letters.`;
            const body = (
              <>
                <div className="lane-name">
                  <strong>{q.label}</strong>
                  <span>{laneNote(q)}</span>
                </div>
                <div className="belt" aria-hidden="true">
                  {Array.from({ length: working.shown }, (_, i) => (
                    <i key={`w${i}`} className="parcel moving" />
                  ))}
                  {Array.from({ length: waiting.shown }, (_, i) => (
                    <i key={`q${i}`} className="parcel" />
                  ))}
                  {waiting.more + working.more > 0 && <span className="belt-more">+{waiting.more + working.more}</span>}
                  {q.visible + q.inFlight === 0 && <span className="belt-empty">Empty</span>}
                </div>
                <div className={`bin ${q.deadLetters > 0 ? 'full' : ''}`} aria-hidden="true">
                  <strong className="num">{q.deadLetters}</strong>
                  dead
                </div>
              </>
            );
            return link ? (
              <Link key={q.queue} href={q.deadLetters > 0 ? '/dead-letters' : `/queues#${q.queue}`} className="lane" data-state={state} aria-label={label}>
                {body}
              </Link>
            ) : (
              <div key={q.queue} className="lane" data-state={state} role="group" aria-label={label}>
                {body}
              </div>
            );
          })}
        </div>
      </div>
      <div className="flow-legend">
        <span>
          <i className="parcel" /> Waiting
        </span>
        <span>
          <i className="parcel moving" /> Being handled
        </span>
        <span>
          <i className="bin-key" /> Dead letters: failed every try
        </span>
      </div>
    </div>
  );
}

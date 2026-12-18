import type { Core } from '@strapi/strapi';

import type { JobRunEvent, JobRunEventData, JobRunEventType } from '../jobs/types';
import { errorText } from '../runtime/best-effort';
import { createEvent, eventSource } from '../runtime/events';
import { createUlidGenerator } from '../runtime/ulid';

export interface RunEvents {
  /** A CloudEvents 1.0 run event (spec §19.2) with a fresh ULID and this app's `source`. */
  createEvent(type: JobRunEventType, data: JobRunEventData): JobRunEvent;
  /**
   * Emits an event on `strapi.eventHub` without waiting: listeners run on their own, and their
   * errors are only logged, so they never affect a run.
   */
  emitEvent(event: JobRunEvent): void;
}

/**
 * Builds and emits run events. The outbox decides which events a run produces and calls this
 * after its transaction commits, so `strapi.eventHub` and the outbox carry the same events.
 */
const events = ({ strapi }: { strapi: Core.Strapi }): RunEvents => {
  const nextId = createUlidGenerator();
  const source = () => {
    const configured = (
      strapi.plugin('job-runs').config('notifications') as { source?: string } | undefined
    )?.source;
    return configured ?? eventSource(strapi.config.get('info.name'));
  };

  return {
    createEvent: (type, data) => createEvent(type, data, { id: nextId(), source: source() }),

    emitEvent(event) {
      Promise.resolve()
        .then(() => strapi.eventHub.emit(event.type, event))
        .catch((error: unknown) => {
          strapi.log.warn(`[job-runs] a listener for ${event.type} failed: ${errorText(error)}`);
        });
    },
  };
};

export default events;

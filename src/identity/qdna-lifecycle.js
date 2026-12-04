export const timelineHeadId = fingerprint => `qdna-head:${fingerprint}`;
export const timelineEventId = (fingerprint, operation) => `qdna-event:${fingerprint}:${operation}`;

export function lifecycleLock(operation, required = false) {
  const locks = globalThis.navigator?.locks;
  if (typeof locks?.request === 'function') return locks.request('mindling-qdna-lifecycle', operation);
  if (required) throw Error('V2 signing requires browser support for cross-tab locks.');
  return operation();
}

export function localTimelineEvent(fingerprint, kind, at = Date.now()) {
  return { id: timelineEventId(fingerprint, kind), fingerprint, kind, at };
}

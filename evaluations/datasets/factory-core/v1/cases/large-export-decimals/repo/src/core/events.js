/** Modules tell each other what happened without importing each other. */
export function createEvents() {
  const listeners = new Map();
  const history = [];
  return {
    history,
    on(type, listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    emit(type, payload) {
      history.push({ type, payload });
      for (const listener of listeners.get(type) ?? []) listener(payload);
    },
  };
}

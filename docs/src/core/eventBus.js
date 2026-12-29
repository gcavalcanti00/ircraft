// Barramento de eventos: desacopla motor IRC, scripts e interface.
// - on/off/once: assinatura por evento
// - onAny: observa todos os eventos (usado pelo SSE e por logs)
// - um listener com erro nunca derruba o núcleo.

export class EventBus {
  constructor() {
    this.listeners = new Map();
    this.anyListeners = new Set();
  }

  on(event, handler, options = {}) {
    if (typeof handler !== 'function') throw new TypeError('Listener must be a function');
    const entry = { handler, once: Boolean(options.once) };
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(entry);
    return () => this.off(event, handler);
  }

  once(event, handler) {
    return this.on(event, handler, { once: true });
  }

  off(event, handler) {
    const list = this.listeners.get(event);
    if (!list) return;
    const next = list.filter((entry) => entry.handler !== handler);
    if (next.length === 0) this.listeners.delete(event);
    else this.listeners.set(event, next);
  }

  onAny(handler) {
    this.anyListeners.add(handler);
    return () => this.anyListeners.delete(handler);
  }

  emit(event, payload) {
    const list = this.listeners.get(event);
    if (list) {
      for (const entry of [...list]) {
        if (entry.once) this.off(event, entry.handler);
        try {
          entry.handler(payload, event);
        } catch (error) {
          console.error(`[eventBus] error in listener for "${event}":`, error);
        }
      }
    }
    for (const handler of [...this.anyListeners]) {
      try {
        handler(event, payload);
      } catch (error) {
        console.error(`[eventBus] error in global listener for "${event}":`, error);
      }
    }
  }

  removeAllListeners() {
    this.listeners.clear();
    this.anyListeners.clear();
  }
}

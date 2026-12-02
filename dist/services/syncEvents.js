/**
 * Lightweight per-user Server-Sent Events (SSE) broadcaster so connected Web and Android
 * clients immediately learn about cloud updates triggered by another device.
 */
class SyncEventHub {
  constructor() {
    /** @type {Map<string, Set<import('express').Response>>} */
    this.clientsByUser = new Map();
  }

  subscribe(uid, res) {
    if (!this.clientsByUser.has(uid)) {
      this.clientsByUser.set(uid, new Set());
    }
    const set = this.clientsByUser.get(uid);
    set.add(res);

    res.on('close', () => {
      set.delete(res);
      if (set.size === 0) {
        this.clientsByUser.delete(uid);
      }
    });
  }

  publish(uid, eventName, payload) {
    const clients = this.clientsByUser.get(uid);
    if (!clients || clients.size === 0) return;

    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of clients) {
      if (!res.writableEnded) {
        res.write(frame);
      }
    }
  }
}

module.exports = { SyncEventHub };

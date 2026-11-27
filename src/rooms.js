const { Room } = require('./room');
const { generateCode } = require('./codes');

const IDLE_MS = 30 * 60 * 1000;
const MAX_CHIPS = 1e9;
const unrefTimeout = (fn, ms) => {
  const t = setTimeout(fn, ms);
  if (t.unref) t.unref();
  return t;
};
const isInt = (n) => Number.isInteger(n) && n > 0 && n <= MAX_CHIPS;

class RoomManager {
  constructor({ schedule = unrefTimeout, cancel = clearTimeout } = {}) {
    this.rooms = new Map();
    this.schedule = schedule;
    this.cancel = cancel;
    this.idleTimers = new Map();
  }

  create({ token, name, roomName, buyIn, sb, bb, timerSec, blindMinutes }) {
    [buyIn, sb, bb] = [buyIn, sb, bb].map(Number);
    if (!isInt(buyIn) || !isInt(sb) || !isInt(bb)) throw new Error('buy-in and blinds must be whole numbers');
    if (bb < sb) throw new Error('big blind must be at least the small blind');
    if (buyIn < bb * 2) throw new Error('buy-in must be at least 2 big blinds');
    const code = generateCode(new Set(this.rooms.keys()));
    const room = new Room({ code, name: roomName, hostToken: token, hostName: name, buyIn, sb, bb, timerSec: Number(timerSec ?? 30), blindMinutes: Number(blindMinutes || 0), schedule: this.schedule, cancel: this.cancel });
    this.rooms.set(code, room);
    room.on('update', () => this._watchIdle(room));
    return room;
  }

  get(code) {
    return this.rooms.get(String(code || '').trim().toUpperCase());
  }

  _watchIdle(room) {
    const t = this.idleTimers.get(room.code);
    if (room.connectedCount() > 0) {
      if (t != null) { this.cancel(t); this.idleTimers.delete(room.code); }
    } else if (t == null) {
      this.idleTimers.set(room.code, this.schedule(() => this.delete(room.code), IDLE_MS));
    }
  }

  delete(code) {
    const room = this.rooms.get(code);
    if (!room) return;
    if (room.status !== 'ended') {
      for (const k of Object.keys(room.timers)) room._clear(k);
    }
    room.removeAllListeners();
    this.rooms.delete(code);
    this.idleTimers.delete(code);
  }
}

module.exports = { RoomManager };

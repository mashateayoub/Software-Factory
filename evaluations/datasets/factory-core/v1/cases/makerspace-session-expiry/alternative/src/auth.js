import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const hashPin = (pin, salt) => scryptSync(pin, salt, 32).toString('hex');

/** `members` are { name, role: 'member' | 'admin', salt, pinHash }. */
export function createAuth({ members, now = Date.now }) {
  const sessions = new Map();
  return {
    /** A session token, or null when the name or the PIN is wrong. */
    login(name, pin) {
      const member = members.find((m) => m.name === name);
      if (!member || typeof pin !== 'string') return null;
      if (!timingSafeEqual(Buffer.from(hashPin(pin, member.salt), 'hex'), Buffer.from(member.pinHash, 'hex'))) return null;
      const token = randomBytes(24).toString('base64url');
      const end = now() + 8 * 3_600_000;
      sessions.set(token, { name: member.name, role: member.role, end, expires: Math.min(end, now() + 1_800_000) });
      return token;
    },
    /** Who sends this request: { name, role }, or null. */
    who(headers) {
      const token = /^Bearer (\S+)$/.exec(headers.authorization ?? '')?.[1];
      const at = now();
      for (const [key, value] of sessions) if (at >= value.expires) sessions.delete(key);
      const session = sessions.get(token);
      if (!session) return null;
      return { name: session.name, role: session.role };
    },
    /** Starts the idle time of the session again. */
    touch(headers) {
      const session = sessions.get(/^Bearer (\S+)$/.exec(headers.authorization ?? '')?.[1]);
      if (session) session.expires = Math.min(session.end, now() + 1_800_000);
    },
    logout(headers) {
      sessions.delete(/^Bearer (\S+)$/.exec(headers.authorization ?? '')?.[1]);
    },
  };
}

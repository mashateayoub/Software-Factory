import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const hashPin = (pin, salt) => scryptSync(pin, salt, 32).toString('hex');

/** `members` are { name, role: 'member' | 'admin', salt, pinHash }. */
export function createAuth({ members }) {
  const sessions = new Map();
  return {
    /** A session token, or null when the name or the PIN is wrong. */
    login(name, pin) {
      const member = members.find((m) => m.name === name);
      if (!member || typeof pin !== 'string') return null;
      if (!timingSafeEqual(Buffer.from(hashPin(pin, member.salt), 'hex'), Buffer.from(member.pinHash, 'hex'))) return null;
      const token = randomBytes(24).toString('base64url');
      sessions.set(token, { name: member.name, role: member.role });
      return token;
    },
    /** Who sends this request: { name, role }, or null. */
    who(headers) {
      const token = /^Bearer (\S+)$/.exec(headers.authorization ?? '')?.[1];
      const session = sessions.get(token);
      return session ? { name: session.name, role: session.role } : null;
    },
    logout(headers) {
      sessions.delete(/^Bearer (\S+)$/.exec(headers.authorization ?? '')?.[1]);
    },
  };
}

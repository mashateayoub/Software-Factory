/** Outcome of a use case: either a value or a reason that can be shown to a person. */
export const ok = (value) => ({ ok: true, value });
export const refused = (reason) => ({ ok: false, reason });

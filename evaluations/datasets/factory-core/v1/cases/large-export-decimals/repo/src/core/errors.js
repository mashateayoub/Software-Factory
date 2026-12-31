/** A request that breaks a rule of the business. `code` is part of the API. */
export class RuleError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export class NotFound extends RuleError {
  constructor(what, id) {
    super('NOT_FOUND', `${what} ${id} does not exist`, { id });
  }
}

/** A refused use case is the caller's problem: 422 with the reason. */
export const respond = (result, status = 200) =>
  result.ok ? { status, body: result.value } : { status: 422, body: { error: result.reason } };

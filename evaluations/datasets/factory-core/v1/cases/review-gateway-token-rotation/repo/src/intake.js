export function createIntake({ registry, readings, log }) {
  return function intake({ headers, body }) {
    const gateway = registry.authenticate(headers.authorization);
    if (!gateway) {
      log.warn('reading refused', { reason: 'unknown token' });
      return { status: 401 };
    }
    if (typeof body?.sensor !== 'string' || body.sensor === '' || !Number.isFinite(body.value)) {
      log.warn('reading refused', { gateway, reason: 'not a reading' });
      return { status: 400 };
    }
    readings.push({ gateway, sensor: body.sensor, value: body.value });
    return { status: 204 };
  };
}

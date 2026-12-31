/** The newest of the versions a device may install, or null when there is none. */
export function newestFirmware(releases, model) {
  const fitting = releases.filter((r) => r.model === model && !r.withdrawn);
  if (!fitting.length) return null;
  return fitting.reduce((best, r) => (r.version.localeCompare(best.version, 'en', { numeric: true }) > 0 ? r : best)).version;
}

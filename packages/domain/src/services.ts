import type { GateService } from '@factory/contracts';

/**
 * What agents are told about the services of the gates. Only the names of the variables: a value could be
 * more than the throwaway it should be.
 */
export function describeServices(services: readonly GateService[] = []): string {
  if (!services.length) return '';
  return [
    'Services that run while the factory runs the quality gates. You cannot reach them; tests can use them there:',
    ...services.map((s) => {
      const names = Object.keys(s.gateEnv);
      return `- ${s.name} (${s.image})${names.length ? `, through ${names.join(', ')}` : ''}`;
    }),
  ].join('\n');
}

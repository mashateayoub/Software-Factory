import { InMemoryFactoryStore, type FactoryStore } from '@factory/orchestration';

/** Other test files claim from the same PostgreSQL queue: keep these jobs in memory. */
export function privateQueue(store: FactoryStore): FactoryStore {
  const jobs = new InMemoryFactoryStore();
  return new Proxy(store, {
    get(target, name) {
      const from = String(name).endsWith('Job') ? jobs : target;
      const value = Reflect.get(from, name) as unknown;
      return typeof value === 'function' ? (value.bind(from) as unknown) : value;
    },
  });
}

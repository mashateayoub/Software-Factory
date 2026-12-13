import { InMemoryFactoryStore, type FactoryStore } from '@factory/orchestration';

/**
 * Other test files claim from the same PostgreSQL queue: keep these jobs in memory. That includes jobs a
 * store writes together with a record; postgres-store.test.ts tests that they are written together.
 */
export function privateQueue(store: FactoryStore): FactoryStore {
  const jobs = new InMemoryFactoryStore();
  const own: Partial<FactoryStore> = {
    createRelease: async (r, audit, job) => {
      const created = await store.createRelease(r, audit);
      if (job) await jobs.enqueueJob(job);
      return created;
    },
    transitionDeployment: async (id, from, patch, audit, job) => {
      const next = await store.transitionDeployment(id, from, patch, audit);
      if (job) await jobs.enqueueJob(job);
      return next;
    },
  };
  return new Proxy(store, {
    get(target, name) {
      if (name in own) return Reflect.get(own, name) as unknown;
      const from = String(name).endsWith('Job') ? jobs : target;
      const value = Reflect.get(from, name) as unknown;
      return typeof value === 'function' ? (value.bind(from) as unknown) : value;
    },
  });
}

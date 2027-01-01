import { PlanError, createPlanStore } from './plans.js';

export function createApp(store = createPlanStore()) {
  return {
    async handle({ method, path, body }) {
      try {
        if (method === 'POST' && path === '/plans') {
          const { id, bytes, isNew } = store.add(body);
          return { status: isNew ? 201 : 200, body: { id, bytes } };
        }
        const id = method === 'GET' && /^\/plans\/([0-9a-f]{16})$/.exec(path)?.[1];
        const plan = id && store.get(id);
        return plan ? { status: 200, body: plan } : { status: 404, body: { error: 'not found' } };
      } catch (error) {
        if (error instanceof PlanError) return { status: error.status, body: { error: error.message } };
        throw error;
      }
    },
  };
}

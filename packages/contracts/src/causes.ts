import { z } from 'zod';

/** Why something failed or was sent back. A fixed list, so that causes can be counted. */
export const CAUSES = [
  'requirement-gap',
  'missing-context',
  'wrong-implementation',
  'weak-test',
  'over-rated-finding',
  'contrived-input',
  'environment',
  'provider-error',
  'policy-refusal',
  'unclassified',
] as const;
export const CauseSchema = z.enum(CAUSES);
export type Cause = z.infer<typeof CauseSchema>;

export const CAUSE_TEXT: Readonly<Record<Cause, string>> = {
  'requirement-gap': 'The task did not say, or contradicted itself',
  'missing-context': 'The agent was not told something the project knows',
  'wrong-implementation': 'The change did not do what was asked',
  'weak-test': 'Tests were missing, removed or proved nothing',
  'over-rated-finding': 'A finding was refuted, or rated lower by another review',
  'contrived-input': 'Only an input nobody would send breaks it',
  environment: 'Machine, network, container, or a change made meanwhile',
  'provider-error': 'The AI provider or its command-line tool failed',
  'policy-refusal': 'A rule or budget of the factory stopped it',
  unclassified: 'No rule applies',
};

/** A person's correction, or an agent's suggestion, about one item. Never overwrites what was there. */
export const CauseLabelSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  taskId: z.string(),
  /** `gate:<id>`, `finding:<review id>:<finding id>` or `stop:<audit event id>` */
  itemId: z.string(),
  cause: CauseSchema,
  /** What the item was labelled as before. */
  previous: CauseSchema,
  source: z.enum(['human', 'agent']),
  author: z.string(),
  note: z.string().nullable(),
  createdAt: z.string(),
});
export type CauseLabel = z.infer<typeof CauseLabelSchema>;

export const CauseCorrectionSchema = z
  .object({ itemId: z.string().min(1).max(300), cause: CauseSchema, note: z.string().max(2_000).nullish() })
  .strict();

/** What an agent returns when it is asked about items no rule covers. */
export const CauseSuggestionsSchema = z.object({
  suggestions: z.array(
    z.object({
      itemId: z.string(),
      cause: CauseSchema,
      reason: z.string().describe('one sentence, based only on the given evidence'),
    }),
  ),
});

export const CauseItemSchema = z.object({
  id: z.string(),
  kind: z.enum(['gate', 'finding', 'stop']),
  runNumber: z.number().int(),
  cycle: z.number().int(),
  at: z.string(),
  /** Untrusted: written by an agent, a tool or a repository. */
  text: z.string(),
  file: z.string().nullable(),
  severity: z.string().nullable(),
  category: z.string().nullable(),
  /** In force: a person's correction, else the rule's, else an agent's suggestion. */
  cause: CauseSchema,
  source: z.enum(['rule', 'human', 'agent']),
  /** What the rules say, whoever changed it later. */
  original: CauseSchema,
  rule: z.string(),
  /** The same for one problem that several reviews reported. */
  thread: z.string().nullable(),
});
export type CauseItem = z.infer<typeof CauseItemSchema>;

export const RecurringCauseSchema = z.object({
  cause: CauseSchema,
  /** In how many different reviews or check runs it appeared. */
  occurrences: z.number().int(),
  runs: z.number().int(),
  items: z.array(z.string()),
  files: z.array(z.string()),
});
export type RecurringCause = z.infer<typeof RecurringCauseSchema>;

export const TaskCausesSchema = z.object({
  items: z.array(CauseItemSchema),
  recurring: z.array(RecurringCauseSchema),
  history: z.array(CauseLabelSchema),
});
export type TaskCauses = z.infer<typeof TaskCausesSchema>;

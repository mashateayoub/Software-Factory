import { DESIGN_SECTIONS, type ArchitectureDesign } from '@factory/contracts';

interface Plan {
  tasks: ReadonlyArray<{ requirementIds: readonly string[] }>;
}
/** Complete a test's short design: every section not applicable, and one story for all the tasks. */
export function detailed<T extends Plan>(plan: T): ArchitectureDesign {
  return {
    summary: 's',
    components: [],
    decisions: [],
    risks: [],
    dataModel: [],
    api: [],
    accessControl: '',
    threats: [],
    testing: '',
    deployment: '',
    notApplicable: DESIGN_SECTIONS.map((section) => ({ section, reason: 'not part of this test' })),
    architectureRules: [],
    epics: [],
    stories: [
      {
        id: 'US-1',
        epicId: '',
        title: 'Everything',
        story: 'As a tester, I want it, so that it is tested',
        requirementIds: [...new Set(plan.tasks.flatMap((t) => t.requirementIds))],
      },
    ],
    ...plan,
    tasks: plan.tasks.map((t) => ({
      storyId: 'US-1',
      complexity: { size: 'small', reason: 'r', uncertainty: 'low' },
      requiredTests: [],
      endpoints: [],
      entities: [],
      ...t,
    })),
  } as unknown as ArchitectureDesign;
}

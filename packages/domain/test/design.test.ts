import { describe, expect, it } from 'vitest';
import { ArchitectureDesignSchema, type ArchitectureDesign } from '@factory/contracts';
import {
  componentDiagram,
  designDocument,
  entityDiagram,
  openApi,
  taskContract,
  validateDesign,
  validatePlan,
} from '@factory/domain';
import { toProviderJsonSchema } from '@factory/provider-sdk';
import { richDesign, richProduct } from '../../../tests/support/rich-design.js';

const problems = (change: (d: ArchitectureDesign) => void) => {
  const d = richDesign();
  change(d);
  return validateDesign(richProduct, d).map((i) => i.message);
};

describe('a detailed design', () => {
  it('is valid when its contracts, data model and backlog agree', () => {
    expect(problems(() => {})).toEqual([]);
  });

  it.each<[string, (d: ArchitectureDesign) => void, string]>([
    ['an empty section without a reason', (d) => (d.notApplicable = []), 'deployment is empty'],
    [
      'a section both filled and not applicable',
      (d) => d.notApplicable.push({ section: 'api', reason: 'x' }),
      'also declared not applicable',
    ],
    ['an unknown entity in a response', (d) => (d.api[0]!.responses[0]!.entity = 'Nope'), 'returns Nope'],
    ['a relation to nothing', (d) => (d.dataModel[0]!.relations[0]!.to = 'Nope'), 'relates to Nope'],
    [
      'the same route with another parameter name',
      (d) => d.api.push({ ...d.api[0]!, path: '/notes/{noteId}' }),
      'is defined twice',
    ],
    ['a broken path parameter', (d) => (d.api[0]!.path = '/notes/{id'), 'not written as {name}'],
    ['a body on GET', (d) => (d.api[0]!.requestBody = d.api[1]!.requestBody), 'has no body'],
    ['no successful response', (d) => d.api[0]!.responses.shift(), 'no successful response'],
    [
      'an endpoint nobody implements',
      (d) => (d.tasks[0]!.endpoints = []),
      'no task implements the endpoint GET',
    ],
    [
      'a trace to an unknown requirement',
      (d) => (d.api[0]!.requirementIds = ['FR-9']),
      'FR-9, which is not a requirement',
    ],
    ['a component using nothing known', (d) => (d.components[0]!.uses[0]!.component = 'Nope'), 'uses Nope'],
    ['a task without a story', (d) => (d.tasks[0]!.storyId = ''), 'belongs to no story'],
    ['a story without a task', (d) => (d.tasks[0]!.storyId = 'US-2'), 'story US-1 has no task'],
    ['a task without complexity', (d) => (d.tasks[0]!.complexity = null), 'has no complexity'],
    [
      'a must requirement in no story',
      (d) => (d.stories[0]!.requirementIds = ['FR-2']),
      'must requirement FR-1 belongs to no story',
    ],
    [
      'an epic without a story',
      (d) => d.epics.push({ id: 'EPIC-1', title: 't', goal: 'g' }),
      'epic EPIC-1 has no story',
    ],
  ])('reports %s', (_name, change, message) => {
    expect(problems(change).join('\n')).toContain(message);
  });

  it('a design stored before this format is still read and judged by the old rules', () => {
    const { ref, title, kind, role, objective, acceptanceCriteria, allowedPaths, dependsOn } =
      richDesign().tasks[0]!;
    const old = ArchitectureDesignSchema.parse({
      summary: 's',
      components: [{ name: 'list', responsibility: 'items' }],
      decisions: [],
      risks: [],
      tasks: [
        {
          ref,
          title,
          kind,
          role,
          objective,
          acceptanceCriteria,
          allowedPaths,
          dependsOn,
          requirementIds: ['FR-1'],
        },
      ],
    });
    expect(validatePlan(richProduct, old)).toEqual([]);
  });

  it('providers are asked for every field, in the dialect strict output understands', () => {
    const schema = JSON.stringify(toProviderJsonSchema(ArchitectureDesignSchema));
    expect(schema).not.toContain('"default":');
    expect(schema).not.toContain('"oneOf":');
    const visit = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(visit);
      if (!n || typeof n !== 'object') return;
      const o = n as {
        type?: string;
        properties?: object;
        required?: string[];
        additionalProperties?: unknown;
      };
      if (o.type === 'object' && o.properties) {
        expect([...(o.required ?? [])].sort()).toEqual(Object.keys(o.properties).sort());
        expect(o.additionalProperties).toBe(false);
      }
      Object.values(n).forEach(visit);
    };
    visit(JSON.parse(schema));
  });
});

describe('documents generated from a design', () => {
  it('diagrams escape labels, keep people outside the system, and draw each relation once', () => {
    const d = richDesign();
    d.components[1]!.name = 'API "v1"';
    d.components[0]!.uses[0]!.component = 'API "v1"';
    expect(componentDiagram(d, 'context', 'Notes')).toBe(
      'flowchart LR\n  c0(["Reader"])\n  system["Notes"]\n  c0 -->|"HTTPS"| system',
    );
    expect(componentDiagram(d, 'containers', 'Notes')).toContain('c1["API #34;v1#34;"]');
    expect(entityDiagram(d.dataModel)).toBe(
      'erDiagram\n  Note {\n    uuid id\n    text text "optional"\n  }\n  Tag {\n    string name\n  }\n  Note ||--o{ Tag : "carries"',
    );
  });

  it('OpenAPI has its parameters, bodies and schemas, and every reference resolves', () => {
    const d = richDesign();
    const doc = openApi('Notes', d.api, d.dataModel) as {
      paths: Record<string, Record<string, { parameters: unknown[]; requestBody?: unknown }>>;
      components: { schemas: Record<string, { required?: string[] }> };
    };
    expect(doc.paths['/notes/{id}']!.get!.parameters).toMatchObject([
      { name: 'id', in: 'path', required: true },
    ]);
    expect(doc.paths['/tags']!.post!.requestBody).toBeDefined();
    expect(doc.components.schemas.Note!.required).toEqual(['id']);
    for (const m of JSON.stringify(doc).matchAll(/#\/components\/schemas\/(\w+)/g))
      expect(doc.components.schemas).toHaveProperty(m[1]!);
  });

  it('a task gets its own contracts and nothing else', () => {
    const d = richDesign();
    const read = taskContract(d.tasks[0]!, d, 'Notes')!;
    expect(read).toMatchObject({ endpoints: ['GET /notes/{id}'], entities: ['Note'] });
    expect(read.text).not.toContain('/tags');
    expect(taskContract({ endpoints: [], entities: [] }, d, 'Notes')).toBeNull();
    expect(designDocument('Notes', d)).toContain(
      '## Deployment\n\nNot applicable: Deployed with the existing service',
    );
  });
});

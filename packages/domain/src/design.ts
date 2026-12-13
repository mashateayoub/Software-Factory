import {
  DESIGN_SECTIONS,
  type ArchitectureDesign,
  type DesignEndpoint,
  type DesignEntity,
  type DesignField,
  type DesignSection,
  type PlanIssue,
  type PlannedTask,
  type ProductSpec,
} from '@factory/contracts';

/*
 * Checks and documents made from a structured design (ADR 0022). The architect supplies facts; diagrams
 * and the OpenAPI description are generated from them, so they always render and never contradict it.
 */

export const endpointKey = (e: Pick<DesignEndpoint, 'method' | 'path'>) => `${e.method} ${e.path}`;
const pathParameters = (path: string) => [...path.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]!);
/** Two paths that differ only in the name of a parameter are the same route. */
const route = (e: Pick<DesignEndpoint, 'method' | 'path'>) =>
  `${e.method} ${e.path.replace(/\{[^}]*\}/g, '{}').replace(/(.)\/$/, '$1')}`;

const filled: Record<DesignSection, (d: ArchitectureDesign) => boolean> = {
  dataModel: (d) => d.dataModel.length > 0,
  api: (d) => d.api.length > 0,
  accessControl: (d) => !!d.accessControl.trim(),
  threats: (d) => d.threats.length > 0,
  testing: (d) => !!d.testing.trim(),
  deployment: (d) => !!d.deployment.trim(),
};

/** Whether a design uses the detailed format at all: one stored before it existed does not. */
export const isDetailedDesign = (d: ArchitectureDesign) =>
  d.notApplicable.length > 0 || DESIGN_SECTIONS.some((s) => filled[s](d));

const repeated = (ids: string[]) => [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))];

/** Everything wrong with the contracts, data model and backlog of a design. */
export function validateDesign(spec: ProductSpec, d: ArchitectureDesign): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const add = (code: PlanIssue['code'], message: string) => issues.push({ code, message });
  const requirements = new Set(spec.requirements.map((r) => r.id));
  const entities = new Set(d.dataModel.map((e) => e.name));
  const endpoints = new Set(d.api.map(endpointKey));
  const components = new Set(d.components.map((c) => c.name));

  for (const s of DESIGN_SECTIONS) {
    const declared = d.notApplicable.some((n) => n.section === s);
    if (filled[s](d) && declared)
      add('missing-section', `${s} is filled in and also declared not applicable`);
    if (!filled[s](d) && !declared)
      add('missing-section', `${s} is empty: fill it in, or list it in notApplicable with the reason`);
  }
  const known = (what: string, ids: readonly string[]) => {
    for (const id of ids)
      if (!requirements.has(id))
        add('unknown-requirement', `${what} traces to ${id}, which is not a requirement`);
  };

  for (const n of repeated(d.components.map((c) => c.name)))
    add('contract', `component ${n} is listed twice`);
  for (const c of d.components)
    for (const u of c.uses)
      if (!components.has(u.component))
        add('contract', `component ${c.name} uses ${u.component}, which is not listed`);

  for (const n of repeated(d.dataModel.map((e) => e.name))) add('contract', `entity ${n} is defined twice`);
  for (const e of d.dataModel) {
    known(`entity ${e.name}`, e.requirementIds);
    for (const f of repeated(e.fields.map((x) => x.name)))
      add('contract', `entity ${e.name} has the field ${f} twice`);
    for (const r of e.relations)
      if (!entities.has(r.to)) add('contract', `entity ${e.name} relates to ${r.to}, which is not defined`);
  }

  for (const r of repeated(d.api.map(route))) add('contract', `endpoint ${r} is defined twice`);
  for (const e of d.api) {
    const key = endpointKey(e);
    known(`endpoint ${key}`, e.requirementIds);
    const braces = e.path.replace(/\{[A-Za-z_][A-Za-z0-9_]*\}/g, '');
    if (/[{}]/.test(braces)) add('contract', `endpoint ${key}: a path parameter is not written as {name}`);
    for (const p of repeated(pathParameters(e.path)))
      add('contract', `endpoint ${key} has the parameter ${p} twice`);
    if ((e.method === 'GET' || e.method === 'DELETE') && e.requestBody.length)
      add('contract', `endpoint ${key}: a ${e.method} request has no body`);
    if (!e.responses.some((r) => r.status < 400))
      add('contract', `endpoint ${key} has no successful response`);
    for (const s of repeated(e.responses.map((r) => String(r.status))))
      add('contract', `endpoint ${key} describes status ${s} twice`);
    for (const r of e.responses) {
      if (r.entity && !entities.has(r.entity))
        add('contract', `endpoint ${key} returns ${r.entity}, which is not an entity`);
      if (r.list && !r.entity) add('contract', `endpoint ${key}: a list needs its entity`);
    }
  }
  for (const t of repeated(d.threats.map((x) => x.id))) add('duplicate-id', `threat ${t} is defined twice`);

  const epics = new Set(d.epics.map((e) => e.id));
  const stories = new Map(d.stories.map((s) => [s.id, s]));
  for (const id of repeated([...d.epics.map((e) => e.id), ...d.stories.map((s) => s.id)]))
    add('duplicate-id', `${id} is defined twice`);
  for (const s of d.stories) {
    known(`story ${s.id}`, s.requirementIds);
    if (s.epicId && !epics.has(s.epicId))
      add('backlog', `story ${s.id} belongs to ${s.epicId}, which is not defined`);
    if (!s.epicId && epics.size) add('backlog', `story ${s.id} belongs to no epic although there are epics`);
    if (!d.tasks.some((t) => t.storyId === s.id)) add('backlog', `story ${s.id} has no task`);
  }
  for (const e of d.epics)
    if (!d.stories.some((s) => s.epicId === e.id)) add('backlog', `epic ${e.id} has no story`);
  for (const t of d.tasks) {
    if (!stories.has(t.storyId))
      add(
        'backlog',
        t.storyId
          ? `task ${t.ref} belongs to ${t.storyId}, which is not a story`
          : `task ${t.ref} belongs to no story`,
      );
    if (!t.complexity) add('backlog', `task ${t.ref} has no complexity`);
    for (const k of t.endpoints)
      if (!endpoints.has(k))
        add('contract', `task ${t.ref} names the endpoint ${k}, which is not in the API`);
    for (const k of t.entities)
      if (!entities.has(k)) add('contract', `task ${t.ref} names the entity ${k}, which is not defined`);
  }
  for (const k of endpoints)
    if (!d.tasks.some((t) => t.endpoints.includes(k)))
      add('contract', `no task implements the endpoint ${k}`);
  for (const r of spec.requirements)
    if (r.priority === 'must' && !d.stories.some((s) => s.requirementIds.includes(r.id)))
      add('backlog', `must requirement ${r.id} belongs to no story`);
  for (const r of repeated(d.architectureRules.map((x) => x.id)))
    add('duplicate-id', `architecture rule ${r} is defined twice`);
  return issues;
}

// ---------- documents ----------

/** Mermaid reads quotes and brackets as syntax, so labels are escaped with its own entities. */
const label = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[#"<>[\]{}|;`\\]/g, (c) => `#${c.charCodeAt(0)};`);
const SHAPE: Record<string, [string, string]> = {
  person: ['([', '])'],
  'external-system': ['[[', ']]'],
  database: ['[(', ')]'],
  storage: ['[(', ')]'],
  queue: ['{{', '}}'],
};

/**
 * Two views of the components. `context`: people, the system as one box, and what is outside it.
 * `containers`: everything inside as well.
 */
export function componentDiagram(
  d: ArchitectureDesign,
  view: 'context' | 'containers',
  system: string,
): string {
  const outside = (kind: string) => kind === 'person' || kind === 'external-system';
  const id = new Map<string, string>();
  d.components.forEach((c, i) => id.set(c.name, view === 'context' && !outside(c.kind) ? 'system' : `c${i}`));
  const lines = ['flowchart LR'];
  const node = (c: ArchitectureDesign['components'][number]) => {
    const [open, close] = SHAPE[c.kind] ?? ['[', ']'];
    return `  ${id.get(c.name)}${open}"${label(c.name)}"${close}`;
  };
  for (const c of d.components.filter((x) => outside(x.kind))) lines.push(node(c));
  const inside = d.components.filter((x) => !outside(x.kind));
  if (view === 'context') lines.push(`  system["${label(system)}"]`);
  else if (inside.length)
    lines.push(`  subgraph system["${label(system)}"]`, ...inside.map((c) => `  ${node(c)}`), '  end');
  const edges = new Set<string>();
  for (const c of d.components)
    for (const u of c.uses) {
      const [a, b] = [id.get(c.name), id.get(u.component)];
      if (a && b && a !== b) edges.add(`  ${a} -->|"${label(u.how)}"| ${b}`);
    }
  return [...lines, ...edges].join('\n');
}

const CARDINALITY = {
  'one-to-one': '||--||',
  'one-to-many': '||--o{',
  'many-to-one': '}o--||',
  'many-to-many': '}o--o{',
} as const;
export function entityDiagram(entities: readonly DesignEntity[]): string {
  return [
    'erDiagram',
    ...entities.flatMap((e) => [
      `  ${e.name} {`,
      ...e.fields.map((f) => `    ${f.type} ${f.name}${f.required ? '' : ' "optional"'}`),
      '  }',
    ]),
    ...entities.flatMap((e) =>
      e.relations.map((r) => `  ${e.name} ${CARDINALITY[r.kind]} ${r.to} : "${label(r.description)}"`),
    ),
  ].join('\n');
}

const SCHEMA: Record<DesignField['type'], Record<string, unknown>> = {
  string: { type: 'string' },
  text: { type: 'string' },
  integer: { type: 'integer' },
  number: { type: 'number' },
  boolean: { type: 'boolean' },
  date: { type: 'string', format: 'date' },
  datetime: { type: 'string', format: 'date-time' },
  uuid: { type: 'string', format: 'uuid' },
  json: {},
  enum: { type: 'string' },
  array: { type: 'array', items: {} },
};
const objectSchema = (fields: readonly DesignField[]) => ({
  type: 'object',
  properties: Object.fromEntries(
    fields.map((f) => [
      f.name,
      { ...SCHEMA[f.type], ...(f.description ? { description: f.description } : {}) },
    ]),
  ),
  ...(fields.some((f) => f.required)
    ? { required: fields.filter((f) => f.required).map((f) => f.name) }
    : {}),
});

/** OpenAPI 3.1 description of (part of) a design's API. */
export function openApi(
  title: string,
  endpoints: readonly DesignEndpoint[],
  entities: readonly DesignEntity[],
): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const e of endpoints) {
    (paths[e.path] ??= {})[e.method.toLowerCase()] = {
      summary: e.summary,
      description: `Access: ${e.access}. Requirements: ${e.requirementIds.join(', ')}.`,
      parameters: [
        ...pathParameters(e.path).map((name) => ({
          name,
          in: 'path',
          required: true,
          schema: { type: 'string' },
        })),
        ...e.query.map((q) => ({
          name: q.name,
          in: 'query',
          required: q.required,
          description: q.description,
          schema: SCHEMA[q.type],
        })),
      ],
      ...(e.requestBody.length
        ? {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: objectSchema(e.requestBody) } },
            },
          }
        : {}),
      responses: Object.fromEntries(
        e.responses.map((r) => {
          const ref = { $ref: `#/components/schemas/${r.entity}` };
          return [
            String(r.status),
            {
              description: r.description,
              ...(r.entity
                ? {
                    content: { 'application/json': { schema: r.list ? { type: 'array', items: ref } : ref } },
                  }
                : {}),
            },
          ];
        }),
      ),
    };
  }
  return {
    openapi: '3.1.0',
    info: { title, version: '1.0.0' },
    paths,
    components: {
      schemas: Object.fromEntries(
        entities.map((e) => [e.name, { description: e.description, ...objectSchema(e.fields) }]),
      ),
    },
  };
}

/** The part of the contracts one task needs: its endpoints, and the entities it or they touch. */
export function taskContract(
  task: Pick<PlannedTask, 'endpoints' | 'entities'>,
  design: Pick<ArchitectureDesign, 'api' | 'dataModel'>,
  title: string,
): { endpoints: string[]; entities: string[]; text: string } | null {
  const endpoints = design.api.filter((e) => task.endpoints.includes(endpointKey(e)));
  const names = new Set([...task.entities, ...endpoints.flatMap((e) => e.responses.map((r) => r.entity))]);
  const entities = design.dataModel.filter((e) => names.has(e.name));
  if (!endpoints.length && !entities.length) return null;
  const relations = entities.flatMap((e) =>
    e.relations.map((r) => `- ${e.name} ${r.kind} ${r.to}: ${r.description}`),
  );
  return {
    endpoints: endpoints.map(endpointKey),
    entities: entities.map((e) => e.name),
    text: [
      JSON.stringify(openApi(title, endpoints, entities), null, 2),
      ...(relations.length ? [`Relations:\n${relations.join('\n')}`] : []),
    ].join('\n\n'),
  };
}

/** The whole design as one Markdown document. */
export function designDocument(title: string, d: ArchitectureDesign): string {
  const fence = (lang: string, text: string) => `\`\`\`${lang}\n${text}\n\`\`\``;
  const why = (s: DesignSection) => d.notApplicable.find((n) => n.section === s)?.reason;
  const section = (heading: string, s: DesignSection, body: () => string) =>
    `## ${heading}\n\n${filled[s](d) ? body() : `Not applicable: ${why(s) ?? 'not described'}`}`;
  return [
    `# Architecture: ${title}`,
    d.summary,
    `## Context\n\n${fence('mermaid', componentDiagram(d, 'context', title))}`,
    `## Containers\n\n${fence('mermaid', componentDiagram(d, 'containers', title))}`,
    d.components.map((c) => `- **${c.name}** (${c.kind}): ${c.responsibility}`).join('\n'),
    section('Data model', 'dataModel', () =>
      [
        fence('mermaid', entityDiagram(d.dataModel)),
        ...d.dataModel.map((e) => `- **${e.name}**: ${e.description} (${e.requirementIds.join(', ')})`),
      ].join('\n\n'),
    ),
    section('API', 'api', () =>
      [
        d.api
          .map((e) => `- \`${endpointKey(e)}\`: ${e.summary} (${e.access}; ${e.requirementIds.join(', ')})`)
          .join('\n'),
        fence('json', JSON.stringify(openApi(title, d.api, d.dataModel), null, 2)),
      ].join('\n\n'),
    ),
    section('Access control', 'accessControl', () => d.accessControl),
    section('Threat model', 'threats', () =>
      d.threats
        .map((t) => `- **${t.id}** (${t.severity}) ${t.target}: ${t.threat}\n  Mitigation: ${t.mitigation}`)
        .join('\n'),
    ),
    section('Testing strategy', 'testing', () => d.testing),
    section('Deployment', 'deployment', () => d.deployment),
    ...(d.decisions.length
      ? [
          `## Decisions\n\n${d.decisions.map((a) => `### ${a.id} ${a.title}\n\n${a.context}\n\n**Decision:** ${a.decision}\n\n**Consequences:** ${a.consequences}`).join('\n\n')}`,
        ]
      : []),
    ...(d.risks.length ? [`## Risks\n\n${d.risks.map((r) => `- ${r}`).join('\n')}`] : []),
  ].join('\n\n');
}

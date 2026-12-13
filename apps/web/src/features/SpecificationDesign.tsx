import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/api';
import type { DesignDocument, SpecificationDetail, SpecificationTrace } from '@/model';
import { Diagram } from './Diagram';

type Design = NonNullable<SpecificationDetail['design']>;
const SECTION: Record<string, string> = {
  dataModel: 'Data model',
  api: 'API',
  accessControl: 'Access control',
  threats: 'Threat model',
  testing: 'Testing strategy',
  deployment: 'Deployment',
};

export function save(name: string, text: string, type = 'text/markdown') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

/** Diagrams, contracts, threats and the rest of the design. Parts that do not apply say why. */
export function DesignDetails({ id, name, design }: { id: string; name: string; design: Design }) {
  const doc = useQuery({
    queryKey: ['spec', id, 'design', design],
    queryFn: () => api.get<DesignDocument>(`/specifications/${id}/design`),
  });
  const d = doc.data;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!d}
          onClick={() => save(`${name}-architecture.md`, d!.markdown)}
        >
          <Download /> Document
        </Button>
        {d?.openapi && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              save(`${name}-openapi.json`, JSON.stringify(d.openapi, null, 2), 'application/json')
            }
          >
            <Download /> OpenAPI
          </Button>
        )}
      </div>
      {d && design.components.length > 0 && (
        <Part title="Components">
          <Diagram label="Component diagram" source={d.diagrams.containers} />
        </Part>
      )}
      {d?.diagrams.entities && (
        <Part title="Data model">
          <Diagram label="Data model diagram" source={d.diagrams.entities} />
        </Part>
      )}
      {design.api.length > 0 && (
        <Part title="API">
          <Table>
            <TableBody>
              {design.api.map((e) => (
                <TableRow key={`${e.method} ${e.path}`}>
                  <TableCell className="align-top font-mono text-xs whitespace-nowrap">
                    {e.method} {e.path}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <p>{e.summary}</p>
                    <p className="text-xs text-muted-foreground">
                      {e.access} · {e.requirementIds.join(', ')}
                    </p>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Part>
      )}
      {design.threats.length > 0 && (
        <Part title="Threat model">
          <ul className="grid gap-2">
            {design.threats.map((t) => (
              <li key={t.id} className="rounded-md border p-3 text-sm">
                <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-mono">{t.id}</span>
                  <Badge variant="outline" className="font-normal">
                    {t.severity}
                  </Badge>
                  {t.target}
                </p>
                <p className="mt-1">{t.threat}</p>
                <p className="text-muted-foreground">Mitigation: {t.mitigation}</p>
              </li>
            ))}
          </ul>
        </Part>
      )}
      {(['accessControl', 'testing', 'deployment'] as const)
        .filter((k) => design[k])
        .map((k) => (
          <Part key={k} title={SECTION[k]!}>
            <p className="text-sm whitespace-pre-wrap">{design[k]}</p>
          </Part>
        ))}
      {design.notApplicable.length > 0 && (
        <Part title="Not applicable">
          <ul className="list-disc pl-4 text-sm text-muted-foreground">
            {design.notApplicable.map((n) => (
              <li key={n.section}>
                {SECTION[n.section]}: {n.reason}
              </li>
            ))}
          </ul>
        </Part>
      )}
    </>
  );
}

export function DesignReviewFindings({ detail }: { detail: SpecificationDetail }) {
  const { designReview: r, specification: s } = detail;
  if (!r)
    return s.outcome.designReviewSkipped ? (
      <p className="text-xs text-muted-foreground">
        Not reviewed by a second provider: {s.outcome.designReviewSkipped}.
      </p>
    ) : null;
  return (
    <section aria-label="Design review" className="grid gap-2 rounded-md border p-3 text-sm">
      <p>
        <span className="font-medium">
          Reviewed by {s.stages['design-review']?.provider}:{' '}
          {r.verdict === 'sound' ? 'sound' : 'changes asked for'}.
        </span>{' '}
        {r.summary} {s.outcome.designRevisionUsed && 'The architect revised the design afterwards.'}
        {s.outcome.designRevisionUsed === false &&
          'The revision did not pass validation, so the reviewed design is shown and these findings are open.'}
      </p>
      {r.findings.map((f) => (
        <div key={f.id} className="border-l-2 pl-3">
          <p className="text-xs text-muted-foreground">
            {f.severity} · {f.area}{' '}
            {f.refs.length > 0 && <span className="font-mono">{f.refs.join(', ')}</span>}
          </p>
          <p>{f.description}</p>
          {f.suggestion && <p className="text-muted-foreground">Suggestion: {f.suggestion}</p>}
        </div>
      ))}
    </section>
  );
}

const DONE = new Set(['COMPLETED']);
/** Stories with their progress, which is computed from the tasks and never entered by hand. */
export function Backlog({ detail }: { detail: SpecificationDetail }) {
  const { design, specification: s, tasks } = detail;
  if (!design?.stories.length) return null;
  const state = (ref: string) => tasks.find((t) => t.id === s.outcome.taskRefs?.[ref])?.state;
  const progress = (refs: string[]) => {
    const done = refs.filter((r) => DONE.has(state(r) ?? '')).length;
    return s.state === 'APPROVED'
      ? `${done} of ${refs.length} done`
      : `${refs.length} task${refs.length === 1 ? '' : 's'}`;
  };
  const refsOf = (story: string) => design.tasks.filter((t) => t.storyId === story).map((t) => t.ref);
  const groups = design.epics.length
    ? design.epics.map((e) => ({ epic: e, stories: design.stories.filter((x) => x.epicId === e.id) }))
    : [{ epic: null, stories: design.stories }];
  return (
    <section aria-label="Backlog" className="grid gap-3">
      {groups.map(({ epic, stories }) => (
        <div key={epic?.id ?? 'all'} className="grid gap-2">
          {epic && (
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-sm font-medium">
                <span className="mr-2 font-mono text-xs text-muted-foreground">{epic.id}</span>
                {epic.title}
              </h3>
              <span className="text-xs text-muted-foreground">
                {progress(stories.flatMap((x) => refsOf(x.id)))}
              </span>
            </div>
          )}
          <ul className="grid gap-2">
            {stories.map((x) => (
              <li key={x.id} className="rounded-md border p-3 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-medium">
                    <span className="mr-2 font-mono text-xs text-muted-foreground">{x.id}</span>
                    {x.title}
                  </p>
                  <span className="shrink-0 text-xs text-muted-foreground">{progress(refsOf(x.id))}</span>
                </div>
                <p className="text-muted-foreground">{x.story}</p>
                <p className="mt-1 font-mono text-xs text-muted-foreground">
                  {x.requirementIds.join(', ')} · {refsOf(x.id).join(', ')}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

const STATUS: Record<string, string> = {
  done: 'Done',
  partly: 'Partly done',
  open: 'Open',
  missing: 'No task',
};
/** Is this requirement done, and where? */
export function TraceView(props: { id: string; name: string; onOpenTask: (id: string) => void }) {
  const q = useQuery({
    queryKey: ['spec', props.id, 'trace'],
    queryFn: () => api.get<SpecificationTrace>(`/specifications/${props.id}/trace`),
  });
  const t = q.data;
  if (!t)
    return (
      <p className="text-sm text-muted-foreground">{q.error ? (q.error as Error).message : 'Loading…'}</p>
    );
  return (
    <>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => save(`${props.name}-trace.md`, t.markdown)}>
          <Download /> Markdown
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            const { markdown: _, ...data } = t;
            save(`${props.name}-trace.json`, JSON.stringify(data, null, 2), 'application/json');
          }}
        >
          <Download /> JSON
        </Button>
      </div>
      <Table aria-label="Traceability">
        <TableHeader>
          <TableRow>
            <TableHead>Requirement</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Task, commit, tests, approval</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {t.requirements.map((r) => (
            <TableRow key={r.id}>
              <TableCell className="max-w-72 align-top whitespace-normal">
                <span className="font-mono text-xs text-muted-foreground">{r.id}</span> {r.statement}
              </TableCell>
              <TableCell className="align-top">
                <Badge variant={r.status === 'done' ? 'default' : 'outline'} className="font-normal">
                  {STATUS[r.status]}
                </Badge>
              </TableCell>
              <TableCell className="align-top whitespace-normal">
                {t.tasks
                  .filter((x) => r.tasks.includes(x.key))
                  .map((x) => (
                    <div key={x.id} className="mb-2 text-sm">
                      <button
                        type="button"
                        className="text-left hover:underline"
                        onClick={() => props.onOpenTask(x.id)}
                      >
                        {x.key} {x.title}
                      </button>
                      <p className="text-xs text-muted-foreground">
                        <span className="font-mono">{x.commit?.slice(0, 10) ?? 'not merged'}</span> ·{' '}
                        {x.tests.length} test{x.tests.length === 1 ? '' : 's'} ·{' '}
                        {x.review
                          ? `${x.review.verdict.replace('_', ' ')} by ${x.review.provider}`
                          : 'no review yet'}{' '}
                        · {x.approvedBy ? `approved by ${x.approvedBy}` : 'not approved yet'}
                      </p>
                    </div>
                  ))}
                {r.gaps.map((g) => (
                  <p key={g} className="text-xs text-status-attention">
                    {g}
                  </p>
                ))}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

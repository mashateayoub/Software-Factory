import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api, type ApiError } from '@/api';
import type { Requirement, SpecificationChange, SpecificationDetail } from '@/model';
import { listText, parseList } from '@/spec-edit';

type Product = NonNullable<SpecificationDetail['product']>;
type Design = NonNullable<SpecificationDetail['design']>;
type PlannedTask = Design['tasks'][number];

/**
 * Edits a copy taken when the editor opened. Live updates never touch what is being typed: if someone
 * else saves first, saving is refused and this says so.
 */
export function SpecificationEditor(props: { detail: SpecificationDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const [base] = useState(props.detail);
  const [product, setProduct] = useState<Product>(base.product!);
  const [design, setDesign] = useState<Design>(base.design!);
  const [answers, setAnswers] = useState<Record<string, string>>(
    Object.fromEntries(base.answers.map((a) => [a.question, a.answer])),
  );
  const now = props.detail.specification;
  const stale = now.revision !== base.specification.revision || now.state !== 'REVIEW_PENDING';

  const save = useMutation<SpecificationDetail, ApiError>({
    mutationFn: () =>
      api.put(`/specifications/${now.id}/edit`, {
        revision: base.specification.revision,
        product,
        design,
        answers: product.openQuestions
          .filter((q) => answers[q]?.trim())
          .map((q) => ({ question: q, answer: answers[q]!.trim() })),
      }),
    onSuccess: (d) => {
      qc.setQueryData(['spec', now.id], d);
      void qc.invalidateQueries({ queryKey: ['specs'] });
      if (d.issues.length) toast.warning('Saved. Fix the listed problems before approving.');
      else toast.success('Saved');
      props.onClose();
    },
    onError: (e) => toast.error(e.message),
  });

  const setRequirement = (id: string, patch: Partial<Requirement>) =>
    setProduct((p) => ({
      ...p,
      requirements: p.requirements.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  const setTask = (ref: string, patch: Partial<PlannedTask>) =>
    setDesign((d) => ({ ...d, tasks: d.tasks.map((t) => (t.ref === ref ? { ...t, ...patch } : t)) }));

  return (
    <form
      aria-label={`Edit ${now.key}`}
      className="grid gap-8"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="sticky top-0 z-10 -mx-2 flex flex-wrap items-center justify-between gap-2 border-b bg-background px-2 py-3">
        <p className="text-sm text-muted-foreground">
          {stale
            ? now.runNumber !== base.specification.runNumber
              ? 'This specification was run again, so this version is out of date. Copy what you need, then cancel.'
              : now.state === 'REVIEW_PENDING'
                ? `${now.edit?.editedBy ?? 'Someone'} saved a newer version. Copy what you need, then cancel and edit again.`
                : 'This specification was decided meanwhile and can no longer be edited.'
            : 'The plan is checked when you save. The agents’ version is kept.'}
        </p>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={props.onClose}>
            Cancel editing
          </Button>
          <Button type="submit" size="sm" disabled={stale || save.isPending}>
            Save changes
          </Button>
        </div>
      </div>

      {product.openQuestions.length > 0 && (
        <section aria-label="Open questions" className="grid gap-4">
          <Heading title="Open questions" hint="Your answers are given to the agents with every task." />
          {product.openQuestions.map((q, i) => (
            <div key={q} className="grid gap-2">
              <Label htmlFor={`answer-${i}`} className="leading-normal font-normal">
                {q}
              </Label>
              <Textarea
                id={`answer-${i}`}
                rows={2}
                maxLength={4000}
                placeholder="Leave empty to accept what the specification says"
                value={answers[q] ?? ''}
                onChange={(e) => setAnswers((a) => ({ ...a, [q]: e.target.value }))}
              />
            </div>
          ))}
        </section>
      )}

      <section aria-label="Requirements" className="grid gap-4">
        <Heading
          title="Requirements"
          hint="A corrected requirement is repeated in full to the agents whose task implements it."
        />
        {product.requirements.map((r) => (
          <fieldset key={r.id} aria-label={r.id} className="grid gap-3 rounded-lg border p-4">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-muted-foreground">{r.id}</span>
              <Select
                value={r.priority}
                onValueChange={(priority) =>
                  setRequirement(r.id, { priority: priority as Requirement['priority'] })
                }
              >
                <SelectTrigger aria-label={`${r.id} priority`} className="h-8 w-28 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {['must', 'should', 'could'].map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Remove
                label={`Remove ${r.id}`}
                disabled={product.requirements.length === 1}
                onClick={() => {
                  setProduct((p) => ({ ...p, requirements: p.requirements.filter((x) => x.id !== r.id) }));
                  // Nothing points at it any more; what is left without a requirement is reported on save.
                  const without = <T extends { requirementIds: string[] }>(xs: T[]) =>
                    xs.map((x) => ({ ...x, requirementIds: x.requirementIds.filter((q) => q !== r.id) }));
                  setDesign((d) => ({
                    ...d,
                    stories: without(d.stories),
                    api: without(d.api),
                    dataModel: without(d.dataModel),
                    tasks: d.tasks.map((t) => ({
                      ...t,
                      requirementIds: t.requirementIds.filter((x) => x !== r.id),
                    })),
                  }));
                }}
              />
            </div>
            <Textarea
              aria-label={`${r.id} statement`}
              required
              rows={2}
              value={r.statement}
              onChange={(e) => setRequirement(r.id, { statement: e.target.value })}
            />
            <ListField
              label="Acceptance criteria, one per line"
              name={`${r.id} acceptance criteria`}
              value={r.acceptanceCriteria}
              onChange={(acceptanceCriteria) => setRequirement(r.id, { acceptanceCriteria })}
            />
          </fieldset>
        ))}
      </section>

      <section aria-label="Tasks" className="grid gap-4">
        <Heading title="Tasks" hint="An agent may change only the files in its task’s scope." />
        {design.tasks.map((t) => (
          <fieldset key={t.ref} aria-label={t.ref} className="grid gap-3 rounded-lg border p-4">
            <div className="flex items-center gap-2">
              <span className="shrink-0 font-mono text-xs whitespace-nowrap text-muted-foreground">
                {t.ref}
              </span>
              <Input
                aria-label={`${t.ref} title`}
                required
                maxLength={200}
                className="h-8"
                value={t.title}
                onChange={(e) => setTask(t.ref, { title: e.target.value })}
              />
              <Remove
                label={`Remove ${t.ref}`}
                disabled={design.tasks.length === 1}
                onClick={() =>
                  setDesign((d) => ({
                    ...d,
                    tasks: d.tasks
                      .filter((x) => x.ref !== t.ref)
                      .map((x) => ({ ...x, dependsOn: x.dependsOn.filter((y) => y !== t.ref) })),
                  }))
                }
              />
            </div>
            <Textarea
              aria-label={`${t.ref} objective`}
              required
              rows={2}
              value={t.objective}
              onChange={(e) => setTask(t.ref, { objective: e.target.value })}
            />
            <ListField
              label="Acceptance criteria, one per line"
              name={`${t.ref} acceptance criteria`}
              value={t.acceptanceCriteria}
              onChange={(acceptanceCriteria) => setTask(t.ref, { acceptanceCriteria })}
            />
            <ListField
              label="File scope, one path or pattern per line"
              name={`${t.ref} file scope`}
              mono
              value={t.allowedPaths}
              onChange={(allowedPaths) => setTask(t.ref, { allowedPaths })}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <ListField
                label="Implements, separated by commas"
                name={`${t.ref} implements`}
                mono
                inline
                value={t.requirementIds}
                onChange={(requirementIds) => setTask(t.ref, { requirementIds })}
              />
              <ListField
                label="After these tasks, separated by commas"
                name={`${t.ref} after`}
                mono
                inline
                optional
                value={t.dependsOn}
                onChange={(dependsOn) => setTask(t.ref, { dependsOn })}
              />
            </div>
          </fieldset>
        ))}
      </section>
    </form>
  );
}

function Heading({ title, hint }: { title: string; hint: string }) {
  return (
    <div>
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

function Remove(props: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="ml-auto size-8 shrink-0"
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Trash2 />
    </Button>
  );
}

/** A list edited as text. What is typed stays as typed; the list changes only when its items do. */
function ListField(props: {
  label: string;
  name: string;
  value: string[];
  onChange: (value: string[]) => void;
  mono?: boolean;
  inline?: boolean;
  optional?: boolean;
}) {
  const [text, setText] = useState(() => listText(props.value, props.inline));
  // The list can also change from outside (e.g. a requirement was removed): show that.
  const shown =
    JSON.stringify(parseList(text, props.value, props.inline)) === JSON.stringify(props.value)
      ? text
      : listText(props.value, props.inline);
  const field = {
    'aria-label': props.name,
    required: !props.optional,
    className: props.mono ? 'font-mono text-xs' : undefined,
    value: shown,
    onChange: (e: { target: { value: string } }) => {
      setText(e.target.value);
      props.onChange(parseList(e.target.value, props.value, props.inline));
    },
  };
  return (
    <div className="grid gap-1.5">
      <span className="text-xs text-muted-foreground">{props.label}</span>
      {props.inline ? <Input {...field} /> : <Textarea {...field} rows={Math.max(2, props.value.length)} />}
    </div>
  );
}

const show = (v: unknown): string =>
  v === null || v === undefined
    ? ''
    : typeof v === 'string'
      ? v
      : Array.isArray(v) && v.every((x) => typeof x === 'string')
        ? v.join('\n') || '(none)'
        : JSON.stringify(v, null, 2);
const FIELD: Record<string, string> = {
  acceptanceCriteria: 'acceptance criteria',
  allowedPaths: 'file scope',
  dependsOn: 'after',
  requirementIds: 'implements',
  openQuestions: 'open questions',
  targetUsers: 'target users',
  successMetrics: 'success metrics',
  outOfScope: 'out of scope',
};

/** What people changed in the agents' version. */
export function SpecificationChanges({ changes }: { changes: SpecificationChange[] }) {
  if (!changes.length)
    return <p className="text-sm text-muted-foreground">The edited version equals the agents’ version.</p>;
  return (
    <ul aria-label="Changes" className="grid gap-3">
      {changes.map((c) => {
        const item = c.area === 'answer' ? `answer to “${c.id}”` : [c.area, c.id].filter(Boolean).join(' ');
        const answer = c.area === 'answer' && c.to !== null;
        return (
          <li key={`${item}:${c.field}`} className="grid gap-2 rounded-md border p-3 text-sm">
            <p className="text-xs text-muted-foreground">
              {c.field
                ? `${item}: ${FIELD[c.field] ?? c.field}`
                : `${item} ${c.from === null ? (answer ? '' : 'added') : 'removed'}`}
            </p>
            {c.field !== null && (
              <p className="border-l-2 border-status-stopped/50 pl-3 whitespace-pre-wrap text-muted-foreground">
                <span className="sr-only">Before: </span>
                {show(c.from)}
              </p>
            )}
            {c.to !== null && (
              <p className="border-l-2 border-status-clear/60 pl-3 whitespace-pre-wrap">
                <span className="sr-only">Now: </span>
                {answer && !c.field ? (c.to as { answer: string }).answer : show(c.to)}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

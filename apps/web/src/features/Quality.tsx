import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, type ApiError } from '@/api';
import type { ArchitectureRule, GateCommand, Project, TestMatrixEntry, TestProposal } from '@/model';

const TEST_TYPES = [
  'unit',
  'integration',
  'end-to-end',
  'contract',
  'migration',
  'security',
  'performance',
  'accessibility',
  'smoke',
] as const;
const NONE = 'none';

export function Choice(props: {
  label: string;
  value: string;
  options: Array<[value: string, label: string]>;
  onChange: (v: string) => void;
  className?: string;
}) {
  return (
    <Select value={props.value} onValueChange={props.onChange}>
      <SelectTrigger aria-label={props.label} className={`h-8 text-xs ${props.className ?? 'w-32'}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {props.options.map(([value, label]) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Setting(props: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="grid max-w-md gap-1">
        <p className="text-sm leading-none font-medium">{props.title}</p>
        <p className="text-xs text-muted-foreground">{props.hint}</p>
      </div>
      {props.children}
    </div>
  );
}

const ruleText = (r: ArchitectureRule) =>
  r.kind === 'no-cycles'
    ? `No import cycles in ${r.within.join(', ')}`
    : r.kind === 'entry'
      ? `${r.area} is imported only through ${r.entry.join(', ')}`
      : `${r.from.join(', ')} ${r.kind === 'only' ? 'may import only' : 'must not import'} ${r.to.join(', ')}`;
const globs = (s: string) =>
  s
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/** Mounted each time it opens (keyed by the caller), so it always starts from what is saved. */
export function QualityDialog(props: { project: Project; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const p = props.project;
  const [gates, setGates] = useState<Array<GateCommand & { text: string }>>(() =>
    p.gates.map((g) => ({ ...g, text: g.argv.join(' ') })),
  );
  const [quality, setQuality] = useState(p.quality);
  const proposal = useQuery({
    queryKey: ['test-proposal', p.id],
    queryFn: () => api.get<TestProposal>(`/projects/${p.id}/test-proposal`),
  });
  const save = useMutation<Project, ApiError>({
    mutationFn: () =>
      api.patch(`/projects/${p.id}`, {
        quality,
        gates: gates.map(({ text, ...g }, i) => ({
          ...g,
          // An untouched command keeps its exact arguments, also when one contains a space.
          argv: text === p.gates[i]?.argv.join(' ') ? p.gates[i]!.argv : text.trim().split(/\s+/),
        })),
      }),
    onSuccess: () => {
      toast.success('Quality policy saved');
      void qc.invalidateQueries();
      props.onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });

  const matrix: TestMatrixEntry[] = quality.tests.matrix.length
    ? quality.tests.matrix
    : (proposal.data?.matrix ?? []);
  const confirmed = quality.tests.matrix.length > 0;
  const setMatrix = (m: TestMatrixEntry[]) => setQuality((q) => ({ ...q, tests: { ...q.tests, matrix: m } }));
  const setGate = (i: number, patch: Partial<GateCommand & { text: string }>) =>
    setGates((gs) => gs.map((g, j) => (i === j ? { ...g, ...patch } : g)));

  return (
    <Dialog open onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl">
        <form className="grid gap-5" onSubmit={(e) => (e.preventDefault(), save.mutate())}>
          <DialogHeader>
            <DialogTitle>Quality policy</DialogTitle>
            <DialogDescription>
              What every change to {p.name} has to pass before anyone is asked to approve it.
            </DialogDescription>
          </DialogHeader>
          <Tabs defaultValue="checks">
            <TabsList>
              <TabsTrigger value="checks">Commands</TabsTrigger>
              <TabsTrigger value="tests">Tests</TabsTrigger>
              <TabsTrigger value="architecture">Architecture</TabsTrigger>
              <TabsTrigger value="risk">Risk</TabsTrigger>
            </TabsList>

            <TabsContent value="checks" className="grid gap-3 pt-4">
              <p className="text-xs text-muted-foreground">
                Commands run on every change. Say what a test command tests, so the policy can tell what is
                covered.
              </p>
              {gates.map((g, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <Choice
                    label={`Command ${i + 1} gate`}
                    className="w-28"
                    value={g.gate}
                    options={[
                      ['C', 'Code'],
                      ['D', 'Tests'],
                      ['E', 'Security'],
                    ]}
                    onChange={(v) => setGate(i, { gate: v as GateCommand['gate'] })}
                  />
                  <Choice
                    label={`Command ${i + 1} test type`}
                    className="w-32"
                    value={g.type ?? NONE}
                    options={[[NONE, 'No type'], ...TEST_TYPES.map((t) => [t, t] as [string, string])]}
                    onChange={(v) =>
                      setGate(i, { type: v === NONE ? undefined : (v as GateCommand['type']) })
                    }
                  />
                  <Input
                    aria-label={`Command ${i + 1} name`}
                    required
                    className="h-8 w-28 text-xs"
                    value={g.name}
                    onChange={(e) => setGate(i, { name: e.target.value })}
                  />
                  <Input
                    aria-label={`Command ${i + 1}`}
                    required
                    className="h-8 min-w-40 flex-1 font-mono text-xs"
                    value={g.text}
                    onChange={(e) => setGate(i, { text: e.target.value })}
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={`Remove command ${i + 1}`}
                    onClick={() => setGates((gs) => gs.filter((_, j) => j !== i))}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
              {!gates.length && <p className="text-sm">No commands: changes are reviewed without tests.</p>}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="justify-self-start"
                onClick={() =>
                  setGates((gs) => [
                    ...gs,
                    {
                      gate: 'D',
                      name: 'tests',
                      argv: [],
                      text: 'npm test',
                      timeoutMs: 600_000,
                      type: 'unit',
                    },
                  ])
                }
              >
                <Plus /> Add command
              </Button>
            </TabsContent>

            <TabsContent value="tests" className="grid gap-4 pt-4">
              <Setting
                title="Weakened tests"
                hint="When a change removes, skips or empties a test that existed before."
              >
                <Choice
                  label="Weakened tests"
                  className="w-44"
                  value={quality.tests.weakened}
                  options={[
                    ['block', 'Need your consent'],
                    ['warn', 'Warn'],
                    ['off', 'Ignore'],
                  ]}
                  onChange={(v) =>
                    setQuality((q) => ({
                      ...q,
                      tests: { ...q.tests, weakened: v as typeof q.tests.weakened },
                    }))
                  }
                />
              </Setting>
              <div className="grid gap-2">
                <p className="text-sm font-medium">Kinds of test this project needs</p>
                <p className="text-xs text-muted-foreground">
                  {confirmed
                    ? 'Confirmed by a person.'
                    : proposal.data
                      ? `Proposed from the code (${[...proposal.data.languages, ...proposal.data.frameworks].join(', ') || 'nothing recognised'}). Change it or confirm it.`
                      : 'Looking at the code…'}
                </p>
                <ul aria-label="Test matrix" className="grid gap-2">
                  {matrix.map((m) => {
                    const covered = gates.some((g) => g.gate === 'D' && g.type === m.type);
                    return (
                      <li key={m.type} className="flex items-center gap-3 rounded-md border p-3 text-sm">
                        <Switch
                          aria-label={`${m.type} required`}
                          checked={m.required}
                          onCheckedChange={(required) =>
                            setMatrix(matrix.map((x) => (x.type === m.type ? { ...x, required } : x)))
                          }
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{m.type}</p>
                          <p className="text-xs text-muted-foreground">{m.reason}</p>
                        </div>
                        <Badge variant="outline" className="font-normal">
                          {covered ? 'has a command' : m.required ? 'no command yet' : 'optional'}
                        </Badge>
                      </li>
                    );
                  })}
                </ul>
                {!confirmed && matrix.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="justify-self-start"
                    onClick={() => setMatrix(matrix)}
                  >
                    Confirm this list
                  </Button>
                )}
              </div>
            </TabsContent>

            <TabsContent value="architecture" className="grid gap-4 pt-4">
              <Setting
                title="Architecture rules"
                hint="Checked on the imports of TypeScript and JavaScript files. Only new violations count."
              >
                <Choice
                  label="Architecture rules"
                  value={quality.architecture.mode}
                  options={[
                    ['block', 'Block'],
                    ['warn', 'Warn'],
                    ['off', 'Off'],
                  ]}
                  onChange={(v) =>
                    setQuality((q) => ({
                      ...q,
                      architecture: { ...q.architecture, mode: v as typeof q.architecture.mode },
                    }))
                  }
                />
              </Setting>
              <ul aria-label="Rules" className="grid gap-2">
                {quality.architecture.rules.map((r) => (
                  <li key={r.id} className="flex items-start gap-3 rounded-md border p-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="break-words">{ruleText(r)}</p>
                      <p className="text-xs text-muted-foreground">
                        <span className="font-mono">{r.id}</span> · {r.reason}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-8 shrink-0"
                      aria-label={`Remove rule ${r.id}`}
                      onClick={() =>
                        setQuality((q) => ({
                          ...q,
                          architecture: {
                            ...q.architecture,
                            rules: q.architecture.rules.filter((x) => x.id !== r.id),
                          },
                        }))
                      }
                    >
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
              <NewRule
                taken={quality.architecture.rules.map((r) => r.id)}
                onAdd={(r) =>
                  setQuality((q) => ({
                    ...q,
                    architecture: { ...q.architecture, rules: [...q.architecture.rules, r] },
                  }))
                }
              />
            </TabsContent>

            <TabsContent value="risk" className="grid gap-4 pt-4">
              <Setting
                title="When something required is missing"
                hint="“Do not start” stops the task before any agent runs and says what to configure."
              >
                <Choice
                  label="Risk policy"
                  className="w-40"
                  value={quality.risk.mode}
                  options={[
                    ['enforce', 'Do not start'],
                    ['advise', 'Tell the approver'],
                  ]}
                  onChange={(v) =>
                    setQuality((q) => ({ ...q, risk: { ...q.risk, mode: v as typeof q.risk.mode } }))
                  }
                />
              </Setting>
              <dl className="grid grid-cols-[6rem_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Low, medium</dt>
                <dd>Your commands, the secret scan and an independent review.</dd>
                <dt className="text-muted-foreground">High</dt>
                <dd>
                  Also integration tests, and the dependency and code scans set to block (Project settings).
                </dd>
                <dt className="text-muted-foreground">Critical</dt>
                <dd>
                  Also an operational plan with a rollback, approved by a person before any agent starts.
                </dd>
              </dl>
              <p className="text-xs text-muted-foreground">
                These are minimums. A project can add requirements through the API, never remove them.
              </p>
            </TabsContent>
          </Tabs>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NewRule(props: { taken: string[]; onAdd: (r: ArchitectureRule) => void }) {
  const [kind, setKind] = useState<ArchitectureRule['kind']>('forbid');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [reason, setReason] = useState('');
  const two = kind !== 'no-cycles';
  const ready = !!globs(a).length && (!two || !!globs(b).length) && !!reason.trim();
  const add = () => {
    const stem =
      reason
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 50) || 'rule';
    let id = stem;
    for (let n = 2; props.taken.includes(id); n++) id = `${stem}-${n}`;
    const base = { id, reason: reason.trim() };
    props.onAdd(
      kind === 'no-cycles'
        ? { kind, ...base, within: globs(a) }
        : kind === 'entry'
          ? { kind, ...base, area: globs(a)[0]!, entry: globs(b) }
          : { kind, ...base, from: globs(a), to: globs(b) },
    );
    setA('');
    setB('');
    setReason('');
  };
  return (
    <fieldset className="grid gap-2 rounded-md border border-dashed p-3" aria-label="New rule">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Files"
          className="h-8 min-w-40 flex-1 font-mono text-xs"
          placeholder="src/domain/**"
          value={a}
          onChange={(e) => setA(e.target.value)}
        />
        <Choice
          label="Kind of rule"
          className="w-52"
          value={kind}
          options={[
            ['forbid', 'must not import'],
            ['only', 'may import only'],
            ['entry', 'is imported only through'],
            ['no-cycles', 'has no import cycles'],
          ]}
          onChange={(v) => setKind(v as ArchitectureRule['kind'])}
        />
        {two && (
          <Input
            aria-label="Targets"
            className="h-8 min-w-40 flex-1 font-mono text-xs"
            placeholder="src/db/** or npm:express"
            value={b}
            onChange={(e) => setB(e.target.value)}
          />
        )}
      </div>
      <div className="flex gap-2">
        <Input
          aria-label="Reason"
          className="h-8 text-xs"
          placeholder="Why, shown to the agent that breaks it"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <Button type="button" size="sm" variant="outline" disabled={!ready} onClick={add}>
          <Plus /> Add rule
        </Button>
      </div>
    </fieldset>
  );
}

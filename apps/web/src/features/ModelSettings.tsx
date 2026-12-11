import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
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
import { Label } from '@/components/ui/label';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { api, type ApiError } from '@/api';
import { ago } from '@/format';
import type { ConfigurableProvider, ModelChoice, ModelSettings, ModelSettingsView } from '@/model';

const PROVIDERS: Array<[ConfigurableProvider, string]> = [
  ['claude-code', 'Claude Code'],
  ['codex', 'Codex'],
];
const ALL = 'all';
const INHERIT = '__inherit__';
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,99}$/;
const title = (mode: string) => (mode === ALL ? 'All modes' : mode[0]!.toUpperCase() + mode.slice(1));

/** Editable form: provider → row (`all` or a mode) → field → text ('' = not set here). */
type Form = Record<ConfigurableProvider, Record<string, { model: string; effort: string }>>;

function toForm(saved: ModelSettings, modes: string[]): Form {
  const form = {} as Form;
  for (const [p] of PROVIDERS) {
    const s = saved[p] ?? {};
    form[p] = { [ALL]: { model: s.model ?? '', effort: s.effort ?? '' } };
    for (const m of modes)
      form[p][m] = { model: s.modes?.[m]?.model ?? '', effort: s.modes?.[m]?.effort ?? '' };
  }
  return form;
}

function fromForm(form: Form, modes: string[]): ModelSettings {
  const out: ModelSettings = {};
  const pick = (r: { model: string; effort: string }): ModelChoice => ({
    ...(r.model.trim() ? { model: r.model.trim() } : {}),
    ...(r.effort ? { effort: r.effort } : {}),
  });
  for (const [p] of PROVIDERS) {
    const settings: ModelSettings[ConfigurableProvider] = { ...pick(form[p][ALL]!) };
    for (const m of modes) {
      const c = pick(form[p][m]!);
      if (Object.keys(c).length) (settings.modes ??= {})[m] = c;
    }
    if (Object.keys(settings).length) out[p] = settings;
  }
  return out;
}

/**
 * What a row falls back to when it sets nothing here: for a mode, the environment's mode value, then
 * this form's "all modes" value, then the environment's provider value; else the provider default.
 */
function fallback(
  view: ModelSettingsView,
  form: Form,
  p: ConfigurableProvider,
  row: string,
  field: 'model' | 'effort',
) {
  const env = view.environment[p];
  const candidates =
    row === ALL
      ? [[env?.[field], 'environment']]
      : [
          [env?.modes?.[row]?.[field], 'environment'],
          [form[p][ALL]![field] || undefined, 'all modes'],
          [env?.[field], 'environment'],
        ];
  const hit = candidates.find(([v]) => v);
  return hit ? `${hit[0]} (${hit[1]})` : 'provider default';
}

export function ModelSettingsDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const qc = useQueryClient();
  const view = useQuery<ModelSettingsView, ApiError>({
    queryKey: ['settings', 'models'],
    queryFn: () => api.get('/settings/models'),
    enabled: props.open,
  });
  const v = view.data;
  // The form edits a snapshot taken when the dialog opened: background refreshes (the dashboard polls)
  // never replace unsaved edits. Saving sends the snapshot's version, so a stale edit gets a 409.
  const [snap, setSnap] = useState<{ version: number; saved: ModelSettings } | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const load = (from: ModelSettingsView) => {
    setSnap({ version: from.version, saved: from.saved });
    setForm(toForm(from.saved, from.modes));
  };
  const dirty =
    form !== null && snap !== null && v !== undefined
      ? JSON.stringify(fromForm(form, v.modes)) !==
        JSON.stringify(fromForm(toForm(snap.saved, v.modes), v.modes))
      : false;
  useEffect(() => {
    if (!props.open) {
      setSnap(null);
      setForm(null);
    } else if (v && (snap === null || (v.version !== snap.version && !dirty))) load(v); // nothing to lose
  }, [props.open, v?.version]); // snap/dirty are read at that moment on purpose
  // Someone else saved while this form has unsaved edits: say so, and let the operator choose.
  const stale = v !== undefined && snap !== null && v.version !== snap.version;

  const set = (p: ConfigurableProvider, row: string, field: 'model' | 'effort', value: string) =>
    setForm((f) => (f ? { ...f, [p]: { ...f[p], [row]: { ...f[p][row]!, [field]: value } } } : f));
  const invalid =
    form !== null &&
    PROVIDERS.some(([p]) =>
      Object.values(form[p]).some((r) => r.model.trim() !== '' && !MODEL.test(r.model.trim())),
    );

  const save = useMutation<ModelSettingsView, ApiError, ModelSettings>({
    mutationFn: (settings) => api.put('/settings/models', { settings, version: snap!.version }),
    onSuccess: (next) => {
      qc.setQueryData(['settings', 'models'], next);
      load(next);
      toast.success('Model settings saved. They apply to the next execution.');
      props.onOpenChange(false);
    },
    onError: (e) => {
      // Keep the edits; the notice offers to reload the other operator's version.
      if (e.status === 409) void view.refetch();
      else toast.error(e.message);
    },
  });

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <form
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (form && v && !invalid) save.mutate(fromForm(form, v.modes));
          }}
        >
          <DialogHeader>
            <DialogTitle>Models and effort</DialogTitle>
            <DialogDescription>
              The model and reasoning effort each provider uses, for every execution or for one mode. Values
              set here override the environment and apply to the next execution. Empty fields inherit.
            </DialogDescription>
          </DialogHeader>
          {view.error && <p className="text-sm text-destructive">{view.error.message}</p>}
          {!form || !v ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <div className="grid max-h-[62vh] gap-6 overflow-y-auto pr-1">
              {PROVIDERS.map(([p, name]) => (
                <ProviderSection key={p} p={p} name={name} view={v} form={form} set={set} />
              ))}
            </div>
          )}
          {stale && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm"
            >
              <span>
                {v?.updatedBy ?? 'Someone'} saved these settings while you were editing. Saving now would
                overwrite their change, so it is refused.
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => v && load(v)}>
                Reload their version
              </Button>
            </div>
          )}
          {invalid && (
            <p className="text-sm text-destructive">
              A model name may contain letters, digits and . _ : / @ - only, and must start with a letter or
              digit.
            </p>
          )}
          <DialogFooter className="items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              {v?.updatedBy
                ? `Last saved by ${v.updatedBy} ${ago(v.updatedAt!)} ago`
                : 'Not saved yet: using the environment and provider defaults'}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={!form || !v}
                onClick={() => v && setForm(toForm({}, v.modes))}
              >
                Clear all
              </Button>
              <Button type="submit" disabled={!form || invalid || stale || save.isPending}>
                Save
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type SetField = (p: ConfigurableProvider, row: string, field: 'model' | 'effort', value: string) => void;

/** One provider: its setting for every mode, and per-mode overrides behind a disclosure. */
function ProviderSection(props: {
  p: ConfigurableProvider;
  name: string;
  view: ModelSettingsView;
  form: Form;
  set: SetField;
}) {
  const { p, view, form } = props;
  // Overrides in effect for this provider: typed here, or coming from the environment.
  const overridden = view.modes.filter(
    (m) => form[p][m]!.model || form[p][m]!.effort || view.environment[p]?.modes?.[m],
  );
  const [open, setOpen] = useState(overridden.length > 0);
  return (
    <section aria-label={props.name} className="grid gap-3">
      <h3 className="text-sm font-medium">{props.name}</h3>
      <ChoiceRow {...props} row={ALL} label={`${props.name} all modes`} />
      <button
        type="button"
        className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        Per-mode overrides{overridden.length > 0 && ` (${overridden.length} set)`}
      </button>
      {open && (
        <div className="grid gap-2 border-l pl-4">
          {view.modes.map((m) => (
            <ChoiceRow key={m} {...props} row={m} label={`${props.name} ${m}`} compact />
          ))}
        </div>
      )}
    </section>
  );
}

function ChoiceRow(props: {
  p: ConfigurableProvider;
  row: string;
  label: string;
  view: ModelSettingsView;
  form: Form;
  set: SetField;
  compact?: boolean;
}) {
  const { p, row, view, form, set } = props;
  const r = form[p][row]!;
  const bad = r.model.trim() !== '' && !MODEL.test(r.model.trim());
  const id = `ms-${p}-${row}`;
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)_14rem] items-center gap-3">
      <Label htmlFor={`${id}-model`} className={cn(props.compact ? 'font-normal text-muted-foreground' : '')}>
        {title(row)}
      </Label>
      <Input
        id={`${id}-model`}
        aria-label={`${props.label} model`}
        aria-invalid={bad}
        className="h-8 font-mono text-xs placeholder:font-sans"
        placeholder={`Model: ${fallback(view, form, p, row, 'model')}`}
        value={r.model}
        onChange={(e) => set(p, row, 'model', e.target.value)}
      />
      <Select
        value={r.effort || INHERIT}
        onValueChange={(e) => set(p, row, 'effort', e === INHERIT ? '' : e)}
      >
        <SelectTrigger aria-label={`${props.label} effort`} className="h-8 w-full text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={INHERIT}>Inherit: {fallback(view, form, p, row, 'effort')}</SelectItem>
          {view.effortLevels[p].map((level) => (
            <SelectItem key={level} value={level}>
              Effort: {level}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

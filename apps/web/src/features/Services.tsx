import { Trash2 } from 'lucide-react';
import type { GateService } from '../model';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const EMPTY: GateService = {
  name: 'service',
  image: '',
  env: {},
  ready: [],
  readyTimeoutSeconds: 60,
  memoryMb: 512,
  gateEnv: {},
};
const PRESETS: Record<string, GateService> = {
  PostgreSQL: {
    ...EMPTY,
    name: 'db',
    image: 'postgres:16-alpine',
    user: '70:70',
    env: { POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' },
    // Over TCP: while it sets itself up, it answers on its socket only.
    ready: ['pg_isready', '-h', '127.0.0.1'],
    gateEnv: { DATABASE_URL: 'postgresql://test:test@db:5432/test' },
  },
  Redis: {
    ...EMPTY,
    name: 'redis',
    image: 'redis:8-alpine',
    user: '999:1000',
    ready: ['redis-cli', 'ping'],
    memoryMb: 256,
    gateEnv: { REDIS_URL: 'redis://redis:6379' },
  },
  Other: EMPTY,
};

const lines = (env: Record<string, string>) =>
  Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
const parse = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => {
        const [k = '', ...v] = l.split('=');
        return [k.trim(), v.join('=')];
      }),
  );
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean);

/** Databases and other services that run next to the gates. Text stays as it was until it is edited. */
export function Services(props: { value: GateService[]; onChange: (v: GateService[]) => void }) {
  const set = (i: number, patch: Partial<GateService>) =>
    props.onChange(props.value.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  return (
    <section aria-labelledby="st-services" className="grid gap-3">
      <div className="grid gap-1">
        <h3 id="st-services" className="text-sm font-medium">
          Services for the tests
        </h3>
        <p className="text-xs text-muted-foreground">
          Started fresh for each run of the gates, without internet, and removed afterwards. Use throwaway
          passwords only.
        </p>
      </div>
      {props.value.map((s, i) => {
        const id = (field: string) => `st-service-${i}-${field}`;
        const text = (
          field: string,
          label: string,
          value: string,
          onChange: (v: string) => void,
          hint?: string,
        ) => (
          <div className="grid gap-1.5">
            <Label htmlFor={id(field)}>{label}</Label>
            <Input
              id={id(field)}
              className="font-mono text-xs"
              defaultValue={value}
              placeholder={hint}
              onChange={(e) => onChange(e.target.value)}
            />
          </div>
        );
        const variables = (
          field: string,
          label: string,
          value: Record<string, string>,
          onChange: (v: Record<string, string>) => void,
        ) => (
          <div className="grid gap-1.5">
            <Label htmlFor={id(field)}>{label}</Label>
            <Textarea
              id={id(field)}
              className="min-h-20 font-mono text-xs"
              defaultValue={lines(value)}
              placeholder="NAME=value"
              onChange={(e) => onChange(parse(e.target.value))}
            />
          </div>
        );
        return (
          // A service that is removed must not leave its text to the next one.
          <fieldset key={`${props.value.length}-${i}`} className="grid gap-3 rounded-md border p-3">
            <legend className="sr-only">Service {s.name}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {text('name', 'Host name', s.name, (name) => set(i, { name }))}
              {text('image', 'Image', s.image, (image) => set(i, { image }))}
              {text('ready', 'Ready when this succeeds', s.ready.join(' '), (v) =>
                set(i, { ready: words(v) }),
              )}
              {text(
                'user',
                'User and group (numbers)',
                s.user ?? '',
                (v) => set(i, { user: v.trim() || undefined }),
                'as the gates',
              )}
            </div>
            {variables('env', 'Its settings', s.env, (env) => set(i, { env }))}
            {variables('gate-env', 'What the tests get', s.gateEnv, (gateEnv) => set(i, { gateEnv }))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="justify-self-start"
              onClick={() => props.onChange(props.value.filter((_, n) => n !== i))}
            >
              <Trash2 /> Remove {s.name}
            </Button>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-2">
        {Object.entries(PRESETS).map(([name, preset]) => (
          <Button
            key={name}
            type="button"
            variant="outline"
            size="sm"
            disabled={props.value.length >= 5}
            onClick={() => props.onChange([...props.value, preset])}
          >
            Add {name === 'Other' ? 'another service' : name}
          </Button>
        ))}
      </div>
    </section>
  );
}

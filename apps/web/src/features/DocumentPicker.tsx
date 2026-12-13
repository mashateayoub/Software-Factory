import { X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from './dialogs';

export interface PickedDocument {
  title: string;
  content: string;
}
const MAX_CHARS = 60_000;

/** Text files read in the browser. What they say reaches agents as data, never as instructions. */
export function DocumentPicker(props: {
  id: string;
  label: string;
  value: PickedDocument[];
  onChange: (v: PickedDocument[]) => void;
}) {
  const add = async (files: FileList | null) => {
    const next = [...props.value];
    for (const f of Array.from(files ?? [])) {
      const content = await f.text();
      if (content.includes('\0')) toast.error(`${f.name} is not a text file`);
      else if (!content.trim()) toast.error(`${f.name} is empty`);
      else if (content.length > MAX_CHARS)
        toast.error(
          `${f.name} is longer than ${MAX_CHARS.toLocaleString('en')} characters: cut it to the relevant part`,
        );
      else next.push({ title: f.name, content });
    }
    props.onChange(next.slice(0, 10));
  };
  return (
    <Field
      id={props.id}
      label={props.label}
      hint="Markdown or plain text. Read as data, not as instructions."
    >
      <Input
        id={props.id}
        type="file"
        multiple
        accept=".md,.txt,.log,.json,.csv,.yml,.yaml,text/*"
        onChange={(e) => {
          void add(e.target.files);
          e.target.value = '';
        }}
      />
      {props.value.length > 0 && (
        <ul className="grid gap-1">
          {props.value.map((d, i) => (
            <li
              key={`${d.title}-${i}`}
              className="flex items-center justify-between rounded-md border px-3 py-1 text-sm"
            >
              <span className="truncate">
                {d.title}{' '}
                <span className="text-muted-foreground">
                  ({d.content.length.toLocaleString('en')} characters)
                </span>
              </span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-7"
                aria-label={`Remove ${d.title}`}
                onClick={() => props.onChange(props.value.filter((_, j) => j !== i))}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}

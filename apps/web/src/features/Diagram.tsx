import { useEffect, useId, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * A Mermaid diagram. The library is large, so it is loaded only when a diagram is shown. `strict` makes
 * Mermaid escape labels and refuse scripts and links: the names come from an agent.
 */
export function Diagram({ source, label }: { source: string; label: string }) {
  const id = `diagram-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    setSvg(null);
    setFailed(false);
    void import('mermaid')
      .then(async ({ default: mermaid }) => {
        const dark = document.documentElement.classList.contains('dark');
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: dark ? 'dark' : 'neutral',
          suppressErrorRendering: true,
        });
        const { svg } = await mermaid.render(id, source);
        if (current) setSvg(svg);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [id, source]);
  if (failed)
    return (
      <pre aria-label={label} className="overflow-x-auto rounded-md border p-3 font-mono text-xs">
        {source}
      </pre>
    );
  if (!svg) return <Skeleton className="h-40 w-full" />;
  return (
    <div
      role="img"
      aria-label={label}
      className="overflow-x-auto rounded-md border p-4 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

import type { Item } from '@shared/types';
import { useEffect, useState } from 'react';
import { useDarkMode } from '@/hooks/use-dark-mode';
import { Placard } from '../placard';
import { ExhibitFigure, Glass } from './frame';
import { reasonOf, renderDiagram } from './mermaid';

type Drawing =
  | { state: 'drawing' }
  | { state: 'drawn'; svg: string }
  | { state: 'failed'; reason: string };

function SourceText({ source }: { source: string }) {
  return (
    <pre className="max-h-80 overflow-auto whitespace-pre px-4 py-3.5 text-left font-mono text-xs leading-5 [tab-size:2]">
      {source}
    </pre>
  );
}

/** The diagram drawn in the page's colours, redrawn when the theme changes. */
function useDiagram(source: string): Drawing {
  const dark = useDarkMode();
  const [drawing, setDrawing] = useState<Drawing>({ state: 'drawing' });

  useEffect(() => {
    let current = true;
    renderDiagram(source, dark).then(
      (svg) => {
        if (current) setDrawing({ state: 'drawn', svg });
      },
      (error: unknown) => {
        if (current) setDrawing({ state: 'failed', reason: reasonOf(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [source, dark]);
  return drawing;
}

/** The drawing on its card, its source and the reason when it cannot be drawn. */
function DiagramCard({
  source,
  title,
  drawing,
  className,
}: {
  source: string;
  title: string | null;
  drawing: Drawing;
  className?: string;
}) {
  return (
    <Glass className={className ?? 'bg-card'}>
      {drawing.state === 'drawn' ? (
        <div
          className="diagram-svg overflow-auto p-[22px] text-center"
          role="img"
          aria-label={title ?? 'Diagram'}
          // Mermaid's own output, drawn with securityLevel "strict".
          // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitised by Mermaid
          dangerouslySetInnerHTML={{ __html: drawing.svg }}
        />
      ) : drawing.state === 'failed' ? (
        <>
          <SourceText source={source} />
          <p className="border-t px-4 py-2.5 text-muted-foreground text-sm">
            This diagram could not be drawn: {drawing.reason}
          </p>
        </>
      ) : (
        <div className="grid min-h-40 place-items-center p-[22px] text-muted-foreground text-sm">
          Drawing the diagram
        </div>
      )}
    </Glass>
  );
}

/** A diagram at full size, for the viewer. */
export function DiagramView({ item }: { item: Item }) {
  const source = item.body ?? '';
  const drawing = useDiagram(source);
  return (
    <DiagramCard
      source={source}
      title={item.title}
      drawing={drawing}
      className="bg-card text-foreground"
    />
  );
}

/** A diagram from its source alone (a question's attachment), its source when it cannot be drawn. */
export function DiagramDrawing({ source, title }: { source: string; title: string | null }) {
  const drawing = useDiagram(source);
  return <DiagramCard source={source} title={title} drawing={drawing} />;
}

/** A Mermaid diagram in the page's colours; its source and the reason when it cannot be drawn. */
export function DiagramExhibit({ item, hidden }: { item: Item; hidden: boolean }) {
  const source = item.body ?? '';
  const drawing = useDiagram(source);
  return (
    <ExhibitFigure item={item} hidden={hidden}>
      <DiagramCard source={source} title={item.title} drawing={drawing} />
      {drawing.state === 'drawn' && (
        <details className="pt-1.5 text-sm">
          <summary className="w-fit rounded-md px-1 text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
            Source
          </summary>
          <Glass className="mt-1.5 bg-card">
            <SourceText source={source} />
          </Glass>
        </details>
      )}
      <Placard item={item} fine={<span>Diagram</span>} />
    </ExhibitFigure>
  );
}

import { useState, type ReactNode } from 'react';
import type { WidgetConfig } from '@/types/schema';

interface TextWidgetProps {
  widget: WidgetConfig;
  presentMode: boolean;
  onSaveContent: (content: string) => void;
}

/**
 * Renders safe inline markdown (**bold**, *italic*, `code`) as React nodes with zero raw HTML.
 */
function renderInline(line: string, keyPrefix: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`${keyPrefix}_${idx++}`} className="font-semibold text-slate-900 dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={`${keyPrefix}_${idx++}`}
          className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-indigo-600 dark:text-indigo-300"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(
        <em key={`${keyPrefix}_${idx++}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts;
}

export function TextWidget({ widget, presentMode, onSaveContent }: TextWidgetProps) {
  const [editing, setEditing] = useState(false);
  const content = widget.style.textContent ?? '';
  const [draft, setDraft] = useState(content);
  const isSection = widget.style.textVariant === 'section';

  if (isSection) {
    return (
      <div className="h-full px-4 pb-3 flex flex-col justify-center border-l-4 border-indigo-500 ml-3 mr-3 mb-2 rounded-r-xl bg-indigo-500/[0.04]">
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          {renderInline(
            content.split('\n').find((l) => l.trim().length > 0)?.replace(/^#+\s*/, '') ||
              widget.style.subtitle ||
              'Executive summary section',
            'sec'
          )}
        </p>
      </div>
    );
  }

  if (editing && !presentMode) {
    return (
      <div className="h-full px-3.5 pb-3 flex flex-col gap-1.5" onClick={(e) => e.stopPropagation()}>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setEditing(false);
            if (draft !== content) onSaveContent(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setDraft(content);
              setEditing(false);
            }
          }}
          className="flex-1 w-full resize-none rounded-lg border border-indigo-400 bg-slate-50 dark:bg-slate-950 p-2.5 font-mono text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
          autoFocus
        />
        <div className="text-[10px] text-slate-400 flex justify-between">
          <span>Supports # headings, - bullets, **bold**, *italic*, `code`</span>
          <span>Click outside to save</span>
        </div>
      </div>
    );
  }

  const lines = content.split(/\r?\n/);

  return (
    <div
      onDoubleClick={(e) => {
        if (presentMode) return;
        e.stopPropagation();
        setDraft(content);
        setEditing(true);
      }}
      title={presentMode ? undefined : 'Double-click to edit Markdown notes'}
      className="h-full overflow-y-auto px-4 pb-3 space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed cursor-text"
    >
      {lines.map((raw, idx) => {
        const line = raw.trim();
        if (!line) return <div key={idx} className="h-1" />;
        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="text-xs font-bold text-slate-900 dark:text-white pt-1">
              {renderInline(line.slice(4), `h3_${idx}`)}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={idx} className="text-sm font-bold text-slate-900 dark:text-white pt-0.5">
              {renderInline(line.slice(3), `h2_${idx}`)}
            </h3>
          );
        }
        if (line.startsWith('# ')) {
          return (
            <h2 key={idx} className="text-base font-bold text-slate-900 dark:text-white">
              {renderInline(line.slice(2), `h1_${idx}`)}
            </h2>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0" />
              <span>{renderInline(line.slice(2), `li_${idx}`)}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInline(line, `p_${idx}`)}</p>;
      })}
      {!content.trim() && !presentMode && (
        <p className="text-slate-400 italic">Double-click to write notes or takeaways...</p>
      )}
    </div>
  );
}

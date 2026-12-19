/**
 * @file SafeExecutiveMarkdown.tsx
 * Lightweight, XSS-safe Markdown renderer for Chief of Staff executive briefings.
 * Uses pure React nodes only (zero dangerouslySetInnerHTML).
 * Supports ### headings, Markdown tables, bullet/numbered lists, **bold**, and `code`.
 */

import React from 'react';

interface SafeExecutiveMarkdownProps {
  text: string;
  compact?: boolean;
}

function renderInline(line: string, keyPrefix: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const rx = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;
  while ((match = rx.exec(line)) !== null) {
    if (match.index > lastIdx) {
      parts.push(line.slice(lastIdx, match.index));
    }
    const tok = match[0];
    if (tok.startsWith('**') && tok.endsWith('**')) {
      parts.push(
        <strong key={`${keyPrefix}-b-${tokenIdx++}`} className="font-semibold text-slate-900 dark:text-white">
          {tok.slice(2, -2)}
        </strong>
      );
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      parts.push(
        <code
          key={`${keyPrefix}-c-${tokenIdx++}`}
          className="px-1 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[11px] font-mono text-indigo-700 dark:text-indigo-300"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    lastIdx = match.index + tok.length;
  }
  if (lastIdx < line.length) {
    parts.push(line.slice(lastIdx));
  }
  return parts;
}

function isTableSeparator(line: string): boolean {
  const t = line.trim();
  return /^\|?[\s:|-]+\|[\s:|-]*$/.test(t) && t.includes('-');
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(c => c.trim());
}

export function SafeExecutiveMarkdown({ text, compact = false }: SafeExecutiveMarkdownProps) {
  const lines = (text || '').split('\n');
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (trimmed === '') {
      i++;
      continue;
    }

    // Heading (#, ##, ###)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      nodes.push(
        <h4
          key={`h-${blockKey++}`}
          className={`${compact ? 'text-[11px]' : 'text-xs'} font-bold text-slate-900 dark:text-white tracking-tight pt-1.5 border-b border-slate-200/70 dark:border-slate-800 pb-0.5`}
        >
          {renderInline(headingMatch[2], `h-${blockKey}`)}
        </h4>
      );
      i++;
      continue;
    }

    // Markdown table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(lines[i]);
      const sepCells = splitTableRow(lines[i + 1]);
      const aligns = sepCells.map(c => {
        if (c.startsWith(':') && c.endsWith(':')) return 'text-center';
        if (c.endsWith(':')) return 'text-right tabular-nums';
        return 'text-left';
      });
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      nodes.push(
        <div key={`tbl-${blockKey++}`} className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-slate-100/90 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200">
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className={`px-2.5 py-1.5 font-semibold whitespace-nowrap border-b border-slate-200 dark:border-slate-700 ${aligns[hIdx] || 'text-left'}`}>
                    {renderInline(h, `th-${blockKey}-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800/80 odd:bg-white even:bg-slate-50/50 dark:odd:bg-slate-900 dark:even:bg-slate-950/40">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className={`px-2.5 py-1.5 text-slate-700 dark:text-slate-300 align-top ${aligns[cIdx] || 'text-left'}`}>
                      {renderInline(row[cIdx] ?? '', `td-${blockKey}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Bullet list (- or • or *)
    if (/^(?:[-*•])\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^(?:[-*•])\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^(?:[-*•])\s+/, ''));
        i++;
      }
      nodes.push(
        <ul key={`ul-${blockKey++}`} className="list-disc pl-4 space-y-1 text-slate-800 dark:text-slate-200 leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx} className="break-words">{renderInline(item, `li-${blockKey}-${idx}`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list (1. )
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      nodes.push(
        <ol key={`ol-${blockKey++}`} className="list-decimal pl-4 space-y-1 text-slate-800 dark:text-slate-200 leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx} className="break-words">{renderInline(item, `oli-${blockKey}-${idx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (coalesce consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4})\s+/.test(lines[i].trim()) &&
      !/^(?:[-*•])\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    if (paraLines.length > 0) {
      nodes.push(
        <p key={`p-${blockKey++}`} className="whitespace-pre-line break-words text-slate-800 dark:text-slate-200 leading-relaxed">
          {renderInline(paraLines.join('\n'), `p-${blockKey}`)}
        </p>
      );
    }
  }

  return <div className="space-y-2">{nodes}</div>;
}

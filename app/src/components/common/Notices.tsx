// Renders docs/NOTICES.md (licences and source link, BRD Invariant 8 / M-4) with a tiny Markdown subset:
// headings, paragraphs, tables, **bold**, `code`, [links](url) and bare URLs. The text is a build-time import, so About
// works offline and always matches the release it ships in.
import type { ReactNode } from 'react';
import noticesMd from '../../../../docs/NOTICES.md?raw';

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s)|]+)/g;

function inline(text: string, keyPrefix: string): ReactNode[] {
  return text.split(INLINE).filter((p) => p !== '').map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`')) return <code key={key}>{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) return <a key={key} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>;
    if (/^https?:\/\//.test(part)) return <a key={key} href={part} target="_blank" rel="noreferrer">{part}</a>;
    return <span key={key}>{part}</span>;
  });
}

const cells = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

export function Notices({ markdown = noticesMd }: { markdown?: string }) {
  const lines = markdown.split(/\r?\n/);
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { i++; continue; }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) { out.push(h[1]!.length === 1 ? <h2 key={i} className="card-title">{inline(h[2]!, `h${i}`)}</h2> : <h3 key={i} className="section-title">{inline(h[2]!, `h${i}`)}</h3>); i++; continue; }
    if (line.trim().startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('|')) { if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i]!)) rows.push(cells(lines[i]!)); i++; }
      const [head, ...body] = rows;
      out.push(
        <div key={`t${i}`} className="table-scroll">
          <table className="kpis notices-table">
            <thead><tr>{head?.map((c, k) => <th key={k}>{inline(c, `th${i}-${k}`)}</th>)}</tr></thead>
            <tbody>{body.map((r, ri) => <tr key={ri}>{r.map((c, k) => <td key={k}>{inline(c, `td${i}-${ri}-${k}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,3}\s|\|)/.test(lines[i]!.trim())) { para.push(lines[i]!.trim()); i++; }
    out.push(<p key={`p${i}`}>{inline(para.join(' '), `p${i}`)}</p>);
  }
  return <div className="notices" aria-label="Licences and source code">{out}</div>;
}

import { Fragment, useEffect, useId, useState, type ReactNode } from 'react';
import { useUi, termFirstOwner } from '../../ui/stores';
import { GLOSSARY, PHRASES } from './glossary';

/**
 * Chess term with a plain-language explanation. The first time a term appears (per install) the explanation
 * is shown inline; afterwards it is one tap away (§6.2: "explained in plain words on first use").
 */
export function Term({ id, children }: { id: string; children?: ReactNode }) {
  const entry = GLOSSARY[id];
  const owner = useId();
  const seen = useUi((s) => !!s.seenTerms[id]);
  const markSeen = useUi((s) => s.markSeen);
  // First instance rendered for an unseen term owns the inline explanation.
  if (!seen && !termFirstOwner.has(id)) termFirstOwner.set(id, owner);
  const [firstUse] = useState(() => termFirstOwner.get(id) === owner);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (firstUse) markSeen(id); }, [firstUse, id, markSeen]);
  if (!entry) return <>{children}</>;
  const showDef = firstUse || open;
  return (
    <span className="term">
      <button type="button" className="term-word" aria-expanded={showDef} onClick={() => setOpen((o) => !o)} title={entry.plain}>
        {children ?? entry.word}
      </button>
      {showDef && <span className="term-def" role="note"> ({entry.plain})</span>}
    </span>
  );
}

/** Wraps known glossary phrases inside template text with <Term>. */
export function explainTerms(text: string): ReactNode {
  const lower = text.toLowerCase();
  const out: ReactNode[] = [];
  let i = 0;
  let plain = '';
  let key = 0;
  while (i < text.length) {
    const atWordStart = i === 0 || !/[a-z0-9]/i.test(text[i - 1]!);
    const hit = atWordStart ? PHRASES.find(([p]) => lower.startsWith(p, i) && !/[a-z0-9]/i.test(text[i + p.length] ?? ' ')) : undefined;
    if (hit) {
      if (plain) { out.push(<Fragment key={key++}>{plain}</Fragment>); plain = ''; }
      out.push(<Term key={key++} id={hit[1]}>{text.slice(i, i + hit[0].length)}</Term>);
      i += hit[0].length;
    } else { plain += text[i]; i++; }
  }
  if (plain) out.push(<Fragment key={key++}>{plain}</Fragment>);
  return out;
}

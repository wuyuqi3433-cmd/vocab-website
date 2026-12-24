import React from 'react';
import { isExWordMatch } from '../lib/format';
import { useApp } from '../context/AppContext';

export default function ClickableSentence({ sentence, highlightWord }) {
  const { openWordPopover } = useApp();
  const hw = String(highlightWord || '').toLowerCase().trim();
  const parts = String(sentence || '').match(/[A-Za-z]+(?:'[A-Za-z]+)?|[^A-Za-z]+/g) || [];

  return (
    <>
      {parts.map((part, idx) => {
        if (/^[A-Za-z]/.test(part)) {
          const low = part.toLowerCase();
          const hl = isExWordMatch(low, hw) ? ' ex-hl' : '';
          return (
            <span
              key={idx}
              className={`ex-word${hl}`}
              data-ex-word={low}
              role="button"
              tabIndex={0}
              onClick={(e) => {
                const sel = window.getSelection ? String(window.getSelection()).trim() : '';
                if (sel) return;
                e.preventDefault();
                e.stopPropagation();
                openWordPopover(e.currentTarget, low);
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                e.stopPropagation();
                openWordPopover(e.currentTarget, low);
              }}
            >
              {part}
            </span>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </>
  );
}

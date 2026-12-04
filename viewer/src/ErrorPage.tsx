import { useEffect, useState } from 'react';

/**
 * The Error page's panel: a big box to paste a stack trace into (with an example to try), and once there is one, a slim bar that says
 * what was understood. The row of steps itself is drawn on the canvas below.
 */
export function ErrorPanel({
  text,
  headline,
  detail,
  hint,
  canExample,
  onText,
  onExample,
  onClear,
}: {
  text: string;
  headline?: string;
  detail?: string;
  hint?: string;
  canExample: boolean;
  onText: (t: string) => void;
  onExample: () => void;
  onClear: () => void;
}) {
  const [draft, setDraft] = useState(text);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    setDraft(text);
    if (!text) setEditing(false);
  }, [text]);
  const understood = !!headline && !hint;
  const showBox = !text || editing || !understood;

  if (!showBox)
    return (
      <div className="err-bar" role="status">
        <span className="e">🧯</span>
        <span className="msg">
          <b>{headline}</b>
          {detail && <small>{detail}</small>}
        </span>
        <button className="chip-link" onClick={() => setEditing(true)}>
          Edit
        </button>
        <button className="chip-link" onClick={onClear}>
          Clear
        </button>
      </div>
    );
  return (
    <div className="err-card">
      <h3>🧯 Where did it go wrong?</h3>
      <p>
        Paste an error's stack trace (Python, Node, Firefox or Go). CodeMap finds the steps that are in your code and
        shows where it failed.
      </p>
      <textarea
        autoFocus
        value={draft}
        rows={9}
        spellCheck={false}
        aria-label="Stack trace"
        placeholder={'Traceback (most recent call last):\n  File "app/main.py", line 12, in run\n    …'}
        onChange={(e) => setDraft(e.target.value)}
        onPaste={(e) => {
          const t = e.clipboardData.getData('text');
          if (t.includes('\n')) {
            e.preventDefault();
            setDraft(t);
            onText(t);
            setEditing(false);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            onText(draft);
            setEditing(false);
          }
        }}
      />
      {text && hint && <div className="err-hint">{hint}</div>}
      {draft.trim() && !text && !draft.includes('\n') && (
        <div className="err-hint">A trace has several lines: paste the whole thing.</div>
      )}
      <div className="err-btns">
        <button
          className="tool err-go"
          disabled={!draft.trim()}
          onClick={() => {
            onText(draft);
            setEditing(false);
          }}
        >
          Show where it went wrong
        </button>
        {canExample && (
          <button className="tool err-example" onClick={onExample}>
            Try an example
          </button>
        )}
        {text && (
          <button className="tool" onClick={onClear}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
}

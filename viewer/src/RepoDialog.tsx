import { useCallback, useEffect, useRef, useState } from 'react';
import gitImg from './icons-img/git.png';

interface Recent {
  pr?: { kind: 'pull' | 'merge'; number: number };
  key: string;
  url: string;
  display: string;
  name: string;
  ref?: string;
  subdir?: string;
  commit: string;
  fetchedAt: string;
  files: number;
  sizeBytes: number;
}
interface Job {
  id: string;
  status: 'running' | 'ready' | 'error';
  phase: string;
  pct?: number;
  message: string;
  name?: string;
  url?: string;
}

/** The link that opens a saved pull / merge request again. */
const prLink = (r: Recent) =>
  !r.pr
    ? r.url
    : r.url.startsWith('file:')
      ? `${r.url}#${r.pr.kind}/${r.pr.number}`
      : `${r.url}${r.pr.kind === 'pull' ? '/pull/' : '/-/merge_requests/'}${r.pr.number}`;
const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 90
    ? 'just now'
    : s < 5400
      ? `${Math.round(s / 60)} min ago`
      : s < 129600
        ? `${Math.round(s / 3600)} h ago`
        : `${Math.round(s / 86400)} days ago`;
};
const mb = (b: number) =>
  b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0)} MB`;

/** 📂 Open: a repository by link. Downloaded with plain git (nothing from it is run) and shown by its own CodeMap process; you click "Open →" to go there. */
export function RepoDialog({ initialUrl, onClose }: { initialUrl?: string; onClose: () => void }) {
  const [url, setUrl] = useState(initialUrl ?? '');
  const [ref, setRef] = useState(''),
    [subdir, setSubdir] = useState('');
  const [more, setMore] = useState(false);
  const [job, setJob] = useState<Job>();
  const [err, setErr] = useState<string>();
  const [recent, setRecent] = useState<Recent[]>([]);
  const [total, setTotal] = useState(0);
  const token = useRef<string>('');
  const tokenReady = useRef<Promise<void>>(Promise.resolve()); // the session token is fetched when the dialog opens; a request waits for it

  const loadRecent = useCallback(() => {
    fetch('/repos')
      .then((r) => r.json())
      .then((j) => {
        setRecent(j.repos ?? []);
        setTotal(j.totalBytes ?? 0);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    tokenReady.current = fetch('/repo')
      .then((r) => r.json())
      .then((j) => {
        token.current = j.token ?? '';
      })
      .catch(() => {});
    loadRecent();
  }, [loadRecent]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    }; // (also from the link field: that is where the focus is)
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const call = async (path: string, method: string, body?: unknown) => {
    await tokenReady.current; // (pressing Open the moment the dialog appears used to send no token: "missing or wrong session token")
    return fetch(path, {
      method,
      headers: { 'content-type': 'application/json', 'x-codemap-token': token.current },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };

  const start = useCallback(async (link: string, r?: string, s?: string) => {
    setErr(undefined);
    setJob(undefined);
    const res = await call('/repos/open', 'POST', { url: link, ref: r || undefined, subdir: s || undefined });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr(j.error ?? `Something went wrong (HTTP ${res.status}).`);
      return;
    }
    setJob({ id: j.id, status: 'running', phase: 'downloading', message: 'Starting…' });
  }, []);
  // follow the job until it is ready or has failed
  useEffect(() => {
    if (!job || job.status !== 'running') return;
    const t = setInterval(async () => {
      try {
        const j = (await (await fetch(`/repos/job/${job.id}`)).json()) as Job;
        setJob(j);
        if (j.status !== 'running') {
          clearInterval(t);
          loadRecent();
        }
      } catch {
        /* try again */
      }
    }, 600);
    return () => clearInterval(t);
  }, [job, loadRecent]);
  useEffect(() => {
    if (initialUrl) void start(initialUrl);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const busy = job?.status === 'running';
  const remove = async (key: string) => {
    await call(`/repos/${key}`, 'DELETE');
    loadRecent();
  };
  const clear = async () => {
    await call('/repos/clear', 'POST', {});
    loadRecent();
  };

  return (
    <aside className="start repo-dialog" aria-label="Link a repo">
      <button className="start-x" onClick={onClose} title="Close (Esc)">
        ✕
      </button>
      <h2 className="dock-h">
        <img src={gitImg} alt="" />
        Link a repo
      </h2>
      <p className="lead">
        <span>Link a repository from GitHub, GitLab, Forgejo… any git host really.</span>
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (url.trim() && !busy) void start(url, ref.trim(), subdir.trim());
        }}
      >
        <input
          className="repo-url"
          autoFocus
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://github.com/owner/repo   or   git@host:owner/repo.git"
          spellCheck={false}
          aria-label="Repository link"
        />
        <button type="button" className="linklike repo-more" onClick={() => setMore((m) => !m)}>
          {more ? '− fewer options' : '+ a branch, tag or folder'}
        </button>
        {more && (
          <div className="repo-extra">
            <input
              value={ref}
              onChange={(e) => setRef(e.target.value)}
              placeholder="branch, tag or commit (optional)"
              aria-label="Branch, tag or commit"
              spellCheck={false}
            />
            <input
              value={subdir}
              onChange={(e) => setSubdir(e.target.value)}
              placeholder="folder of the repository (optional)"
              aria-label="Folder"
              spellCheck={false}
            />
          </div>
        )}
        <div className="repo-btns">
          <button className="tool repo-go" type="submit" disabled={!url.trim() || busy}>
            Open
          </button>
        </div>
      </form>
      {err && (
        <div className="ai-err" role="alert">
          {err}
        </div>
      )}
      {job && (
        <div className={`repo-job ${job.status}`} role="status">
          {job.status === 'running' && (
            <>
              <span className="bar">
                <i
                  style={{
                    width: `${job.pct ?? (job.phase === 'extracting' ? 85 : job.phase === 'starting' ? 95 : 3)}%`,
                  }}
                />
              </span>
              <span>{job.message}</span>
            </>
          )}
          {job.status === 'ready' && (
            <>
              <span>✅ {job.message}</span>
              <a className="tool repo-open" href={job.url} target="_blank" rel="noreferrer">
                Open →
              </a>
            </>
          )}
          {job.status === 'error' && (
            <span className="ai-err" role="alert">
              {job.message}
            </span>
          )}
        </div>
      )}
      {recent.length > 0 && (
        <>
          <h3>
            Recent <small>({mb(total)} on disk)</small>
          </h3>
          <ul className="repo-recent">
            {recent.map((r) => (
              <li key={r.key}>
                <button
                  className="repo-pick"
                  disabled={busy}
                  onClick={() => void start(prLink(r), r.ref, r.subdir)}
                  title={`Open ${r.display} again (fetches the latest first)`}
                >
                  <b>{r.display}</b>
                  {r.pr && (
                    <span>
                      {' '}
                      · {r.pr.kind === 'pull' ? 'PR #' : 'MR !'}
                      {r.pr.number}
                    </span>
                  )}
                  {r.ref && <span> @ {r.ref}</span>}
                  {r.subdir && <span> / {r.subdir}</span>}
                  <small>
                    {r.files} files · {mb(r.sizeBytes)} · fetched {ago(r.fetchedAt)}
                  </small>
                </button>
                <button className="linklike" onClick={() => void remove(r.key)} title="Remove the downloaded copy">
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <button className="linklike" onClick={() => void clear()}>
            Clear all downloaded repositories
          </button>
        </>
      )}
      <details className="chg-notebox">
        <summary>Note</summary>
        <p className="chg-note">
          CodeMap downloads it with git, <b>runs nothing from it</b>, and opens it in its own tab. Only https and ssh
          links. Private repository? Your own git sign-in is used: if <code>git clone</code> works in your terminal,
          this works.
        </p>
      </details>
    </aside>
  );
}

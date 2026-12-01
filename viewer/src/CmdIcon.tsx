import aiImg from './icons-img/ai.png';
import diffImg from './icons-img/diff.png';
import gitImg from './icons-img/git.png';

/** One small picture for each command / panel, so the Welcome box and the search menu agree with the buttons. */
const EMOJI: Record<string, string> = { blast: '💥', dead: '🪦', missing: '🕳️', path: '🛤️', error: '🚨' };
const IMG: Record<string, string> = { ai: aiImg, diff: diffImg, git: gitImg };

export const CmdIcon = ({ word }: { word: string }) => IMG[word]
  ? <img className="cmd-img" src={IMG[word]} alt="" />
  : <>{EMOJI[word] ?? '⌨'}</>;

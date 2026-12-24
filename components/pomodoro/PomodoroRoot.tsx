'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { getCalendarWeekAction } from '@/app/actions/calweek';
import { logPomodoroSegmentAction } from '@/app/actions/pomodoro';
import { PomoSync, type Api, type Doc } from '@/lib/pomodoro-sync';
import { advance, plannedEnd, runStart, planDuration, breakNow, settle, celebrationFor, clock, elapsedMs, extendBreak, extendWork, pause, phaseMs, planConfig, remainingMs, resume, segmentOf, type SettleStep, startRun, stepOf, type Celebration as CelebrationKind, type CelebrationMode, type PomoConfig, type PomoStep, type PomoTimer, type Segment } from '@/lib/domain/pomodoro-math';
import { istDate, istParts } from '@/lib/time';
import { weekStart } from '@/lib/domain/lifecal-math';
import type { WeekBlock } from '@/lib/domain/calweek';
import { FocusDay } from './FocusDay';
import { Celebration } from './Celebration';
import { END_SOUNDS, playBreak, playEnd, playStart, type SoundId } from '@/lib/pomodoro-sounds';

const LS_TIMER = 'lifeos:pomo:timer2', LS_UI = 'lifeos:pomo:ui', LS_CFG = 'lifeos:pomo:cfg', LS_LOGGED = 'lifeos:pomo:logged';
const DEFAULT_CFG: PomoConfig = { workMin: 25, breakMin: 5, repeats: null };
const PRESETS: [number, number][] = [[15, 3], [25, 5], [50, 10], [90, 20]];

/** The shared timer over plain requests; each one also yields a clock reading for working out the server's time. */
function browserApi(): Api {
  const call = async (init?: RequestInit) => {
    const sentAt = Date.now(), p0 = performance.now();
    try {
      const res = await fetch('/api/pomodoro/run', { cache: 'no-store', ...init });
      const j = (await res.json()) as { ok?: boolean; timer?: PomoTimer | null; ver?: number; op?: string | null; received?: number; sent?: number };
      const rtt = performance.now() - p0;
      if (typeof j.received !== 'number' || typeof j.sent !== 'number') return null;
      return { j, sample: { sentAt, rtt, netRtt: rtt - (j.sent - j.received), serverMid: (j.received + j.sent) / 2 } };
    } catch { return null; }
  };
  return {
    async get() {
      const r = await call();
      if (!r || r.j.ok === false || typeof r.j.ver !== 'number') return null;
      return { doc: { timer: r.j.timer ?? null, ver: r.j.ver, op: r.j.op ?? null }, sample: r.sample };
    },
    async save(timer, baseVer, op) {
      const r = await call({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ timer, baseVer, op }) });
      if (!r || (r.j as { ok?: boolean }).ok === undefined) return null;
      const j = r.j as unknown as { ok: boolean; ver?: number; doc?: Doc };
      return j.ok ? { ok: true as const, ver: j.ver ?? 0, sample: r.sample } : j.doc ? { ok: false as const, doc: j.doc, sample: r.sample } : null;
    },
  };
}

type View = 'mini' | 'card' | 'full';
type Current = { title: string; sub: string | null };

/** "6:20 pm" in India time. */
const tm = (ms: number) => new Date(ms).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
/** "2 h 50 min" */
const dur = (ms: number) => { const m = Math.round(ms / 60_000); return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`; };

const minutesOf = (iso: string) => { const p = istParts(new Date(iso)); return p.hour * 60 + p.minute; };
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** What the calendar says you should be doing right now: a task first, then a habit, then an event; otherwise what is next. */
function pickCurrent(blocks: WeekBlock[], now: number): Current {
  const today = istDate(new Date(now));
  const mine = blocks.filter((b) => istParts(new Date(b.start)).date === today && !b.done);
  const order = { task: 0, habit: 1, event: 2 } as const;
  const on = mine.filter((b) => Date.parse(b.start) <= now && Date.parse(b.end) > now).sort((a, b) => order[a.kind] - order[b.kind]);
  if (on[0]) return { title: `${on[0].habit?.emoji ? `${on[0].habit.emoji} ` : ''}${on[0].title}`, sub: `${hm(minutesOf(on[0].start))}–${hm(minutesOf(on[0].end))} on your calendar` };
  const next = mine.filter((b) => Date.parse(b.start) > now).sort((a, b) => a.start.localeCompare(b.start))[0];
  return next ? { title: 'Focus time', sub: `Next on your calendar: ${next.title} at ${hm(minutesOf(next.start))}` } : { title: 'Focus time', sub: 'Nothing scheduled right now' };
}

const PHASE = { work: { name: 'Focus' }, break: { name: 'Break' } } as const;

/** Muted by default; each theme has a look for focus and a calmer one for breaks. `ink` is the colour of the play button. */
type Look = { bg: string; accent: string; ink: string };
const THEMES: Record<string, { name: string; work: Look; break: Look }> = {
  dusk: { name: 'Dusk', work: { bg: 'linear-gradient(135deg,#2f5c61,#1f4146)', accent: '#8be0cc', ink: '#2f5c61' }, break: { bg: 'linear-gradient(135deg,#3f4468,#2a2d48)', accent: '#f4a99b', ink: '#3f4468' } },
  forest: { name: 'Forest', work: { bg: 'linear-gradient(135deg,#355a6b,#233e4b)', accent: '#9ad4ea', ink: '#355a6b' }, break: { bg: 'linear-gradient(135deg,#34523f,#1f3328)', accent: '#a8d8b0', ink: '#34523f' } },
  ember: { name: 'Ember', work: { bg: 'linear-gradient(135deg,#365a5e,#223e42)', accent: '#9fe0d0', ink: '#365a5e' }, break: { bg: 'linear-gradient(135deg,#6a4036,#3d2521)', accent: '#f2b08c', ink: '#6a4036' } },
  ocean: { name: 'Ocean', work: { bg: 'linear-gradient(135deg,#2f625e,#1d3f3c)', accent: '#98e0cf', ink: '#2f625e' }, break: { bg: 'linear-gradient(135deg,#2a4f78,#17304b)', accent: '#86c9f2', ink: '#2a4f78' } },
  orchid: { name: 'Orchid', work: { bg: 'linear-gradient(135deg,#325d5c,#213f3e)', accent: '#9ee0d4', ink: '#325d5c' }, break: { bg: 'linear-gradient(135deg,#54426e,#33264b)', accent: '#dcb0f2', ink: '#54426e' } },
  mono: { name: 'Mono', work: { bg: 'linear-gradient(135deg,#27312f,#161c1b)', accent: '#a7f3d0', ink: '#27312f' }, break: { bg: 'linear-gradient(135deg,#2c2c30,#18181b)', accent: '#e4e4e7', ink: '#2c2c30' } },
  bright: { name: 'Bright', work: { bg: 'linear-gradient(135deg,#10b981,#14b8a6,#06b6d4)', accent: '#fff', ink: '#0d9488' }, break: { bg: 'linear-gradient(135deg,#f43f5e,#f97316,#f59e0b)', accent: '#fff', ink: '#f43f5e' } },
};
const PAUSED: Look = { bg: 'linear-gradient(135deg,#5b6472,#3a414d)', accent: '#e2e8f0', ink: '#4b5563' };
type Prefs = { theme: string; cover: string; sound: SoundId; celebrate: CelebrationMode };
const DEFAULT_PREFS: Prefs = { theme: 'dusk', cover: '', sound: 'nudge', celebrate: 'random' };

/** The line shown over a celebration. */
const LINES: Record<'funny' | 'productive' | 'motivate' | 'rocket', string[]> = {
  funny: ['Brain 1, procrastination 0 🧠', 'You absolute legend 😎', 'Even your coffee is impressed ☕', 'Look at you, being all productive 🕺'],
  productive: ['Session logged. Future you says thanks ✅', 'One more off the list 🎯', 'Deep work: done 🏆', 'That is how things get finished 📈'],
  motivate: ['Small steps, big results.', 'Discipline beats motivation.', 'You showed up. That is the win.', 'Keep going, you are on a roll 🔥'],
  rocket: ['To the moon! 🚀', 'Houston, we have focus 🚀', 'Focus levels: lunar 🌙'],
};
const LS_PREFS = 'lifeos:pomo:prefs';
const pick = <T,>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];
/** The card and full-screen background: the theme's gradient, or the chosen cover image under a dark veil. */
const surface = (look: Look, cover: string): React.CSSProperties =>
  cover ? { background: `linear-gradient(180deg, rgba(0,0,0,0.30), rgba(0,0,0,0.68)), url("${cover.replace(/"/g, '')}") center / cover` } : { background: look.bg };

function Ring({ size, stroke, pct, color, children }: { size: number; stroke: number; pct: number; color: string; children?: React.ReactNode }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, pct)))} style={{ transition: 'stroke-dashoffset 0.3s linear' }} />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}

const Icon = {
  clock: <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M9 2h6M12 2v3" /></svg>,
  pause: <svg viewBox="0 0 24 24" className="size-6" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>,
  play: <svg viewBox="0 0 24 24" className="size-6" fill="currentColor"><path d="M8 5.5v13l11-6.5z" /></svg>,
  skip: <svg viewBox="0 0 24 24" className="size-5" fill="currentColor"><path d="M5 5.5v13l9-6.5zM16 5h3v14h-3z" /></svg>,
  stop: <svg viewBox="0 0 24 24" className="size-5" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>,
  expand: <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>,
  shrink: <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" /></svg>,
  down: <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>,
  palette: <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3a9 9 0 100 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.3-.9-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 004-4c0-4.4-4-8-9-8z" /><circle cx="7.5" cy="11" r="1" fill="currentColor" /><circle cx="10" cy="7" r="1" fill="currentColor" /><circle cx="15" cy="7" r="1" fill="currentColor" /></svg>,
  close: <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>,
};

/** The Pomodoro timer: an icon on every screen that becomes a running timer, a card and a full-screen focus view. */
export function PomodoroRoot() {
  const [timer, setTimer] = useState<PomoTimer | null>(null);
  const [view, setView] = useState<View>('mini');
  const [hidden, setHidden] = useState(false);
  const [setup, setSetup] = useState(false);
  const [cfg, setCfg] = useState<PomoConfig>(DEFAULT_CFG);
  const [chatOpen, setChatOpen] = useState(false);
  const [prefs, setPrefsState] = useState<Prefs>(DEFAULT_PREFS);
  const [party, setParty] = useState<{ kind: CelebrationKind; key: number; text: string | null } | null>(null);
  const clearParty = useCallback(() => setParty(null), []);
  const setPrefs = (p: Prefs) => { setPrefsState(p); try { localStorage.setItem(LS_PREFS, JSON.stringify(p)); } catch {} };
  const [now, setNow] = useState(() => Date.now());
  const [current, setCurrent] = useState<Current>({ title: 'Focus time', sub: null });
  const [statsKey, setStatsKey] = useState(0);
  const [ready, setReady] = useState(false);
  const idleTicks = useRef(0);
  const engineRef = useRef<PomoSync | null>(null);
  if (!engineRef.current) engineRef.current = new PomoSync(browserApi());
  const sync = engineRef.current;
  const currentRef = useRef(current);
  const audio = useRef<AudioContext | null>(null);
  const baseTitle = useRef<string | null>(null);
  currentRef.current = current;

  // restore from this browser; the server's timer is then fetched at once and wins if it is newer
  const seenRun = useRef<string | null>(null);
  useEffect(() => {
    sync.hooks = {
      change: (t, source) => {
        setTimer(t);
        setNow(sync.now());
        if (source === 'remote' && t && t.runId !== seenRun.current) setHidden(false); // a timer started elsewhere shows up here too
        seenRun.current = t?.runId ?? null;
      },
      persist: (st) => { try { localStorage.setItem(LS_TIMER, JSON.stringify(st)); } catch {} },
    };
    try {
      const raw = localStorage.getItem(LS_TIMER);
      if (raw) {
        const v = JSON.parse(raw) as { timer?: PomoTimer | null; ver?: number; dirty?: boolean };
        if (typeof v.ver === 'number') { sync.hydrate(v.timer ?? null, v.ver, !!v.dirty); setTimer(v.timer ?? null); seenRun.current = v.timer?.runId ?? null; }
      }
      const ui = JSON.parse(localStorage.getItem(LS_UI) ?? '{}') as { hidden?: boolean; view?: View };
      if (ui.hidden) setHidden(true);
      if (ui.view) setView(ui.view);
      const c = JSON.parse(localStorage.getItem(LS_CFG) ?? 'null') as PomoConfig | null;
      if (c && c.workMin > 0) setCfg(c);
      const pr = JSON.parse(localStorage.getItem(LS_PREFS) ?? 'null') as Prefs | null;
      if (pr && THEMES[pr.theme]) setPrefsState({ theme: pr.theme, cover: typeof pr.cover === 'string' ? pr.cover : '', sound: END_SOUNDS.some((x) => x.id === pr.sound) ? pr.sound   : 'nudge', celebrate: pr.celebrate === 'sparkle' || pr.celebrate === 'off' ? pr.celebrate : 'random' });
    } catch {}
    setReady(true);
    // another tab of this app saved something: look at the server rather than trust a copy
    const onStorage = (e: StorageEvent) => { if (e.key === LS_TIMER) void sync.sync(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [sync]);
  // stay in step with the other devices
  useEffect(() => {
    if (!ready) return;
    void sync.sync();
    // quick while a timer is live (another device may pause it), lazy while idle: each check is a request
    const id = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const t = sync.timer;
      idleTicks.current = t && t.status !== 'done' ? 0 : idleTicks.current + 1;
      if (t && t.status !== 'done' || idleTicks.current % 6 === 0) void sync.sync();
    }, 5000);
    const wake = () => { if (document.visibilityState === 'visible') void sync.sync(); };
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(id); window.removeEventListener('focus', wake); window.removeEventListener('online', wake); document.removeEventListener('visibilitychange', wake); };
  }, [ready, sync]);
  useEffect(() => { if (ready) try { localStorage.setItem(LS_UI, JSON.stringify({ hidden, view })); } catch {} }, [hidden, view, ready]);

  // other parts of the app (menu entries) can show, hide or open the timer
  useEffect(() => {
    const h = (e: Event) => {
      const a = (e as CustomEvent<string>).detail;
      if (a === 'hide') setHidden(true);
      else { setHidden(false); if (a === 'open' && !sync.timer) setSetup(true); }
    };
    window.addEventListener('lifeos:pomodoro', h);
    return () => window.removeEventListener('lifeos:pomodoro', h);
  }, [sync]);

  // on desktop the chat docks on the right: the timer steps left of it while it is open
  useEffect(() => {
    setChatOpen(!!(window as unknown as { __lifeosChatOpen?: boolean }).__lifeosChatOpen);
    const h = (e: Event) => setChatOpen(!!(e as CustomEvent<{ open: boolean }>).detail?.open);
    window.addEventListener('lifeos:chat:state', h);
    return () => window.removeEventListener('lifeos:chat:state', h);
  }, []);

  // what the calendar says you should be doing: refreshed while the timer is on screen
  const active = !!timer && timer.status !== 'done';
  const watch = !hidden && (active || setup || view === 'full');
  useEffect(() => {
    if (!watch) return;
    let stop = false;
    const load = async () => {
      const r = await getCalendarWeekAction(weekStart(istDate()));
      if (!stop && r.ok) setCurrent(pickCurrent(r.data.blocks, Date.now()));
    };
    void load();
    const id = setInterval(load, 60_000);
    return () => { stop = true; clearInterval(id); };
  }, [watch]);

  const log = useCallback((seg: Segment) => {
    if (seg.actual_sec < 5 && !seg.completed) return; // an accidental tap is not a session
    const key = `${seg.run_id}:${seg.started_at}:${seg.kind}`;
    try { if (localStorage.getItem(LS_LOGGED) === key) return; localStorage.setItem(LS_LOGGED, key); } catch {}
    void logPomodoroSegmentAction(seg).then((r) => { if (!r.ok) toast.error(r.error); else setStatsKey((k) => k + 1); });
  }, []);

  const ctxFor = useCallback((): AudioContext | null => {
    try { audio.current = audio.current ?? new AudioContext(); void audio.current.resume(); return audio.current; } catch { return null; }
  }, []);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  /** A sound for whatever just began: the last session's end, a break starting, or focus starting again. */
  const cue = useCallback((next: PomoTimer) => {
    const c = ctxFor();
    if (!c) return;
    if (next.status === 'done') playEnd(c, prefsRef.current.sound);
    else if (next.phase === 'break') playBreak(c);
    else playStart(c);
  }, [ctxFor]);

  const announce = useCallback((t: PomoTimer) => {
    const text = t.status === 'done' ? 'All sessions done. Great work!' : t.phase === 'break' ? 'Focus session done. Take a break.' : 'Break over. Back to focus.';
    cue(t);
    try { navigator.vibrate?.([200, 100, 200]); } catch {}
    toast(text);
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification('LifeOS Pomodoro', { body: text }); } catch {}
  }, [cue]);

  /** Close every phase that has run out: worked out from the timestamps, so every device reaches the same result. */
  const settleNow = useCallback(() => {
    let steps: SettleStep[] = [];
    sync.apply({
      guard: 'none',
      run: (t, n) => {
        if (!t || t.status !== 'running') return null;
        const s = settle(t, n, currentRef.current.title);
        steps = s.steps;
        return s.steps.length ? { timer: s.timer, effects: s.steps.map((st) => () => log(st.segment)) } : null;
      },
      onLocal: () => {
        const last = steps[steps.length - 1];
        if (!last) return;
        if (last.away) { toast('The timer finished while you were away.'); return; }
        announce(last.next);
        const f = [...steps].reverse().find((st) => st.finished.phase === 'work');
        const kind = f ? celebrationFor(f.finished, f.next, Math.random, prefsRef.current.celebrate) : null;
        if (f && kind) {
          const sessions = (f.finished.doneWork ?? 0) + 1;
          const text = kind === 'sparkle' ? null
            : kind === 'mega' ? (f.finished.cfg.repeats ? `All ${f.finished.cfg.repeats} sessions done! 🎉` : `${sessions} sessions in a row! 🎉`)
            : pick(LINES[kind]);
          setParty({ kind, key: Date.now(), text });
        }
      },
    });
  }, [sync, log, announce]);

  // the clock: every tick reads the timestamps, so a sleeping tab cannot drift
  useEffect(() => {
    if (!timer || timer.status !== 'running') return;
    let checking = false;
    const id = setInterval(() => {
      const t = sync.timer, n = sync.now();
      setNow(n);
      if (!t || t.status !== 'running' || remainingMs(t, n) > 0 || checking) return;
      checking = true;
      // another device may have paused or changed the timer while this one was in the background: look before ending the phase
      void sync.sync().catch(() => false).finally(() => { checking = false; }).then(settleNow);
    }, 250);
    return () => clearInterval(id);
  }, [timer?.status, timer?.phaseStartedAt, timer?.runId, sync, settleNow]); // eslint-disable-line react-hooks/exhaustive-deps

  // the tab title shows the time, so it can be glanced at from another tab
  useEffect(() => {
    if (timer && timer.status !== 'done') {
      if (baseTitle.current === null) baseTitle.current = document.title;
      document.title = `${clock(remainingMs(timer, now))} · ${PHASE[timer.phase].name}${timer.status === 'paused' ? ' (paused)' : ''}`;
    } else if (baseTitle.current !== null) { document.title = baseTitle.current; baseTitle.current = null; }
  }, [timer, now]);

  // keep the screen awake in the full-screen view
  useEffect(() => {
    if (view !== 'full' || !active) return;
    let lock: { release: () => Promise<void> } | null = null;
    (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => undefined);
    return () => { void lock?.release().catch(() => undefined); };
  }, [view, active]);
  useEffect(() => {
    if (view !== 'full') return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setView('card'); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [view]);

  function start(c: PomoConfig) {
    setCfg(c);
    try { localStorage.setItem(LS_CFG, JSON.stringify(c)); } catch {}
    { const c = ctxFor(); if (c) playStart(c); }
    try { if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission(); } catch {}
    const runId = crypto.randomUUID(), label = currentRef.current.title;
    sync.apply({ guard: 'none', run: (_t, n) => ({ timer: startRun(c, n, runId, label) }) });
    setSetup(false);
    setView('card');
    setHidden(false);
  }
  const togglePause = () => {
    const t = sync.timer;
    if (!t || t.status === 'done') return;
    const wantPause = t.status === 'running';
    sync.apply({ guard: 'run', run: (cur, n) => (cur && cur.status !== 'done' ? { timer: wantPause ? pause(cur, n) : resume(cur, n) } : null) });
  };
  const skip = () => {
    const t = sync.timer;
    if (!t || t.status === 'done') return;
    let next: PomoTimer | null = null;
    sync.apply({
      guard: 'phase',
      run: (cur, n) => {
        if (!cur || cur.status === 'done') return null;
        const r = advance(cur, n, cur.phase === 'work' ? 'Break' : currentRef.current.title, false);
        next = { ...r.next, label: r.next.phase === 'work' ? currentRef.current.title : 'Break' };
        return { timer: next, effects: [() => log(r.segment)] };
      },
      onLocal: () => { if (next) cue(next); },
    });
  };
  /** Rest now for `min` minutes, then come back to the same session. */
  const takeBreak = (min: number) => {
    let next: PomoTimer | null = null;
    sync.apply({
      guard: 'phase',
      run: (cur, n) => {
        const r = cur ? breakNow(cur, n, min) : null;
        if (!r) return null;
        next = r.next;
        return { timer: r.next, effects: [() => log(r.segment)] };
      },
      onLocal: () => { if (next) cue(next); },
    });
  };
  const extend = (min: number) => { sync.apply({ guard: 'phase', run: (cur) => (cur ? { timer: extendBreak(cur, min) } : null) }); };
  const extendFocus = (min: number) => { sync.apply({ guard: 'phase', run: (cur) => (cur ? { timer: extendWork(cur, min) } : null) }); };
  const closeRun = () => { sync.apply({ guard: 'run', run: () => ({ timer: null }) }); };
  const stop = () => {
    sync.apply({
      guard: 'run',
      run: (cur, n) => (cur ? { timer: null, effects: cur.status !== 'done' ? [() => log(segmentOf(cur, n, false))] : [] } : null),
    });
    setView('mini');
  };

  const mem = useMemo(() => {
    if (!timer) return null;
    const total = phaseMs(timer), left = remainingMs(timer, now);
    const th = THEMES[prefs.theme] ?? THEMES.dusk;
    return { left, pct: total ? 1 - left / total : 0, c: timer.status === 'paused' ? PAUSED : th[timer.phase], elapsed: elapsedMs(timer, now) };
  }, [timer, now, prefs.theme]);

  if (!ready) return null;
  const done = timer?.status === 'done';
  const paused = timer?.status === 'paused';
  const heading = timer?.phase === 'break' ? 'Take a breather' : current.title;
  const stepText = timer?.cfg.plan?.length ? ` · ${stepOf(timer).workMin}/${stepOf(timer).breakMin}` : '';
  const sessionText = timer ? (timer.phase === 'work' ? `Focus ${timer.cycle}${timer.cfg.repeats ? ` of ${timer.cfg.repeats}` : ''}${stepText}` : timer.inserted ? 'Break (taken early)' : `Break after session ${timer.cycle}${stepText}`) : '';
  const nextText = timer?.cfg.plan?.length && timer.cycle < timer.cfg.plan.length && !timer.inserted ? `Next: ${timer.cfg.plan[timer.cycle].workMin}/${timer.cfg.plan[timer.cycle].breakMin}` : null;
  // when it started and when it should finish: this moves with extensions, early breaks and pauses
  const endAt = timer && !done ? plannedEnd(timer, now) : null;
  const timeline = timer && !done ? (
    <div data-testid="timeline" className="mb-3 text-[12px] tabular-nums text-white/80">
      {(() => { const st = runStart(timer); return `Started ${st.exact ? '' : 'about '}${tm(st.at)} · `; })()}{endAt !== null ? `ends about ${tm(endAt)}${paused ? ' (moves while paused)' : ''}` : 'no end, it runs until you stop it'}
    </div>
  ) : null;
  // desktop: stacked above the chat icon (same size); with the chat open, left of the chat window
  const fab = `fixed right-4 bottom-20 z-40 ${chatOpen ? 'md:right-[396px] md:bottom-4' : 'md:right-4 md:bottom-20'}`;

  const chip = 'rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/25';
  const extras = timer && !done && (
    <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-white">
      {timer.phase === 'work' ? (
        <>
          <span className="text-xs text-white/75">Break now:</span>
          {[5, 10, 15, 20].map((m) => <button key={m} type="button" onClick={() => takeBreak(m)} className={chip} aria-label={`Take a ${m} minute break now`}>{m} min</button>)}
          <span className="w-full" />
          <span className="text-xs text-white/75">Extend focus:</span>
          {[5, 10, 15, 20].map((m) => <button key={m} type="button" onClick={() => extendFocus(m)} className={chip} aria-label={`Extend the focus session by ${m} minutes`}>+{m}</button>)}
        </>
      ) : (
        <>
          <span className="text-xs text-white/75">Extend break:</span>
          {[5, 10, 15, 20].map((m) => <button key={m} type="button" onClick={() => extend(m)} className={chip} aria-label={`Extend the break by ${m} minutes`}>+{m}</button>)}
        </>
      )}
      {nextText && <span className="w-full text-center text-[11px] text-white/70">{nextText}</span>}
    </div>
  );

  const controls = (big: boolean) => timer && !done && (
    <div className="flex items-center justify-center gap-3">
      <button type="button" onClick={skip} className={`flex items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 ${big ? 'size-12' : 'size-10'}`} aria-label={timer.phase === 'work' ? 'Skip to break' : 'Skip break'} title="Skip this part">{Icon.skip}</button>
      <button type="button" onClick={togglePause} className={`flex items-center justify-center rounded-full bg-white shadow-lg ${big ? 'size-20' : 'size-14'}`} style={{ color: mem?.c.ink }} aria-label={paused ? 'Resume' : 'Pause'}>{paused ? Icon.play : Icon.pause}</button>
      <button type="button" onClick={stop} className={`flex items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 ${big ? 'size-12' : 'size-10'}`} aria-label="Stop" title="Stop the timer">{Icon.stop}</button>
    </div>
  );

  return (
    <>
      {/* nothing running: the clock icon */}
      {!hidden && !timer && (
        <button type="button" onClick={() => setSetup(true)} aria-label="Start a Pomodoro" title="Pomodoro timer" className={`${fab} flex size-12 items-center justify-center rounded-full bg-rose-500 text-white shadow-lg transition-transform hover:scale-105 hover:bg-rose-600`}>{Icon.clock}</button>
      )}

      {/* running: the small round timer */}
      {!hidden && timer && mem && view === 'mini' && (
        <button type="button" onClick={() => setView('card')} aria-label="Open the timer" className={`${fab} rounded-full shadow-xl transition-transform hover:scale-105 ${paused ? 'opacity-90' : ''}`} style={{ background: mem.c.bg }}>
          {done ? <span className="flex size-16 items-center justify-center text-2xl text-white">✓</span> : (
            <Ring size={64} stroke={4} pct={mem.pct} color={mem.c.accent}>
              <span className="text-[13px] font-bold tabular-nums text-white">{paused ? '❚❚' : clock(mem.left)}</span>
            </Ring>
          )}
        </button>
      )}

      {/* running: the card */}
      {!hidden && timer && mem && view === 'card' && (
        <div className={`fixed right-3 bottom-20 left-3 z-[45] overflow-hidden rounded-3xl text-white shadow-2xl sm:left-auto sm:w-80 ${chatOpen ? 'md:right-[396px] md:bottom-4' : 'md:right-4 md:bottom-20'}`} style={surface(mem.c, prefs.cover)}>
          <div className="h-1" style={{ background: mem.c.accent }} />
          <div className="flex items-center gap-1 px-4 pt-3 text-[11px] font-semibold uppercase tracking-widest text-white/85">
            <span className="flex-1">{done ? 'Finished' : `${paused ? 'Paused · ' : ''}${sessionText}`}</span>
            <button type="button" onClick={() => { const ids = Object.keys(THEMES); setPrefs({ ...prefs, theme: ids[(ids.indexOf(prefs.theme) + 1) % ids.length] }); }} className="rounded-full p-1.5 hover:bg-white/20" aria-label="Change colours" title={`Colours: ${THEMES[prefs.theme]?.name}`}>{Icon.palette}</button>
            <button type="button" onClick={() => setView('full')} className="rounded-full p-1.5 hover:bg-white/20" aria-label="Full screen" title="Full screen">{Icon.expand}</button>
            <button type="button" onClick={() => setView('mini')} className="rounded-full p-1.5 hover:bg-white/20" aria-label="Minimise" title="Minimise">{Icon.down}</button>
            <button type="button" onClick={() => setHidden(true)} className="rounded-full p-1.5 hover:bg-white/20" aria-label="Hide the timer" title="Hide (keeps running)">{Icon.close}</button>
          </div>
          <div className="px-5 pt-2 pb-5 text-center">
            <h2 className="line-clamp-2 min-h-[3.2rem] text-xl leading-tight font-extrabold tracking-tight">{done ? 'Great work!' : heading}</h2>
            {!done && current.sub && timer.phase === 'work' && <p className="mt-0.5 line-clamp-1 text-xs text-white/80">{current.sub}</p>}
            {done ? (
              <div className="mt-3 space-y-3"><p className="text-sm text-white/90">All your sessions are done.</p><button type="button" onClick={() => closeRun()} className="rounded-full bg-white px-5 py-2 text-sm font-semibold" style={{ color: mem.c.ink }}>Close</button></div>
            ) : (
              <>
                <div className={`my-3 font-black tracking-tight tabular-nums ${mem.left >= 3_600_000 ? 'text-5xl' : 'text-6xl'}`}>{clock(mem.left)}</div>
                <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-white/25"><div className="h-full rounded-full bg-white" style={{ width: `${mem.pct * 100}%`, transition: 'width 0.3s linear' }} /></div>
                {timeline}
                {controls(false)}
                {extras}
              </>
            )}
          </div>
        </div>
      )}

      {/* running: full screen */}
      {!hidden && timer && mem && view === 'full' && (
        <div className="fixed inset-0 z-[70] overflow-y-auto text-white" style={surface(mem.c, prefs.cover)}>
          <div className="flex items-center gap-1 px-4 pt-4 sm:px-6">
            <span className="flex-1 text-xs font-bold uppercase tracking-[0.3em] text-white/85">{done ? 'Finished' : `${paused ? 'Paused · ' : ''}${sessionText}`}</span>
            <button type="button" onClick={() => setView('card')} className="rounded-full p-2 hover:bg-white/20" aria-label="Exit full screen" title="Exit full screen (Esc)">{Icon.shrink}</button>
            <button type="button" onClick={() => { setView('mini'); setHidden(true); }} className="rounded-full p-2 hover:bg-white/20" aria-label="Hide the timer" title="Hide (keeps running)">{Icon.close}</button>
          </div>
          <div className="mx-auto flex max-w-3xl flex-col items-center px-5 pb-16 text-center">
            <h1 className="mt-6 mb-2 max-w-2xl text-4xl leading-tight font-black tracking-tight drop-shadow sm:text-6xl">{done ? 'Great work!' : heading}</h1>
            {!done && current.sub && timer.phase === 'work' && <p className="mb-6 text-base text-white/85 sm:text-lg">{current.sub}</p>}
            {done ? <button type="button" onClick={() => { closeRun(); setView('mini'); }} className="mt-8 rounded-full bg-white px-8 py-3 text-lg font-bold" style={{ color: mem.c.ink }}>Close</button> : (
              <>
                <div className="my-4"><Ring size={300} stroke={14} pct={mem.pct} color={mem.c.accent}><span className={`font-black tracking-tight tabular-nums drop-shadow ${mem.left >= 3_600_000 ? 'text-5xl sm:text-6xl' : 'text-7xl sm:text-8xl'}`}>{clock(mem.left)}</span></Ring></div>
                <div className="mb-2 text-sm">{timeline}</div>
                <div className="mb-8 flex items-center gap-2">
                  {(timer.cfg.repeats ? Array.from({ length: timer.cfg.repeats }, (_, i) => i + 1) : Array.from({ length: Math.max(4, timer.cycle) }, (_, i) => i + 1)).map((n) => (
                    <span key={n} className={`size-2.5 rounded-full ${n < timer.cycle || (n === timer.cycle && timer.phase === 'break') ? 'bg-white' : n === timer.cycle ? 'bg-white/90 ring-2 ring-white/50' : 'bg-white/30'}`} />
                  ))}
                  {!timer.cfg.repeats && <span className="text-xs text-white/80">until you stop</span>}
                </div>
                {controls(true)}
                {extras}
              </>
            )}
            <div className="mt-12 w-full rounded-3xl bg-black/20 p-5 text-left backdrop-blur"><FocusDay light refreshKey={statsKey} /></div>
          </div>
        </div>
      )}

      {party && (
        <>
          <Celebration key={party.key} kind={party.kind} onDone={clearParty} />
          {party.text && <div className="pointer-events-none fixed inset-x-0 top-1/3 z-[81] text-center text-4xl font-black text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)] sm:text-6xl">{party.text}</div>}
        </>
      )}

      {/* start a timer */}
      <Dialog open={setup} onOpenChange={setSetup}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto overscroll-contain">
          <DialogHeader><DialogTitle>Start a Pomodoro</DialogTitle></DialogHeader>
          <SetupForm initial={cfg} prefs={prefs} onPrefs={setPrefs} onPreview={() => { const c = ctxFor(); if (c) playEnd(c, prefs.sound); }} heading={current} onStart={start} onHide={() => { setSetup(false); setHidden(true); }} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function SetupForm({ initial, prefs, onPrefs, onPreview, heading, onStart, onHide }: { initial: PomoConfig; prefs: Prefs; onPrefs: (p: Prefs) => void; onPreview: () => void; heading: Current; onStart: (c: PomoConfig) => void; onHide: () => void }) {
  const [work, setWork] = useState(String(initial.workMin));
  const [brk, setBrk] = useState(String(initial.breakMin));
  const [forever, setForever] = useState(initial.repeats === null);
  const [times, setTimes] = useState(String(initial.plan?.length ? 4 : initial.repeats ?? 4));
  const [seq, setSeq] = useState(!!initial.plan?.length);
  const [steps, setSteps] = useState<{ work: string; brk: string }[]>(initial.plan?.length ? initial.plan.map((x) => ({ work: String(x.workMin), brk: String(x.breakMin) })) : [{ work: '50', brk: '10' }, { work: '25', brk: '5' }, { work: '50', brk: '10' }, { work: '25', brk: '5' }]);
  const w = Number(work), b = Number(brk), r = Number(times);
  const plan: PomoStep[] = steps.map((x) => ({ workMin: Number(x.work), breakMin: Number(x.brk) }));
  const stepBad = plan.some((x) => !(x.workMin >= 1 && x.workMin <= 180) || !(x.breakMin >= 0 && x.breakMin <= 60));
  const patch = (i: number, k: 'work' | 'brk', v: string) => setSteps((xs) => xs.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const move = (i: number, d: number) => setSteps((xs) => { const j = i + d; if (j < 0 || j >= xs.length) return xs; const c = [...xs]; [c[i], c[j]] = [c[j], c[i]]; return c; });
  const totalMin = plan.reduce((a, x) => a + (x.workMin || 0) + (x.breakMin || 0), 0) - (plan[plan.length - 1]?.breakMin || 0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNowMs(Date.now()), 30_000); return () => clearInterval(i); }, []);
  const problem = seq
    ? (steps.length < 1 ? 'Add at least one session.' : steps.length > 20 ? 'Up to 20 sessions in a sequence.' : stepBad ? 'Each work session can be 1 to 180 minutes and each break 0 to 60.' : null)
    : !(w >= 1 && w <= 180) ? 'Work sessions can be 1 to 180 minutes.' : !(b >= 0 && b <= 60) ? 'Breaks can be 0 to 60 minutes.' : !forever && !(r >= 1 && r <= 50) ? 'Repeat 1 to 50 times.' : null;
  return (
    <div className="space-y-4 text-sm">
      <div className="rounded-xl bg-muted/60 px-3 py-2"><div className="text-[11px] uppercase tracking-wide text-muted-foreground">Working on</div><div className="font-semibold">{heading.title}</div>{heading.sub && <div className="text-xs text-muted-foreground">{heading.sub}</div>}</div>
      <div className="flex rounded-lg bg-muted p-0.5 text-xs">
        <button type="button" onClick={() => setSeq(false)} className={`flex-1 rounded-md px-3 py-1.5 font-medium ${!seq ? 'bg-card shadow-sm' : 'text-muted-foreground'}`}>Same session</button>
        <button type="button" onClick={() => setSeq(true)} className={`flex-1 rounded-md px-3 py-1.5 font-medium ${seq ? 'bg-card shadow-sm' : 'text-muted-foreground'}`}>Mix of sessions</button>
      </div>
      {seq ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Line up different sessions, e.g. 50/10, then 25/5, then 50/10 again. Work / break in minutes.</p>
          <ol className="space-y-1.5">
            {steps.map((x, i) => (
              <li key={i} className="flex items-center gap-1.5">
                <span className="w-5 text-right text-xs text-muted-foreground">{i + 1}.</span>
                <Input type="number" min={1} max={180} value={x.work} onChange={(e) => patch(i, 'work', e.target.value)} className="h-8 w-16" aria-label={`Session ${i + 1} work minutes`} />
                <span className="text-muted-foreground">/</span>
                <Input type="number" min={0} max={60} value={x.brk} onChange={(e) => patch(i, 'brk', e.target.value)} className="h-8 w-16" aria-label={`Session ${i + 1} break minutes`} />
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="rounded px-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30" aria-label="Move up">↑</button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === steps.length - 1} className="rounded px-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30" aria-label="Move down">↓</button>
                <button type="button" onClick={() => setSteps((xs) => xs.filter((_, j) => j !== i))} className="rounded px-1.5 text-muted-foreground hover:bg-muted" aria-label="Remove session">✕</button>
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Add:</span>
            {[...PRESETS, [35, 5], [40, 20]].map(([pw, pb]) => (
              <button key={`${pw}/${pb}`} type="button" onClick={() => setSteps((xs) => [...xs, { work: String(pw), brk: String(pb) }])} className="rounded-full border px-2.5 py-0.5 text-xs hover:bg-muted">+ {pw}/{pb}</button>
            ))}
            <button type="button" onClick={() => setSteps((xs) => [...xs, { work: '25', brk: '5' }])} className="rounded-full border px-2.5 py-0.5 text-xs hover:bg-muted">+ custom</button>
          </div>
          {!stepBad && steps.length > 0 && <p className="text-xs text-muted-foreground">{steps.length} sessions · about {Math.floor(totalMin / 60)}h {totalMin % 60}m in all</p>}
        </div>
      ) : (
        <>
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map(([pw, pb]) => (
          <button key={pw} type="button" onClick={() => { setWork(String(pw)); setBrk(String(pb)); }} className={`rounded-full border px-3 py-1 text-xs ${Number(work) === pw && Number(brk) === pb ? 'border-primary bg-primary/10 font-semibold' : 'hover:bg-muted'}`}>{pw} / {pb}</button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1"><span className="font-medium">How long is a work session?</span><div className="flex items-center gap-2"><Input type="number" min={1} max={180} value={work} onChange={(e) => setWork(e.target.value)} /><span className="text-muted-foreground">min</span></div></label>
        <label className="space-y-1"><span className="font-medium">How long is a break?</span><div className="flex items-center gap-2"><Input type="number" min={0} max={60} value={brk} onChange={(e) => setBrk(e.target.value)} /><span className="text-muted-foreground">min</span></div></label>
      </div>
      <div className="space-y-2">
        <div className="font-medium">How many times? <span className="font-normal text-muted-foreground">(optional)</span></div>
        <div className="flex rounded-lg bg-muted p-0.5 text-xs">
          <button type="button" onClick={() => setForever(true)} className={`flex-1 rounded-md px-3 py-1.5 font-medium ${forever ? 'bg-card shadow-sm' : 'text-muted-foreground'}`}>Until I stop</button>
          <button type="button" onClick={() => setForever(false)} className={`flex-1 rounded-md px-3 py-1.5 font-medium ${!forever ? 'bg-card shadow-sm' : 'text-muted-foreground'}`}>Repeat a set number</button>
        </div>
        {!forever && <div className="flex items-center gap-2"><Input type="number" min={1} max={50} value={times} onChange={(e) => setTimes(e.target.value)} className="w-24" /><span className="text-muted-foreground">work sessions</span></div>}
      </div>
        </>
      )}
      <div className="space-y-2">
        <div className="font-medium">Look</div>
        <div className="flex flex-wrap gap-2">
          {Object.entries(THEMES).map(([id, th]) => (
            <button key={id} type="button" onClick={() => onPrefs({ ...prefs, theme: id })} aria-label={`${th.name} colours`} title={th.name} className={`size-9 rounded-full ring-offset-2 ring-offset-background ${prefs.theme === id ? 'ring-2 ring-primary' : ''}`} style={{ background: `linear-gradient(135deg, ${th.work.accent} 0 50%, ${th.break.accent} 50% 100%)`, boxShadow: 'inset 0 0 0 3px ' + th.work.ink }} />
          ))}
        </div>
        <div className="space-y-1">
          <span className="text-xs text-muted-foreground">Sound when a session ends</span>
          <div className="flex gap-2">
            <select value={prefs.sound} onChange={(e) => onPrefs({ ...prefs, sound: e.target.value as SoundId })} className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2 text-sm">
              {END_SOUNDS.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.note}</option>)}
            </select>
            <button type="button" onClick={onPreview} className="rounded-lg border px-3 text-sm hover:bg-muted" aria-label="Play the sound" title="Play the sound">▶</button>
          </div>
        </div>
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">After each session</span>
          <select value={prefs.celebrate} onChange={(e) => onPrefs({ ...prefs, celebrate: e.target.value as CelebrationMode })} className="h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
            <option value="random">Surprise me: a rocket, something funny, productive or motivating</option>
            <option value="sparkle">Just sparkles</option>
            <option value="off">Nothing</option>
          </select>
          <span className="block text-[11px] text-muted-foreground">Finishing all your sessions always gets the big celebration (unless nothing is chosen).</span>
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">Cover image link (optional)</span>
          <Input type="url" inputMode="url" placeholder="https://…/photo.jpg" value={prefs.cover} onChange={(e) => onPrefs({ ...prefs, cover: e.target.value.trim() })} />
        </label>
        {prefs.cover && <div className="h-16 overflow-hidden rounded-xl" style={surface((THEMES[prefs.theme] ?? THEMES.dusk).work, prefs.cover)} aria-label="Cover preview" />}
      </div>
      {!problem && (() => {
        const cfg: PomoConfig = seq ? planConfig(plan) : { workMin: w, breakMin: b, repeats: forever ? null : r };
        const total = planDuration(cfg);
        return (
          <div data-testid="planned-end" className="rounded-xl bg-muted/60 px-3 py-2 text-xs">
            {total === null
              ? <span>No end time: it keeps going until you stop it.</span>
              : <span>If you start now ({tm(nowMs)}) it ends about <b>{tm(nowMs + total)}</b> · {dur(total)} in all{seq ? '' : r > 1 ? `: ${r} × ${w} min of work with ${b} min breaks in between` : ''}.</span>}
          </div>
        );
      })()}
      {problem && <p className="text-xs text-red-600">{problem}</p>}
      <div className="sticky -bottom-4 z-10 -mx-4 -mb-4 flex items-center justify-between gap-2 border-t bg-popover px-4 py-3" data-testid="setup-footer">
        <button type="button" onClick={onHide} className="text-xs text-muted-foreground underline">Hide the timer button</button>
        <button type="button" disabled={!!problem} onClick={() => onStart(seq ? planConfig(plan) : { workMin: w, breakMin: b, repeats: forever ? null : r })} className="rounded-xl bg-primary px-5 py-2 font-semibold text-primary-foreground disabled:opacity-50">Start</button>
      </div>
    </div>
  );
}

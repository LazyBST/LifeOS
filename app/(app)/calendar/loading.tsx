/** A calendar-shaped placeholder while the week is prepared. */
export default function Loading() {
  return (
    <div className="flex h-[calc(100dvh-4.5rem)] flex-col gap-3 p-3 sm:p-6 md:h-dvh" aria-busy="true" aria-label="Loading the calendar">
      <div className="h-7 w-32 animate-pulse rounded-md bg-muted" />
      <div className="flex items-center gap-2"><div className="h-8 w-40 animate-pulse rounded-md bg-muted" /><div className="h-8 w-24 animate-pulse rounded-md bg-muted" /></div>
      <div className="grid min-h-0 flex-1 grid-cols-[3rem_repeat(7,1fr)] gap-px overflow-hidden rounded-xl border bg-border">
        <div className="bg-card" />
        {[0, 1, 2, 3, 4, 5, 6].map((d) => <div key={d} className="space-y-3 bg-card p-2"><div className="mx-auto h-4 w-10 animate-pulse rounded bg-muted" />{[0, 1, 2].map((i) => <div key={i} className="h-10 animate-pulse rounded-md bg-muted/60" style={{ marginTop: `${(d * 7 + i * 13) % 40}px` }} />)}</div>)}
      </div>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    running:
      "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    paused: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    completed: "bg-blue-500/15 text-blue-400 border-blue-500/30",
    failed: "bg-rose-500/15 text-rose-400 border-rose-500/30",
    idle: "bg-slate-500/15 text-slate-400 border-slate-500/30",
  };
  const dotStyles: Record<string, string> = {
    running: "bg-emerald-400 animate-pulse",
    paused: "bg-amber-400",
    completed: "bg-blue-400",
    failed: "bg-rose-400",
    idle: "bg-slate-400",
  };

  const cls = styles[status] || styles.idle;
  const dot = dotStyles[status] || dotStyles.idle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${cls}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {status}
    </span>
  );
}

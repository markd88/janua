/** One number with its name. */
export function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-muted-foreground">{label}</p>
      <p className="text-2xl leading-8 font-semibold tracking-tight">{value}</p>
    </div>
  );
}

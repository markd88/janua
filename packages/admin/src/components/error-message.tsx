/** The red box that says why something failed. */
export function ErrorMessage({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-2xl border border-destructive/25 bg-red-500/10 px-4 py-3.5 text-destructive">
      {message}
    </div>
  );
}

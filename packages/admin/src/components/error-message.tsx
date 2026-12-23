/** The red box that says why something failed. */
export function ErrorMessage({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="rounded-[10px] border border-destructive/20 bg-destructive-fill px-4 py-3 text-destructive"
    >
      {message}
    </div>
  );
}

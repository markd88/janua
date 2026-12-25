/** The hand-drawn icon of a page in the sidebar. */
export function NavIcon({
  page,
}: {
  page: "leads" | "knowledge" | "assistant" | "activity" | "system" | "site" | "backup";
}) {
  if (page === "leads") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none">
        <path d="M6 7.5a4 4 0 1 1 8 0 4 4 0 0 1-8 0Z" stroke="currentColor" strokeWidth="1.8" />
        <path
          d="M3.75 20.25c.7-3.55 3.05-5.4 6.25-5.4 2.18 0 3.96.86 5.08 2.52"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.8"
        />
        <path
          d="M16.25 10.25h3.5a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5h-4.2l-2.3 2v-9a1.5 1.5 0 0 1 1.5-1.5h1.5Z"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.8"
        />
      </svg>
    );
  }

  if (page === "knowledge") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none">
        <path
          d="M5.75 4.75h5.1c1.1 0 1.9.8 1.9 1.9v12.6c0-1.1-.8-1.9-1.9-1.9h-5.1v-12.6Z"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.8"
        />
        <path
          d="M18.25 4.75h-5.1c-1.1 0-1.9.8-1.9 1.9v12.6c0-1.1.8-1.9 1.9-1.9h5.1v-12.6Z"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.8"
        />
        <path d="M8.25 8h2M8.25 11h2M14 8h2M14 11h2" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" />
      </svg>
    );
  }

  if (page === "assistant") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none">
        <path
          d="M4.75 8h6.5M16.75 8h2.5M4.75 16h2.5M12.75 16h6.5"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.8"
        />
        <circle cx="14" cy="8" r="2.5" stroke="currentColor" strokeWidth="1.8" />
        <circle cx="10" cy="16" r="2.5" stroke="currentColor" strokeWidth="1.8" />
      </svg>
    );
  }

  if (page === "activity") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none">
        <path
          d="M4.75 19.25h14.5M7 15.75v-4M12 15.75v-9.5M17 15.75v-6.5"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.8"
        />
      </svg>
    );
  }

  if (page === "system") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none">
        <path
          d="M3.75 12.5h3.5l2.5-6.75 4.5 12.5 2.5-5.75h3.5"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.8"
        />
      </svg>
    );
  }

  if (page === "backup") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none">
        <path
          d="M12 4.75v9.5M8 10.5l4 4 4-4M4.75 15.75v1.5a2 2 0 0 0 2 2h10.5a2 2 0 0 0 2-2v-1.5"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.8"
        />
      </svg>
    );
  }

  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none">
      <rect x="4.25" y="5.25" width="15.5" height="13.5" rx="2.25" stroke="currentColor" strokeWidth="1.8" />
      <path d="M4.75 9.25h14.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
      <path d="M8 15.25h4.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
    </svg>
  );
}

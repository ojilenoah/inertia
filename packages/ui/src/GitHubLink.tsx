import { useEffect, useState } from "react";

const REPOSITORY_URL = "https://github.com/ojilenoah/inertia";
const REPOSITORY_API_URL = "https://api.github.com/repos/ojilenoah/inertia";

export function GitHubLink({ label = false }: { label?: boolean }) {
  const [stars, setStars] = useState<number | null | "unavailable">(null);

  useEffect(() => {
    if (!label || typeof window === "undefined" || "__TAURI_INTERNALS__" in window) return;
    const controller = new AbortController();

    void (async () => {
      try {
        const response = await fetch(REPOSITORY_API_URL, { signal: controller.signal });
        if (!response.ok) {
          setStars("unavailable");
          return;
        }
        const data: unknown = await response.json();
        if (typeof data === "object" && data !== null && "stargazers_count" in data && typeof data.stargazers_count === "number") {
          setStars(data.stargazers_count);
        } else {
          setStars("unavailable");
        }
      } catch {
        if (!controller.signal.aborted) setStars("unavailable");
      }
    })();

    return () => controller.abort();
  }, [label]);

  if (typeof window === "undefined" || "__TAURI_INTERNALS__" in window) return null;

  const starCount = stars === null ? "…" : stars === "unavailable" ? "—" : stars.toLocaleString();
  const starLabel = stars === "unavailable" ? "Star count unavailable" : `${stars ?? "Loading"} GitHub stars`;
  return (
    <a
      className={"ib github-link" + (label ? " labeled" : "")}
      href={REPOSITORY_URL}
      target="_blank"
      rel="noopener noreferrer"
      title={label ? `Visit Inertia on GitHub · ${starLabel}` : "Visit Inertia on GitHub"}
      aria-label={label ? `Visit Inertia on GitHub · ${starLabel}` : "Visit Inertia on GitHub"}
    >
      <svg className="github-mark" width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8" />
      </svg>
      {label && (
        <>
          <span className="github-name">GitHub</span>
          <span className="github-stars" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
              <path d="M8 1.25a.75.75 0 0 1 .673.419l1.77 3.587 3.958.575a.75.75 0 0 1 .416 1.279l-2.864 2.791.676 3.942a.75.75 0 0 1-1.088.791L8 12.773l-3.541 1.861a.75.75 0 0 1-1.088-.791l.676-3.942L1.183 7.11a.75.75 0 0 1 .416-1.279l3.958-.575 1.77-3.587A.75.75 0 0 1 8 1.25Z" />
            </svg>
            <span>{starCount}</span>
          </span>
        </>
      )}
    </a>
  );
}

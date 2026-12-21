const REPOSITORY_URL = "https://github.com/ojilenoah/inertia";

export function GitHubLink({ label = false }: { label?: boolean }) {
  if (typeof window === "undefined" || "__TAURI_INTERNALS__" in window) return null;
  return (
    <a
      className={"ib github-link" + (label ? " labeled" : "")}
      href={REPOSITORY_URL}
      target="_blank"
      rel="noopener noreferrer"
      title="Visit and star Inertia on GitHub"
      aria-label="Visit and star Inertia on GitHub"
    >
      <svg className="i github-mark" width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 7.938 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.225.7-3.91-1.552-3.91-1.552-.546-1.387-1.332-1.756-1.332-1.756-1.09-.745.083-.73.083-.73 1.205.086 1.84 1.237 1.84 1.237 1.07 1.835 2.807 1.305 3.492.998.108-.776.418-1.305.762-1.605-2.575-.293-5.288-1.29-5.288-5.742 0-1.268.45-2.305 1.235-3.12-.123-.303-.535-1.523.117-3.176 0 0 1.008-.323 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.553 3.296-1.23 3.296-1.23.654 1.653.243 2.873.12 3.176.77.815 1.233 1.852 1.233 3.12 0 4.463-2.718 5.446-5.3 5.733.42.37.81 1.096.81 2.21 0 1.595-.015 2.88-.015 3.27 0 .315.216.69.825.573C20.565 22.09 24 17.593 24 12.297c0-6.627-5.373-12-12-12" />
      </svg>
      {label && <span>GitHub</span>}
    </a>
  );
}

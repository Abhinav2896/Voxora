"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <section className="center-state" role="alert">
      <h2>Unable to display this page</h2>
      <button className="btn" onClick={reset}>Try again</button>
    </section>
  );
}

import Link from "next/link";

export default function NotFound() {
  return (
    <section className="center-state">
      <h2>Page not found</h2>
      <Link className="btn" href="/">Return to Overview</Link>
    </section>
  );
}

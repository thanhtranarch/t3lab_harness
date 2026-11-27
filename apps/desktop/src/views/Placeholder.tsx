export function Placeholder({ title, text }: { title: string; text: string }) {
  return (
    <main className="main-span t3-tile empty-view">
      <div>
        <h1 className="t3-display">{title}</h1>
        <p className="t3-muted">Not built yet. {text}</p>
      </div>
    </main>
  );
}

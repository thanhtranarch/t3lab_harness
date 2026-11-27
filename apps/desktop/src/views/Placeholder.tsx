import { useT } from "../i18n";
export function Placeholder({ title, text }: { title: string; text: string }) {
  const t = useT();
  return (
    <main className="main-span t3-tile empty-view">
      <div>
        <h1 className="t3-display">{title}</h1>
        <p className="t3-muted">{t("common.notBuilt")}. {text}</p>
      </div>
    </main>
  );
}

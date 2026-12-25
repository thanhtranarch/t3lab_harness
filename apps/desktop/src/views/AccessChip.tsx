import { connectorWord, useCeiling, type AccessWord } from "../core/access";
import { useT, type MessageKey } from "../i18n";

const WORD: Record<AccessWord, [label: MessageKey, hint: MessageKey]> = {
  read: ["labels.accessRead", "labels.accessReadHint"],
  propose: ["labels.accessPropose", "labels.accessProposeHint"],
  apply: ["labels.accessApply", "labels.accessApplyHint"],
};

/** One word: Read, Propose or Apply. */
export function AccessTag({ word }: { word: AccessWord }) {
  const t = useT();
  const [label, hint] = WORD[word];
  return <span className="t3-tag" data-access={word} title={t(hint)}>{t(label)}</span>;
}

/** The chip of a connector row: the cap in force, narrowed by what the connector does. */
export function AccessChip({ readOnly, asks }: { readOnly?: boolean | undefined; asks?: boolean | undefined }) {
  const ceiling = useCeiling();
  return ceiling ? <AccessTag word={connectorWord(ceiling, { readOnly, asks })} /> : null;
}

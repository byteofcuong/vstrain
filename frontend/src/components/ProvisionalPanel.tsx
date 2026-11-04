import { useState } from "react";

import { publishSample, setSampleHidden } from "../api";
import { unitName, useProvinces } from "../data/provinces";
import { useAuth } from "../state/auth";
import { useT, useUi } from "../state/store";
import { qcKey } from "../tree/confidence";
import type { ProvisionalTip } from "../tree/provisional";

interface Props {
  tip: ProvisionalTip;
  onClose(): void;
  /** Mẫu vừa bị ẩn: danh sách tip tạm phải được tải lại. */
  onHidden(): void;
  /** Mẫu vừa được công bố: danh sách tip tạm phải được tải lại. */
  onPublished(): void;
}

/** Chi tiết của một tip tạm. Mọi thứ ở đây do người nộp khai hoặc do Nextclade ước lượng, và được ghi rõ như vậy. */
export function ProvisionalPanel({ tip, onClose, onHidden, onPublished }: Props) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const user = useAuth((state) => state.user);
  const provinces = useProvinces();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // Tip chưa công bố chỉ tới được người nộp nó hoặc admin (`scope=mine`): ai thấy nó thì công bố được nó.
  const publish = async () => {
    if (busy || !window.confirm(t("publishConfirm", { name: tip.displayName }))) return;
    setBusy(true);
    setFailed(false);
    try {
      await publishSample(tip.internalId);
      onPublished();
    } catch (error) {
      console.error(error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const hide = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await setSampleHidden(tip.internalId, true);
      onHidden();
    } catch (error) {
      console.error(error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const rows: [string, string | null][] = [
    [t("declaredDate"), tip.collectionDate],
    [t("adminUnit"), unitName(provinces.units, tip.unitCode, lang)],
    [t("host"), tip.host],
    [t("genotype"), tip.clade],
    [t("privateMutations"), t("privateMutationsValue", { count: tip.privateMutations })],
    [t("branchSubstitutions"), t("branchSubstitutionsValue", { count: tip.branchSubstitutions })],
    [t("qcStatus"), t(qcKey(tip.qcStatus))],
    [t("internalId"), tip.internalId],
  ];

  return (
    <aside className="sample" aria-label={t("provisionalSample")}>
      <header className="sample__header">
        <h2>
          {tip.displayName}
          <span className="tag">{t("provisionalTag")}</span>
          {!tip.published && <span className="tag tag--private">{t("unpublishedTag")}</span>}
        </h2>
        <button type="button" className="quiet" onClick={onClose}>
          {t("close")}
        </button>
      </header>
      <p className="hint">{t("provisionalPanelNote")}</p>
      {tip.uncertain && (
        <p className="sample__uncertain" role="note">
          {t("uncertainNote")}
        </p>
      )}
      {!tip.published && (
        <p className="sample__private">
          {t("unpublishedNote")}{" "}
          <button type="button" className="button" disabled={busy} onClick={() => void publish()}>
            {t("publishSample")}
          </button>
        </p>
      )}
      <dl className="sample__facts">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd className={value === null ? "muted" : undefined}>{value ?? t("unknown")}</dd>
          </div>
        ))}
      </dl>
      {user?.role === "admin" && (
        <p className="sample__actions">
          <button type="button" className="button" disabled={busy} onClick={() => void hide()}>
            {t("hideSample")}
          </button>
        </p>
      )}
      {failed && (
        <p className="notice" role="alert">
          {t("actionFailed")}
        </p>
      )}
    </aside>
  );
}

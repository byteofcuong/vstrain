import { Fragment, useEffect, useId, useRef, useState } from "react";

import { getSample, type SampleDetail } from "../api";
import { useT } from "../state/store";
import type { Column } from "../tree/columns";
import { detailRows, mutationTable, sampleRows, type DetailContext, type DetailRow } from "../tree/nodeDetail";

interface Props {
  context: DetailContext;
  node: number;
  /** Bấm vào tip (hình tròn); `false` khi shift + bấm vào nhánh, kể cả nhánh dẫn tới một tip. */
  isTip: boolean;
  /** Cột tỉnh, để đọc tên đơn vị hành chính của mẫu khi build không liệt kê nó như một trait. */
  unitColumn: Column | null;
  mutationsFailed: boolean;
  onPickMutation(gene: string, position: number): void;
  onClose(): void;
}

type Loaded = { id: string; sample: SampleDetail | null; failed: boolean };

function Row({ row }: { row: DetailRow }) {
  return (
    <tr>
      <th>{row.name}</th>
      <td>
        {row.href ? (
          <a href={row.href} target="_blank" rel="noopener noreferrer">
            {row.value}
          </a>
        ) : (
          row.value
        )}
      </td>
    </tr>
  );
}

/**
 * Bảng chi tiết khi bấm vào tip hay shift + bấm vào nhánh, như `NodeClickedPanel` của Auspice (`infoPanels/click.js`):
 * lớp phủ trên khung cây, bảng nền xám đậm ở giữa. Esc hay bấm ra ngoài bảng thì đóng.
 */
export function NodeDetail({ context, node, isTip, unitColumn, mutationsFailed, onPickMutation, onClose }: Props) {
  const t = useT();
  const headingId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const { tree } = context;
  const tip = tree.tipOfNode[node];
  // Các dòng riêng của webapp chỉ có ở mẫu, tức khi bấm vào chính tip.
  const internalId = isTip && tip >= 0 ? tree.tipNames[tip] : null;
  const [loaded, setLoaded] = useState<Loaded>({ id: "", sample: null, failed: false });

  useEffect(() => {
    if (!internalId) return;
    const controller = new AbortController();
    getSample(internalId, controller.signal)
      .then((sample) => setLoaded({ id: internalId, sample, failed: false }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.error(error);
        setLoaded({ id: internalId, sample: null, failed: true });
      });
    return () => controller.abort();
  }, [internalId]);

  // Esc đóng bảng trước khi tới canvas (canvas dùng Esc để lùi một bước phóng). Tiêu điểm vào bảng khi mở, và trả
  // về chỗ cũ khi đóng.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  useEffect(() => {
    const before = document.activeElement;
    panelRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  const { heading, rows } = detailRows(context, node, isTip);
  // Kết quả của mẫu trước không được hiện dưới tên của mẫu vừa chọn.
  const current = internalId && loaded.id === internalId ? loaded : null;
  const sample = current?.sample ?? null;
  const unitTrait = context.traits.some((trait) => trait.key === "unit");
  let unitLabel: string | null = null;
  if (!unitTrait && sample?.unitCode) {
    const code = unitColumn ? unitColumn.values.indexOf(sample.unitCode) : -1;
    unitLabel = code >= 0 ? unitColumn!.labels[code] : sample.unitCode;
  }
  const allRows = [...rows, ...(sample ? sampleRows(sample, unitLabel, t) : [])];
  const table = mutationTable(context, node, isTip);

  return (
    <div
      className="node-detail"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="node-detail__panel" role="dialog" aria-labelledby={headingId} tabIndex={-1} ref={panelRef}>
        <p className="node-detail__heading" id={headingId}>
          {heading}
        </p>
        <table className="node-detail__facts">
          <tbody>
            {allRows.map((row, index) => (
              <Row key={index} row={row} />
            ))}
          </tbody>
        </table>
        {current?.failed && <p className="node-detail__comment">{t("sampleLoadFailed")}</p>}

        {table ? (
          <>
            <p className="node-detail__subheading">{table.heading}</p>
            {table.genes.length > 0 && (
              <table className="node-detail__mutations">
                <tbody>
                  {table.genes.map((gene) => (
                    <tr key={gene.gene}>
                      <td className="node-detail__gene">{gene.label}</td>
                      <td>
                        {gene.lines.map((line) => (
                          <p key={line.title} className="node-detail__line">
                            <span className="node-detail__kind">{line.title}</span>
                            {line.items.map((item, index) => (
                              <Fragment key={item.text}>
                                {index > 0 && ", "}
                                {item.position !== undefined ? (
                                  <button
                                    type="button"
                                    className="node-detail__mutation"
                                    onClick={() => onPickMutation(item.gene!, item.position!)}
                                  >
                                    {item.text}
                                  </button>
                                ) : (
                                  item.text
                                )}
                              </Fragment>
                            ))}
                          </p>
                        ))}
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td />
                    <td>
                      <button
                        type="button"
                        className="node-detail__mutation"
                        onClick={() => void navigator.clipboard?.writeText(table.tsv)}
                      >
                        {table.copyLabel}
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            )}
            {table.genes.length > 0 && <p className="node-detail__comment">{t("detailMutationHelp")}</p>}
          </>
        ) : (
          <p className="node-detail__subheading">{mutationsFailed ? t("mutationsFailed") : t("loadingMutations")}</p>
        )}

        <p className="node-detail__comment">{t("detailClose")}</p>
      </div>
    </div>
  );
}

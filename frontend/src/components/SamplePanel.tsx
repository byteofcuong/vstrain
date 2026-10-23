import { useEffect, useState } from "react";

import { getSample, type SampleDetail } from "../api";
import { useT } from "../state/store";
import type { Column } from "../tree/columns";
import { isoDate } from "../tree/dates";
import type { ChangeCategories } from "../tree/mutations";

interface Props {
  internalId: string;
  displayName: string | null;
  /** Ngày của tip trên cây (năm thập phân); khác ngày khai báo khi ngày khai báo không trọn vẹn. */
  treeDate: number;
  unitColumn: Column | null;
  onClose(): void;
  /** Ghi công của bản ghi GenBank (`tips.json`); `null` với mẫu nộp. */
  authors: string | null;
  institution: string | null;
  /** Thay đổi từ gốc cây tới tip này, theo gen; `null` khi đột biến chưa tải. */
  changes: Record<string, ChangeCategories> | null;
  /** Thứ tự gen để liệt kê (nt trước). */
  genes: string[];
  mutationsFailed: boolean;
  onNeedMutations(): void;
}

/** Số đột biến tối đa liệt kê cho mỗi loại, phần còn lại thành "+ n nữa". */
const LISTED = 50;

type Loaded = { id: string; sample: SampleDetail | null; failed: boolean };

/** Chỉ tạo liên kết ra ngoài cho địa chỉ GenBank; `meta` là dữ liệu nhập vào, không phải thứ để tin. */
function genBankUrl(sample: SampleDetail): string | null {
  const url = sample.meta["url"];
  return typeof url === "string" && url.startsWith("https://www.ncbi.nlm.nih.gov/") ? url : null;
}

export function SamplePanel({
  internalId,
  displayName,
  treeDate,
  unitColumn,
  onClose,
  authors,
  institution,
  changes,
  genes,
  mutationsFailed,
  onNeedMutations,
}: Props) {
  const t = useT();

  // Bảng đột biến cần `mutations.json`: mở bảng của một tip là lúc tải nó (một lần cho cả cây).
  useEffect(() => onNeedMutations(), [onNeedMutations]);
  const [loaded, setLoaded] = useState<Loaded>({ id: "", sample: null, failed: false });

  useEffect(() => {
    const controller = new AbortController();
    getSample(internalId, controller.signal)
      .then((sample) => setLoaded({ id: internalId, sample, failed: false }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          console.error(error);
          setLoaded({ id: internalId, sample: null, failed: true });
        }
      });
    return () => controller.abort();
  }, [internalId]);

  // Kết quả của mẫu trước không được hiện dưới tên của mẫu vừa chọn.
  const current = loaded.id === internalId ? loaded : null;
  const sample = current?.sample ?? null;
  const unitIndex = sample?.unitCode && unitColumn ? unitColumn.values.indexOf(sample.unitCode) : -1;
  const unitLabel = unitIndex >= 0 ? unitColumn!.labels[unitIndex] : (sample?.unitCode ?? null);
  const place = sample ? [sample.location, sample.division].filter(Boolean).join(", ") : "";
  const link = sample ? genBankUrl(sample) : null;

  const rows: [string, string | null][] = sample
    ? [
        [t("accession"), sample.accession],
        [t("collectionDate"), sample.collectionDate],
        [t("inferredDate"), Number.isNaN(treeDate) ? null : isoDate(treeDate)],
        [t("country"), sample.country],
        [t("adminUnit"), unitLabel],
        [t("place"), place || null],
        [t("host"), sample.host],
        [
          t("sequenceLength"),
          sample.sequenceLength === null ? null : t("nucleotides", { count: sample.sequenceLength }),
        ],
        [t("source"), sample.source],
        ...(authors ? [[t("authors"), authors] as [string, string]] : []),
        ...(institution ? [[t("institution"), institution] as [string, string]] : []),
        [t("internalId"), sample.internalId],
      ]
    : [];

  const kinds: [keyof ChangeCategories, string][] = [
    ["changes", t("changesKind")],
    ["reversionsToRoot", t("reversionsKind")],
    ["gaps", t("gapsKind")],
    ["ns", t("nsKind")],
  ];
  const mutationRows = changes
    ? genes.flatMap((gene) =>
        kinds
          .map(([kind, label]) => {
            // Đột biến aa kết thúc bằng X (codon không xác định) không được liệt kê, như Auspice.
            const list = (changes[gene]?.[kind] ?? []).filter((one) => gene === "nuc" || !one.endsWith("X"));
            return { key: `${gene}-${kind}`, name: `${gene} · ${label}`, list };
          })
          .filter((row) => row.list.length > 0),
      )
    : [];

  return (
    <aside className="sample" aria-label={t("sample")}>
      <header className="sample__header">
        <h2>{sample?.displayName ?? displayName ?? internalId}</h2>
        <button type="button" className="quiet" onClick={onClose}>
          {t("close")}
        </button>
      </header>

      {!current && <p className="hint">{t("loading")}</p>}
      {current?.failed && <p className="notice">{t("sampleLoadFailed")}</p>}
      {sample && (
        <>
          <dl className="sample__facts">
            {rows.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd className={value === null ? "muted" : undefined}>{value ?? t("unknown")}</dd>
              </div>
            ))}
          </dl>
          {link && (
            <a className="sample__link" href={link} target="_blank" rel="noopener noreferrer">
              {t("viewOnGenBank")}
            </a>
          )}
        </>
      )}

      <section className="sample__mutations" aria-label={t("mutationsFromRoot")}>
        <h3>{t("mutationsFromRoot")}</h3>
        {mutationsFailed && <p className="notice">{t("mutationsFailed")}</p>}
        {!changes && !mutationsFailed && <p className="hint">{t("loadingMutations")}</p>}
        {changes && (
          <dl className="sample__facts">
            {mutationRows.map((row) => (
              <div key={row.key}>
                <dt>{row.name}</dt>
                <dd className="mutation-list">
                  {row.list.slice(0, LISTED).join(", ")}
                  {row.list.length > LISTED && ` ${t("moreCount", { count: row.list.length - LISTED })}`}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>
    </aside>
  );
}

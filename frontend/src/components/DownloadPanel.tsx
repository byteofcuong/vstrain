import { useRef, useState } from "react";

import { ApiError, fetchSequences } from "../api";
import { fileUrl, type Manifest, type TipInfo } from "../data/load";
import type { DatasetSession } from "../data/session";
import { formatNumber } from "../i18n";
import { useT, useUi } from "../state/store";
import type { Column } from "../tree/columns";
import type { EntropyMode, GeneEntropy } from "../tree/entropy";
import {
  acknowledgementTable,
  authorTable,
  diversityTable,
  metadataTable,
  toNewick,
  toNexus,
  tsv,
  type Table,
} from "../tree/export";
import type { Tree } from "../tree/parse";
import { composeSvg, type LegendEntry } from "../tree/svg";
import { Icon } from "./Icon";
import type { TreeExport } from "./TreeCanvas";

interface Props {
  session: DatasetSession;
  manifest: Manifest;
  manifestUrl: string;
  tree: Tree;
  tips: TipInfo | null;
  tipVisible: Uint8Array;
  visibleCount: number;
  /** Nhãn của mỗi dòng legend (theo thứ tự `coloring.order`, hoặc các khoảng ngày), để vẽ vào ảnh. */
  legend: LegendEntry[];
  colorTitle: string | null;
  /** Kho của workflow dựng cây, ghi vào chú thích ảnh; không biết thì không ghi. */
  workflowRepository: string | null;
  exportRef: React.MutableRefObject<TreeExport | null>;
  /** Các thanh của panel đa dạng đang xem, cho file "Genetic diversity data" (Phase 48); `null` khi panel đóng. */
  diversity: { gene: string; data: GeneEntropy; mode: EntropyMode } | null;
}

type Kind =
  | "newickTime"
  | "newickDiv"
  | "nexus"
  | "metadata"
  | "authors"
  | "acknowledgements"
  | "fasta"
  | "diversity"
  | "svg"
  | "png";

const MIME = {
  text: "text/plain;charset=utf-8",
  tsv: "text/tab-separated-values;charset=utf-8",
  svg: "image/svg+xml;charset=utf-8",
  fasta: "text/x-fasta;charset=utf-8",
};

function save(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function table(content: Table): Blob {
  return new Blob([tsv(content.header, content.rows)], { type: MIME.tsv });
}

/** Vẽ một file SVG lên canvas ở tỉ lệ `scale`, ra PNG. */
async function rasterize(svg: string, width: number, height: number, scale: number): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: MIME.svg }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No 2D canvas");
    ctx.scale(scale, scale);
    ctx.drawImage(image, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG encoding failed"))), "image/png"),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Hộp "Tải về" (như "Download data" của Auspice): cây, metadata, tác giả, ghi công, chuỗi của phần đang lọc; Auspice
 * JSON của cả cây; ảnh của khung nhìn hiện tại (`specs/SPEC-viewer-chia-se.md`).
 */
export function DownloadPanel(props: Props) {
  const { session, manifest, manifestUrl, tree, tips, tipVisible, visibleCount, exportRef } = props;
  const t = useT();
  const lang = useUi((state) => state.lang);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState<Kind | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const prefix = `vstrain_${manifest.dataset.slug}_${manifest.build.createdAt.slice(0, 10)}`;
  const names = tips?.displayName ?? tree.tipNames;

  const allColumns = (): Promise<Column[]> => session.loadColumns(manifest.columns.map((column) => column.key));

  const picture = (): { svg: string; width: number; height: number } | null => {
    const drawn = exportRef.current?.();
    if (!drawn) return null;
    const svg = composeSvg({
      title: manifest.dataset.title,
      subtitle: props.colorTitle ? t("pictureColoredBy", { title: props.colorTitle }) : "",
      credit: [
        "VStrain",
        ...(props.workflowRepository ? [t("pictureWorkflow", { repository: props.workflowRepository })] : []),
        t("pictureCredit", { date: manifest.build.createdAt.slice(0, 10), count: formatNumber(lang, visibleCount) }),
      ].join(" · "),
      tree: drawn,
      legend: props.legend,
      background: drawn.background,
      ink: "#17242b",
      font: drawn.font,
    });
    const size = /width="(\d+)" height="(\d+)"/.exec(svg)!;
    return { svg, width: Number(size[1]), height: Number(size[2]) };
  };

  const run = async (kind: Kind) => {
    setBusy(kind);
    setMessage(null);
    try {
      switch (kind) {
        case "newickTime":
        case "newickDiv": {
          const newick = toNewick(tree, tipVisible, names, kind === "newickTime" ? "time" : "div");
          if (newick === null) throw new Error(t("downloadNothing"));
          save(
            `${prefix}_${kind === "newickTime" ? "timetree" : "tree"}.nwk`,
            new Blob([`${newick}\n`], { type: MIME.text }),
          );
          break;
        }
        case "nexus": {
          const nexus = toNexus(tree, tipVisible, names, await allColumns());
          if (nexus === null) throw new Error(t("downloadNothing"));
          save(`${prefix}_timetree.nexus`, new Blob([`${nexus}\n`], { type: MIME.text }));
          break;
        }
        case "metadata":
          if (!tips) throw new Error(t("loading"));
          save(`${prefix}_metadata.tsv`, table(metadataTable(tree, tips, await allColumns(), tipVisible)));
          break;
        case "authors":
          if (!tips) throw new Error(t("loading"));
          save(`${prefix}_authors.tsv`, table(authorTable(tips, tipVisible)));
          break;
        case "acknowledgements":
          if (!tips) throw new Error(t("loading"));
          save(`${prefix}_acknowledgements.tsv`, table(acknowledgementTable(tips, tipVisible)));
          break;
        case "fasta": {
          const samples = tree.tipNames.filter((_, tip) => tipVisible[tip]);
          if (samples.length === 0) throw new Error(t("downloadNothing"));
          const { text, returned } = await fetchSequences(manifest.dataset.slug, samples);
          save(`${prefix}_sequences.fasta`, new Blob([text], { type: MIME.fasta }));
          if (returned < samples.length) {
            setMessage({ text: t("fastaPartial", { returned, asked: samples.length }), error: false });
            return;
          }
          break;
        }
        case "diversity":
          if (!props.diversity) throw new Error(t("loading"));
          save(
            `${prefix}_diversity.tsv`,
            table(diversityTable(props.diversity.gene, props.diversity.data, props.diversity.mode)),
          );
          break;
        case "svg":
        case "png": {
          const drawn = picture();
          if (!drawn) throw new Error(t("loadingTree"));
          if (kind === "svg") save(`${prefix}_tree.svg`, new Blob([drawn.svg], { type: MIME.svg }));
          else save(`${prefix}_tree.png`, await rasterize(drawn.svg, drawn.width, drawn.height, 2));
          break;
        }
      }
      setMessage({ text: t("downloadDone"), error: false });
    } catch (error) {
      const text =
        error instanceof ApiError && error.code === "FASTA_TOO_LARGE"
          ? t("fastaTooLarge")
          : error instanceof ApiError && error.code === "TOO_MANY_DOWNLOADS"
            ? t("fastaTooMany")
            : error instanceof Error
              ? error.message
              : String(error);
      setMessage({ text: t("downloadFailed", { reason: text }), error: true });
    } finally {
      setBusy(null);
    }
  };

  const items: [Kind, string, string][] = [
    ["newickTime", t("downloadNewickTime"), t("downloadFiltered")],
    ["newickDiv", t("downloadNewickDiv"), t("downloadFiltered")],
    ["nexus", t("downloadNexus"), t("downloadFiltered")],
    ["metadata", t("downloadMetadata"), t("downloadFiltered")],
    ["authors", t("downloadAuthors"), t("downloadFiltered")],
    ["acknowledgements", t("downloadAcknowledgements"), t("downloadFiltered")],
    ["fasta", t("downloadFasta"), t("downloadFiltered")],
    ...(props.diversity
      ? [["diversity", t("downloadDiversity"), t("downloadDiversityScope")] as [Kind, string, string]]
      : []),
    ["svg", t("downloadSvg"), t("downloadView")],
    ["png", t("downloadPng"), t("downloadView")],
  ];

  return (
    <>
      <button
        type="button"
        onClick={() => dialogRef.current?.showModal()}
        aria-label={t("download")}
        title={t("download")}
      >
        <Icon name="download" />
      </button>
      <dialog
        ref={dialogRef}
        className="downloads"
        aria-labelledby="downloads-title"
        onClick={(event) => event.target === dialogRef.current && dialogRef.current?.close()}
      >
        <div className="downloads__head">
          <h2 id="downloads-title">{t("download")}</h2>
          <button type="button" onClick={() => dialogRef.current?.close()} aria-label={t("close")}>
            ×
          </button>
        </div>
        <p className="hint">{t("downloadScope", { shown: formatNumber(lang, visibleCount) })}</p>
        <ul className="downloads__list">
          {items.map(([kind, label, scope]) => (
            <li key={kind}>
              <button type="button" disabled={busy !== null} onClick={() => void run(kind)}>
                <span>{busy === kind ? t("downloadWorking") : label}</span>
                <span className="downloads__scope">{scope}</span>
              </button>
            </li>
          ))}
          <li>
            <a href={fileUrl(manifestUrl, manifest.files.auspice.path)} download={`${prefix}_auspice.json`}>
              <span>{t("downloadAuspice")}</span>
              <span className="downloads__scope">{t("downloadWhole")}</span>
            </a>
          </li>
        </ul>
        <p
          className={message?.error ? "downloads__message downloads__message--error" : "downloads__message"}
          aria-live="polite"
        >
          {message?.text ?? ""}
        </p>
      </dialog>
    </>
  );
}

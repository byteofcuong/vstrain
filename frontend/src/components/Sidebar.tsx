import { useEffect, useId, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import type { DatasetMeta, Manifest, TipInfo } from "../data/load";
import type { MapData } from "../map/types";
import { useT, useUi } from "../state/store";
import { sidebarSlice } from "../state/viewSync";
import type { Coloring } from "../tree/colors";
import type { Column } from "../tree/columns";
import { valueLabel } from "../tree/continuous";
import { dateNote, rootYear, type DateNoteInput } from "../tree/dateNote";
import { isoDate, sliderExtent } from "../tree/dates";
import { hasFilters, keptNames, MISSING } from "../tree/filter";
import type { Axis, Layout } from "../tree/layout";
import type { BranchLabel } from "../state/store";
import type { PanelLayout } from "../state/view";
import type { Tree } from "../tree/parse";
import { Choice } from "./Choice";
import { DateField } from "./DateField";
import { DateSlider } from "./DateSlider";
import { Byline, Credits, DatasetPicker, Summary, WarningBanner } from "./DatasetFrame";
import { AUTHORS_KEY, FilterPanel } from "./FilterPanel";
import { Legend, TemporalLegend } from "./Legend";
import { genotypeKey, parseGenotypeKey, parsePositions } from "../tree/genotype";
import { biasedTrait, type SamplingSummary } from "../tree/sampling";
import { NUM_DATE, type TemporalColoring } from "../tree/temporal";
import { Icon } from "./Icon";
import { InfoTip } from "./InfoTip";
import { Search } from "./Search";

interface Props {
  manifest: Manifest;
  tree: Tree;
  tips: TipInfo | null;
  columns: ReadonlyMap<string, Column>;
  colorColumn: Column | null;
  coloring: Coloring | null;
  /** Cột đang chọn để tô màu tải không được. */
  colorError: boolean;
  onRetryColor(): void;
  tipVisible: Uint8Array;
  visibleCount: number;
  /** Hình học của bản đồ khi đã tải, để gọi tên các địa bàn đang lọc. */
  map: MapData | null;
  /** Dataset có cột địa bàn, tức là có bản đồ để bật, tắt. */
  mapAvailable: boolean;
  /** Các tip tạm của dataset: có bao nhiêu, có tải được không, và có đang bị bộ lọc che hết không. */
  /** `hiddenBy`: tiêu đề các cột đang lọc mà tip tạm không biết giá trị (tip tạm bị ẩn vì chúng). */
  provisional: { failed: boolean; total: number; unpublished: number; hiddenBy: string[]; onRetry(): void };
  /** Yêu cầu tải một cột (khi người xem chọn nó trong bảng lọc). */
  onNeedColumn(key: string): void;
  /** `tips.json` tải không được (P67, C4): báo và cho thử lại; `null` khi không có lỗi. */
  tipsFailed: { onRetry(): void } | null;
  slug: string;
  meta: DatasetMeta | null;
  /** Số mẫu Việt Nam trên cây; `null` khi chưa biết (cột quốc gia chưa tải). */
  homeCount: number | null;
  /** Cây lệch về Việt Nam ra sao (cột `role`); `null` khi chưa biết. */
  sampling: SamplingSummary | null;
  /** Cách trình bày ngày của dataset (Phase 62b): lý do riêng khiến ngày yếu, trục khi mở, cây toàn cầu. */
  dates: Pick<DateNoteInput, "caveat" | "defaultAxis" | "globalTreeUrl">;
  /** Các gen tô theo kiểu gen được, kèm độ dài (số codon, hay số nucleotide với `nuc`; `null` khi không biết). */
  genotypeGenes: GenotypeGene[];
  /** Các cột tách cây được (Phase 49), và cột đang chọn có tách được không. */
  explodeKeys: string[];
  explodeFailed: boolean;
  /** Mục "Metadata thêm" (kéo thả hay chọn file CSV, TSV; Phase 49). */
  droppedPanel: React.ReactNode;
  /** Mục "Tín hiệu giám sát" (Phase 75); không có tín hiệu nào thì mục này không hiện gì. */
  signalsPanel: React.ReactNode;
}

export interface GenotypeGene {
  name: string;
  length: number | null;
}

/** Giá trị của mục "Kiểu gen…" trong ô tô màu; không trùng khoá cột nào (khoá cột không có dấu `:`). */
const PICK_GENOTYPE = "pick:genotype";
/** Chờ người dùng ngừng gõ rồi mới đổi cách tô, như `debounce` 400 ms của Auspice. */
const GENOTYPE_DELAY = 400;

export function Sidebar({
  manifest,
  tree,
  tips,
  columns,
  colorColumn,
  coloring,
  colorError,
  onRetryColor,
  tipVisible,
  visibleCount,
  map,
  mapAvailable,
  provisional,
  onNeedColumn,
  tipsFailed,
  slug,
  meta,
  homeCount,
  sampling,
  dates,
  genotypeGenes,
  explodeKeys,
  explodeFailed,
  droppedPanel,
  signalsPanel,
}: Props) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  // Cả store trừ các trường đổi theo chuột: rê bản đồ không vẽ lại phần này (C10).
  const ui = useUi(useShallow(sidebarSlice));
  const genotype = ui.colorKey ? parseGenotypeKey(ui.colorKey) : null;
  // Đã chọn mục "Kiểu gen…" mà chưa gõ đủ gen và vị trí: cách tô chưa đổi.
  const [picking, setPicking] = useState(false);
  const colorInfo = manifest.columns.find((column) => column.key === ui.colorKey) ?? null;
  const treeRootYear = useMemo(() => rootYear(tree), [tree]);
  const note = dateNote({ ...dates, axis: ui.axis, layout: ui.layout, rootYear: treeRootYear });
  const colorId = useId();
  const tipLabelId = useId();
  const explodeId = useId();
  const fromId = useId();
  const toId = useId();

  // Khoảng ngày của các tip: ngày gợi ý trong hai ô ngày khi chưa lọc.
  const [firstDay, lastDay] = useMemo(() => {
    let low = Infinity;
    let high = -Infinity;
    for (let k = 0; k < tree.tipCount; k++) {
      const date = tree.numDate[tree.tipNode[k]];
      if (date < low) low = date;
      if (date > high) high = date;
    }
    return low <= high ? [isoDate(low), isoDate(high)] : ["", ""];
  }, [tree]);

  const { dateFrom, dateTo } = ui.filters;
  // Khoảng của thanh trượt và animation; cây không có ngày thì không có hai thứ đó.
  const extent = useMemo(() => sliderExtent(tree.numDate, tree.tipNode), [tree]);
  const typeDates = (from: string | null, to: string | null) => {
    if (ui.animation.playing) ui.pauseAnimation();
    ui.setDateRange(from, to);
  };
  // Cột từ điển đã tải (và tác giả), để ô tìm kiếm tìm theo giá trị; cùng tên của chúng.
  const searchColumns = useMemo(() => [...columns.values()], [columns]);
  const titles = useMemo(
    () =>
      new Map([
        ...manifest.columns.map((column): [string, string] => [column.key, column.title[lang]]),
        [AUTHORS_KEY, t("authors")] as [string, string],
      ]),
    [manifest, lang, t],
  );

  const filtered = [...ui.filters.values].filter(([, codes]) => codes.length > 0);
  const area = ui.filters.area;
  // Tên các địa bàn đang lọc; hình học chưa tải xong thì tạm hiện mã.
  const areaNames = area?.codes.map(
    (code) => map?.levels[area.level].find((candidate) => candidate.code === code)?.[lang] ?? code,
  );
  // Dải của bảng bản đồ và danh sách "Chỉ giữ mẫu này" (Phase 77): mỗi thứ một chip bỏ được, như bộ lọc địa bàn.
  const place = ui.filters.place;
  const keptNameList = keptNames(ui.filters.names, tree);
  const nameLabels = keptNameList.map((name) => tips?.displayName[tree.tipNames.indexOf(name)] ?? name);

  return (
    <aside className="sidebar">
      <div className="sidebar__summary">
        <div className="sidebar__top">
          <DatasetPicker slug={slug} />
          <button
            type="button"
            className="quiet sidebar__collapse"
            onClick={() => ui.setSidebarOpen(false)}
            aria-label={t("sidebarCollapse")}
            title={t("sidebarCollapse")}
          >
            <Icon name="chevronLeft" />
          </button>
        </div>
        <WarningBanner meta={meta} />
        <div className="sidebar__title">
          <h1>{manifest.dataset.title}</h1>
          <InfoTip topic={t("dataset")}>
            <Byline manifest={manifest} meta={meta} tree={tree} homeCount={homeCount} sampling={sampling} />
            <Credits authors={tips?.authors ?? null} />
          </InfoTip>
        </div>
        <Summary tree={tree} homeCount={homeCount} />
        <p className="sidebar__showing" aria-live="polite">
          {t("showing", { shown: visibleCount, total: tree.tipCount })}
        </p>
        {hasFilters(ui.filters, tree) && (
          <button type="button" className="quiet" onClick={ui.clearFilters}>
            {t("clearFilters")}
          </button>
        )}
        {(filtered.length > 0 || areaNames || place || nameLabels.length > 0) && (
          <ul className="chips">
            {place && (
              <li>
                <span>
                  {t("placeFilter")}: {t(place.kind === "foreign" ? "mapOutside" : "mapNoPlace")}
                </span>
                <button type="button" aria-label={t("removePlaceFilter")} onClick={() => ui.setPlace(null)}>
                  ×
                </button>
              </li>
            )}
            {nameLabels.length > 0 && (
              <li>
                <span>
                  {t("namesFilter")}: {nameLabels.join(", ")}
                </span>
                <button type="button" aria-label={t("removeNamesFilter")} onClick={() => ui.setNames([])}>
                  ×
                </button>
              </li>
            )}
            {areaNames && (
              <li>
                <span>
                  {t("areaFilter")}: {areaNames.join(", ")}
                </span>
                <button type="button" aria-label={t("removeAreaFilter")} onClick={ui.clearArea}>
                  ×
                </button>
              </li>
            )}
            {filtered.map(([key, codes]) => {
              const info = manifest.columns.find((column) => column.key === key);
              const column = columns.get(key);
              const title = info?.title[lang] ?? (key === AUTHORS_KEY ? t("authors") : key);
              const names = codes.map((code) =>
                code === MISSING ? t("missingValue") : column ? valueLabel(lang, column, code) : String(code),
              );
              return (
                <li key={key}>
                  <span>
                    {title}: {names.join(", ")}
                  </span>
                  <button
                    type="button"
                    aria-label={t("removeFilter", { column: title })}
                    onClick={() => ui.clearColumnFilter(key)}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <section>
        <Search tips={tips} tipNames={tree.tipNames} columns={searchColumns} titles={titles} />
        {/* Tên hiển thị và ghi công là thứ ô tìm cần trước tiên, nên lời báo đứng ngay dưới nó (P67, C4). */}
        {tipsFailed && (
          <div className="notice" role="alert">
            <p>{t("tipsFailed")}</p>
            <button type="button" onClick={tipsFailed.onRetry}>
              {t("retry")}
            </button>
          </div>
        )}
      </section>

      {droppedPanel}

      <section>
        <div className="section-head">
          <label htmlFor={colorId}>{t("colorBy")}</label>
          <InfoTip topic={t("colorBy")}>{t("legendHint")}</InfoTip>
        </div>
        <select
          id={colorId}
          value={picking && !genotype ? PICK_GENOTYPE : (ui.colorKey ?? "")}
          onChange={(event) => {
            const value = event.target.value;
            setPicking(value === PICK_GENOTYPE);
            if (value !== PICK_GENOTYPE) ui.setColorKey(value || null);
          }}
        >
          <option value="">{t("noColor")}</option>
          {manifest.columns.map((column) => (
            <option key={column.key} value={column.key}>
              {column.title[lang]}
            </option>
          ))}
          <option value={NUM_DATE}>{t("dateColoring")}</option>
          {genotype && (
            <option value={ui.colorKey!}>
              {t("genotypeAt", { gene: genotype.gene, position: genotype.positions.join(", ") })}
            </option>
          )}
          {genotypeGenes.length > 0 && <option value={PICK_GENOTYPE}>{t("genotypeOption")}</option>}
        </select>
        {(genotype || picking) && genotypeGenes.length > 0 && (
          <GenotypePicker genes={genotypeGenes} current={genotype} onPick={(key) => ui.setColorKey(key)} />
        )}
        {colorError && (
          <div className="notice" role="alert">
            <p>{t("columnLoadFailed")}</p>
            <button type="button" onClick={onRetryColor}>
              {t("retry")}
            </button>
          </div>
        )}
        {ui.colorKey !== null && !colorError && (!colorColumn || !coloring) && <p className="hint">{t("loading")}</p>}
        {colorColumn && coloring && <Legend column={colorColumn} coloring={coloring} tipVisible={tipVisible} />}
        {colorColumn && coloring && colorInfo && biasedTrait(colorInfo) && (
          <p className="caution" data-testid="inferred-trait-bias">
            <span>{t("inferredTraitShort", { title: colorInfo.title[lang] })}</span>
            <InfoTip topic={t("inferredTraitShort", { title: colorInfo.title[lang] })}>
              {t("inferredTraitBias", { title: colorInfo.title[lang] })}
            </InfoTip>
          </p>
        )}
        {ui.colorKey === NUM_DATE && coloring && "legend" in coloring && (
          <TemporalLegend legend={(coloring as TemporalColoring).legend} />
        )}
      </section>

      <section>
        <fieldset className="dates">
          <legend>{t("dateRange")}</legend>
          {extent && <DateSlider extent={extent} />}
          <div>
            <label htmlFor={fromId}>{t("dateFrom")}</label>
            <DateField
              id={fromId}
              value={dateFrom}
              hint={firstDay}
              lang={lang}
              onChange={(day) => typeDates(day, dateTo)}
            />
          </div>
          <div>
            <label htmlFor={toId}>{t("dateTo")}</label>
            <DateField
              id={toId}
              value={dateTo}
              hint={lastDay}
              lang={lang}
              onChange={(day) => typeDates(dateFrom, day)}
            />
          </div>
        </fieldset>
      </section>

      <FilterPanel manifest={manifest} columns={columns} tipVisible={tipVisible} onNeedColumn={onNeedColumn} />

      {(provisional.failed || provisional.total > 0) && (
        <section className="provisional">
          {provisional.failed ? (
            <div className="notice" role="alert">
              <p>{t("provisionalFailed")}</p>
              <button type="button" onClick={provisional.onRetry}>
                {t("retry")}
              </button>
            </div>
          ) : (
            <>
              <Choice<"shown" | "hidden">
                legend={t("provisional")}
                value={ui.showProvisional ? "shown" : "hidden"}
                options={[
                  ["shown", t("mapShown")],
                  ["hidden", t("mapHidden")],
                ]}
                onChange={(value) => ui.setShowProvisional(value === "shown")}
              />
              <p className="provisional__summary">
                <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
                  <path d="M7 1.5 12.5 7 7 12.5 1.5 7Z" />
                </svg>
                <span>
                  {t("provisionalSummary", { count: provisional.total })}
                  {provisional.unpublished > 0 && (
                    <> {t("provisionalUnpublished", { count: provisional.unpublished })}</>
                  )}
                </span>
                <InfoTip topic={t("provisional")}>{t("provisionalNote")}</InfoTip>
              </p>
              {provisional.hiddenBy.length > 0 && (
                <p className="hint" data-testid="provisional-hidden">
                  {t("provisionalFiltered", { columns: provisional.hiddenBy.join(", ") })}
                </p>
              )}
            </>
          )}
        </section>
      )}

      {signalsPanel}

      <section className="sidebar__view">
        <Choice<Layout>
          legend={t("layout")}
          value={ui.layout}
          options={[
            ["rect", t("layoutRect")],
            ["radial", t("layoutRadial")],
            ["clock", t("layoutClock")],
          ]}
          onChange={ui.setLayout}
        />
        {/* "Focus on selected" của Auspice (Phase 49): không có trục dọc không đơn vị ở bố cục clock. */}
        <div className="section-head">
          <label className="check">
            <input
              type="checkbox"
              checked={ui.focusSelected && ui.layout !== "clock"}
              disabled={ui.layout === "clock"}
              onChange={(event) => ui.setFocusSelected(event.target.checked)}
            />
            {ui.layout === "clock" ? t("focusSelectedUnavailable") : t("focusSelected")}
          </label>
          <InfoTip topic={t("focusSelected")}>{t("focusSelectedHint")}</InfoTip>
        </div>
        {explodeKeys.length > 0 && (
          // "Explode tree by" của Auspice (Phase 49): cột có giá trị ở cả node trong.
          <div className="sidebar__select">
            <label htmlFor={explodeId}>{t("explodeBy")}</label>
            <select
              id={explodeId}
              value={ui.explodeKey ?? ""}
              onChange={(event) => ui.setExplodeKey(event.target.value || null)}
            >
              <option value="">{t("explodeNone")}</option>
              {explodeKeys.map((key) => (
                <option key={key} value={key}>
                  {titles.get(key) ?? key}
                </option>
              ))}
            </select>
            {explodeFailed && (
              <p className="hint" role="status">
                {t("explodeFailed")}
              </p>
            )}
          </div>
        )}
        {/* Bố cục clock luôn đặt ngày theo trục ngang và độ phân kỳ theo trục dọc, như Auspice. */}
        {ui.layout !== "clock" && (
          <Choice<Axis>
            legend={t("axis")}
            value={ui.axis}
            options={[
              ["time", t("axisTime")],
              ["div", t("axisDiv")],
            ]}
            onChange={ui.setAxis}
          />
        )}
        {note && (
          <p className="caution" data-testid="date-note">
            <span>{t(note.short)}</span>
            <InfoTip topic={t(note.short)}>
              {note.lines.map((line) => (
                <p key={line.key}>{t(line.key, line.values)}</p>
              ))}
              {note.link && (
                <p>
                  <a href={note.link} target="_blank" rel="noopener noreferrer">
                    {t("dateNoteGlobalTree")}
                  </a>
                </p>
              )}
            </InfoTip>
          </p>
        )}
        {ui.layout === "clock" && (
          <>
            <Choice<"shown" | "hidden">
              legend={t("clockBranches")}
              value={ui.showBranches ? "shown" : "hidden"}
              options={[
                ["shown", t("shown")],
                ["hidden", t("hidden")],
              ]}
              onChange={(value) => ui.setShowBranches(value === "shown")}
            />
            <Choice<"shown" | "hidden">
              legend={t("clockRegression")}
              value={ui.showRegression ? "shown" : "hidden"}
              options={[
                ["shown", t("shown")],
                ["hidden", t("hidden")],
              ]}
              onChange={(value) => ui.setShowRegression(value === "shown")}
            />
          </>
        )}
        {(tree.branchLabels.clade.length > 0 || tree.branchLabels.aa.length > 0) && ui.layout === "rect" && (
          <Choice<BranchLabel>
            legend={t("branchLabels")}
            value={ui.branchLabel}
            options={[
              ...(tree.branchLabels.clade.length > 0
                ? [["clade", t("branchLabelClade")] as [BranchLabel, string]]
                : []),
              ...(tree.branchLabels.aa.length > 0 ? [["aa", t("branchLabelAa")] as [BranchLabel, string]] : []),
              ["none", t("labelNone")],
            ]}
            onChange={ui.setBranchLabel}
          />
        )}
        {(tree.branchLabels.clade.length > 0 || tree.branchLabels.aa.length > 0) &&
          ui.layout === "rect" &&
          ui.branchLabel !== "none" && (
            // "Show all labels" của Auspice (Phase 48).
            <label className="check">
              <input
                type="checkbox"
                checked={ui.showAllBranchLabels}
                onChange={(event) => ui.setShowAllBranchLabels(event.target.checked)}
              />
              {t("showAllBranchLabels")}
            </label>
          )}
        {ui.layout === "rect" && ui.axis === "time" && (
          <Choice<"shown" | "hidden">
            legend={t("dateConfidence")}
            value={ui.showConfidence ? "shown" : "hidden"}
            options={[
              ["shown", t("shown")],
              ["hidden", t("hidden")],
            ]}
            onChange={(value) => ui.setShowConfidence(value === "shown")}
          />
        )}
        <div className="sidebar__select">
          <label htmlFor={tipLabelId}>{t("tipLabels")}</label>
          <select id={tipLabelId} value={ui.tipLabel} onChange={(event) => ui.setTipLabel(event.target.value)}>
            <option value="name">{t("tipLabelName")}</option>
            {manifest.columns.map((column) => (
              <option key={column.key} value={column.key}>
                {column.title[lang]}
              </option>
            ))}
            <option value="none">{t("labelNone")}</option>
          </select>
        </div>
        {mapAvailable && (
          <Choice<"shown" | "hidden">
            legend={t("map")}
            value={ui.mapOpen ? "shown" : "hidden"}
            options={[
              ["shown", t("mapShown")],
              ["hidden", t("mapHidden")],
            ]}
            onChange={(value) => ui.setMapOpen(value === "shown")}
          />
        )}
        <Choice<"shown" | "hidden">
          legend={t("frequencies")}
          value={ui.frequenciesOpen ? "shown" : "hidden"}
          options={[
            ["shown", t("mapShown")],
            ["hidden", t("mapHidden")],
          ]}
          onChange={(value) => ui.setFrequenciesOpen(value === "shown")}
        />
        {ui.frequenciesOpen && (
          <Choice<"on" | "off">
            legend={t("frequencyNormalize")}
            value={ui.frequencyNormalized ? "on" : "off"}
            options={[
              ["on", t("frequencyNormalizeOn")],
              ["off", t("frequencyNormalizeOff")],
            ]}
            onChange={(value) => ui.setFrequencyNormalized(value === "on")}
          />
        )}
        <Choice<"shown" | "hidden">
          legend={t("entropy")}
          value={ui.entropyOpen ? "shown" : "hidden"}
          options={[
            ["shown", t("mapShown")],
            ["hidden", t("mapHidden")],
          ]}
          onChange={(value) => ui.setEntropyOpen(value === "shown")}
        />
        {/* `p=full`, `p=grid` của Auspice; "Lai" (P39) là mặc định (Phase 48). */}
        <Choice<PanelLayout>
          legend={t("panelLayout")}
          value={ui.panelLayout}
          options={[
            ["hybrid", t("panelLayoutHybrid")],
            ["full", t("panelLayoutFull")],
            ["grid", t("panelLayoutGrid")],
          ]}
          onChange={ui.setPanelLayout}
        />
      </section>
    </aside>
  );
}

/**
 * Mục "Kiểu gen…" của ô tô màu (`color-by.js` của Auspice, Phase 48): chọn gen, gõ vị trí; đủ và hợp lệ thì đổi cách
 * tô sau `GENOTYPE_DELAY`. Vị trí sai thì không đổi gì và báo dưới ô.
 */
function GenotypePicker({
  genes,
  current,
  onPick,
}: {
  genes: GenotypeGene[];
  current: { gene: string; positions: number[] } | null;
  onPick(key: string): void;
}) {
  const t = useT();
  const geneId = useId();
  const positionId = useId();
  const [gene, setGene] = useState(current?.gene ?? (genes.some((one) => one.name === "E") ? "E" : genes[0].name));
  const [text, setText] = useState(current ? current.positions.join(",") : "");
  // Cách tô đổi từ chỗ khác (bấm một thanh của panel đa dạng): hai ô theo nó.
  // Chỉnh ngay lúc render khi khoá đổi (cách React khuyên cho state đi theo prop), không phải mỗi lần `current` là
  // một đối tượng mới.
  const currentKey = current ? genotypeKey(current.gene, current.positions) : null;
  const [seenKey, setSeenKey] = useState(currentKey);
  if (currentKey !== seenKey) {
    setSeenKey(currentKey);
    if (current) {
      setGene(current.gene);
      setText(current.positions.join(","));
    }
  }
  const length = genes.find((one) => one.name === gene)?.length ?? null;
  const positions = parsePositions(text, length);
  const wanted = positions ? genotypeKey(gene, positions) : null;
  useEffect(() => {
    if (!wanted || wanted === currentKey) return;
    const timer = setTimeout(() => onPick(wanted), GENOTYPE_DELAY);
    return () => clearTimeout(timer);
  }, [wanted, currentKey, onPick]);

  return (
    <div className="genotype-picker">
      <label htmlFor={geneId}>{t("genotypeGene")}</label>
      <select id={geneId} value={gene} onChange={(event) => setGene(event.target.value)}>
        {genes.map((one) => (
          <option key={one.name} value={one.name}>
            {one.name}
          </option>
        ))}
      </select>
      <label htmlFor={positionId}>{t("genotypePositions")}</label>
      <input
        id={positionId}
        type="text"
        inputMode="numeric"
        value={text}
        placeholder={length ? t("genotypePositionHint", { gene, length }) : t("genotypePositionHintAny")}
        onChange={(event) => setText(event.target.value)}
        aria-invalid={text.trim() !== "" && !positions}
      />
      {text.trim() !== "" && !positions && (
        <p className="hint" role="status">
          {length ? t("genotypePositionsBad", { length }) : t("genotypePositionsBadAny")}
        </p>
      )}
    </div>
  );
}

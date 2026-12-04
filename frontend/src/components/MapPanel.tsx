import { useEffect, useMemo, useState, type KeyboardEvent } from "react";

import { formatNumber } from "../i18n";
import type { MapState } from "../map/load";
import {
  countAreas,
  coverage,
  defaultLevel,
  bandIndex,
  bandOfTip,
  foreignMask,
  homeMask,
  placeCodes,
  placeTips,
  type OpeningLevel,
} from "../map/placement";
import { makePies, pieRadius, slicePath, type Pie } from "../map/pies";
import { colorOf, EMPTY_COLOR, SCALE, scaleLabels } from "../map/scale";
import type { MapData, MapLevel } from "../map/types";
import { useT, useUi, type MapGrain, type ProvinceSet } from "../state/store";
import type { MapStyle } from "../state/view";
import type { Column } from "../tree/columns";
import { Choice } from "./Choice";
import { InfoTip } from "./InfoTip";
import { useSize } from "./useSize";

interface Props {
  state: MapState;
  onRetry(): void;
  /** Các cột địa bàn mà dataset có đã tải xong chưa; bản đồ chỉ vẽ khi đủ cả hình học lẫn các cột này. */
  places: "loading" | "ready" | "error";
  onRetryPlaces(): void;
  /** Cột mã tỉnh, cột mã vùng hoặc miền, và cột quốc gia của bản publish; `null` khi chưa tải hoặc không có. */
  unit: Column | null;
  region: Column | null;
  country: Column | null;
  /** Nước nhà của dataset (`homeCountry` của API): tên trong cột `country`. */
  homeCountry: string;
  tipVisible: Uint8Array;
  /** Tip tạm đang được hiện trên cây (công tắc bật): mã tỉnh, mã vùng, và tip nào qua bộ lọc; `null` khi không có. */
  provisional: ProvisionalPlaces | null;
  /** Cách tô đang dùng, cho biểu đồ tròn (Phase 47); `null` khi không tô màu: bản đồ tô theo số mẫu. */
  coloring: MapColoring | null;
  /** Số node của cây: bán kính của biểu đồ tròn tính theo nó, như Auspice. */
  nodeCount: number;
}

/** Màu của từng tip theo cách tô đang dùng (như `FrequencyCategories`), cộng phần riêng của bản đồ. */
export interface MapColoring {
  tipCodes: Int32Array;
  order: readonly number[];
  label(code: number): string;
  color(code: number): string;
  /** Mã của từng tip tạm (cùng thứ tự với `ProvisionalPlaces`), -1 là không có giá trị. */
  provisionalCodes: Int32Array | null;
  /** Cách tô liên tục (ngày): màu của từng tip và từng tip tạm; `null` là biểu đồ tròn. */
  continuous: { tipColor(tip: number): string; extraColor(index: number): string } | null;
}

const FULL_TURN = 2 * Math.PI;
/** Nền của địa bàn có mẫu khi bản đồ vẽ biểu đồ tròn: đủ đậm để thấy ranh giới, không tranh màu với lát. */
const PIE_GROUND = "#cfd8d4";
/** Số giá trị nhiều nhất ghi trong tooltip của một biểu đồ tròn. */
const TOOLTIP_SLICES = 5;

export interface ProvisionalPlaces {
  units: (string | null)[];
  regions: (string | null)[];
  visible: Uint8Array;
  /** 1 là mẫu của nước nhà (như `home` của tip build). */
  home: Uint8Array;
  /** 1 là mẫu biết chắc của một nước khác (như `foreignMask` của tip build; Phase 77). */
  abroad: Uint8Array;
}

const GRAIN_OF: Record<OpeningLevel, MapGrain> = { vn34: "province", region: "region", macro: "macro" };
const GRAIN_WORD = { macro: "byMacro", region: "byRegion", province: "byProvince" } as const;

/** Bảng bản đồ: mẫu của Việt Nam theo miền, vùng hoặc tỉnh; bấm vào một địa bàn để lọc cây theo nó. */
export function MapPanel({
  state,
  onRetry,
  places,
  onRetryPlaces,
  unit,
  region,
  country,
  homeCountry,
  tipVisible,
  provisional,
  coloring,
  nodeCount,
}: Props) {
  const t = useT();
  const failed = state.status === "error" || places === "error";

  return (
    <section className="map" aria-label={t("mapTitle")}>
      {(state.status !== "ready" || places !== "ready") && (
        <div className="panel__head">
          <h2>{t("mapTitle")}</h2>
        </div>
      )}
      {state.status === "error" && (
        <div className="notice" role="alert">
          <p>{t("mapLoadFailed")}</p>
          <button type="button" onClick={onRetry}>
            {t("retry")}
          </button>
        </div>
      )}
      {places === "error" && (
        <div className="notice" role="alert">
          <p>{t("mapDataFailed")}</p>
          <button type="button" onClick={onRetryPlaces}>
            {t("retry")}
          </button>
        </div>
      )}
      {!failed && (state.status !== "ready" || places !== "ready") && <p className="hint">{t("mapLoading")}</p>}
      {state.status === "ready" && places === "ready" && (
        <Figure
          map={state.data}
          unit={unit}
          region={region}
          country={country}
          homeCountry={homeCountry}
          tipVisible={tipVisible}
          provisional={provisional}
          coloring={coloring}
          nodeCount={nodeCount}
        />
      )}
    </section>
  );
}

interface FigureProps extends Pick<
  Props,
  "unit" | "region" | "country" | "homeCountry" | "tipVisible" | "provisional" | "coloring" | "nodeCount"
> {
  map: MapData;
}

function Figure({
  map,
  unit,
  region,
  country,
  homeCountry,
  tipVisible,
  provisional,
  coloring,
  nodeCount,
}: FigureProps) {
  const t = useT();
  const lang = useUi((ui) => ui.lang);
  const chosenGrain = useUi((ui) => ui.mapGrain);
  const provinceSet = useUi((ui) => ui.provinceSet);
  // Bản đồ hay danh sách địa bàn: chỉ một trong hai chiếm thân panel, nên panel không phải cuộn.
  const [view, setView] = useState<"map" | "list">("map");
  const [frameRef, size] = useSize<HTMLDivElement>();
  const areaFilter = useUi((ui) => ui.filters.area);
  const placeFilter = useUi((ui) => ui.filters.place);
  const setMapGrain = useUi((ui) => ui.setMapGrain);
  const setProvinceSet = useUi((ui) => ui.setProvinceSet);
  const toggleArea = useUi((ui) => ui.toggleArea);
  const togglePlace = useUi((ui) => ui.togglePlace);
  /** Địa bàn đang được rê chuột hoặc focus (chỉ số), -1 là không có. */
  const [active, setActive] = useState(-1);

  const home = useMemo(() => homeMask(country, homeCountry), [country, homeCountry]);
  // Mẫu biết chắc của nước khác: dải "ngoài nước nhà". Mẫu không có giá trị ở cột quốc gia không vào dải đó.
  const abroad = useMemo(() => foreignMask(country, homeCountry), [country, homeCountry]);

  // Cấp mở đầu: tính trên mọi tip, không theo bộ lọc, để bản đồ không tự đổi cấp khi người xem lọc.
  const openingGrain = useMemo(() => {
    const everyTip = new Uint8Array(tipVisible.length).fill(1);
    const placedAt = (level: MapLevel) => coverage(placeTips(map, level, unit, region), home, everyTip);
    const placed = {
      vn34: placedAt("vn34").placed,
      region: placedAt("region").placed,
      macro: placedAt("macro").placed,
    };
    return GRAIN_OF[defaultLevel(placed, placedAt("macro").home)];
  }, [map, unit, region, home, tipVisible.length]);

  const grain = chosenGrain ?? openingGrain;
  const level: MapLevel = grain === "province" ? provinceSet : grain;
  const areas = map.levels[level];

  const areaOfTip = useMemo(() => placeTips(map, level, unit, region), [map, level, unit, region]);
  // Mỗi tip không xếp được vào địa bàn nào đi vào một trong hai dải, nên mọi tip đang hiện đều được đếm đúng một lần
  // (M1). Hai dải mang chỉ số ngay sau các địa bàn của cấp, nên cùng dùng `countAreas` và `makePies`.
  const bandCount = areas.length + 2;
  const banded = useMemo(() => bandOfTip(areaOfTip, abroad, areas.length), [areaOfTip, abroad, areas.length]);
  // Tip tạm đang hiện trên cây được đếm cùng tip của build: số và màu của mỗi địa bàn gồm cả chúng.
  const provisionalAreas = useMemo(
    () => (provisional ? placeCodes(map, level, provisional.units, provisional.regions) : null),
    [map, level, provisional],
  );
  const provisionalBanded = useMemo(
    () => (provisional && provisionalAreas ? bandOfTip(provisionalAreas, provisional.abroad, areas.length) : null),
    [provisional, provisionalAreas, areas.length],
  );
  const provisionalCounts = useMemo(
    () => (provisional && provisionalBanded ? countAreas(provisionalBanded, bandCount, provisional.visible) : null),
    [provisional, provisionalBanded, bandCount],
  );
  const counts = useMemo(() => {
    const built = countAreas(banded, bandCount, tipVisible);
    if (!provisionalCounts) return built;
    return {
      total: built.total.map((count, index) => count + provisionalCounts.total[index]),
      visible: built.visible.map((count, index) => count + provisionalCounts.visible[index]),
    };
  }, [banded, bandCount, tipVisible, provisionalCounts]);
  // Câu tóm tắt đếm như các địa bàn: gồm cả tip tạm đang hiện.
  const placed = useMemo(() => {
    const built = coverage(areaOfTip, home, tipVisible);
    if (!provisional || !provisionalAreas) return built;
    const extra = coverage(provisionalAreas, home && provisional.home, provisional.visible);
    return {
      home: built.home === null ? null : built.home + (extra.home ?? 0),
      placed: built.placed + extra.placed,
    };
  }, [areaOfTip, home, tipVisible, provisional, provisionalAreas]);
  // Biểu đồ tròn theo màu đang tô (Phase 47): mặc định, như Auspice; không tô màu thì chỉ có bản đồ mật độ.
  const mapStyle = useUi((ui) => ui.mapStyle);
  const setMapStyle = useUi((ui) => ui.setMapStyle);
  const setMapEmphasis = useUi((ui) => ui.setMapEmphasis);
  const pieMode = mapStyle === "pie" && coloring !== null;
  const pies = useMemo((): (Pie | null)[] | null => {
    if (!pieMode || !coloring) return null;
    const extra =
      provisional && provisionalBanded && coloring.provisionalCodes
        ? { areaOf: provisionalBanded, visible: provisional.visible, codes: coloring.provisionalCodes }
        : null;
    return makePies({
      areaCount: bandCount,
      areaOfTip: banded,
      visible: tipVisible,
      codes: coloring.tipCodes,
      order: coloring.order,
      color: coloring.color,
      extra,
      continuous: coloring.continuous,
    });
  }, [pieMode, coloring, provisional, provisionalBanded, bandCount, banded, tipVisible]);
  const visibleTips = useMemo(() => tipVisible.reduce((sum, shown) => sum + shown, 0), [tipVisible]);
  // Hình lớn vẽ trước, hình nhỏ nằm trên: hình nhỏ cạnh một hình lớn vẫn thấy và rê chuột được.
  const pieOrder = useMemo(
    () =>
      pies
        ? areas
            .map((_, index) => index)
            .filter((index) => pies[index] !== null)
            .sort((a, b) => pies[b]!.count - pies[a]!.count)
        : [],
    [pies, areas],
  );

  // Rê một địa bàn (hay biểu đồ của nó): tip của nó to lên trên cây, như `updateTipRadii({ geoFilter })` của Auspice.
  useEffect(() => {
    if (active < 0) {
      setMapEmphasis(null);
      return;
    }
    const tips = new Uint8Array(areaOfTip.length);
    for (let tip = 0; tip < tips.length; tip++) if (areaOfTip[tip] === active) tips[tip] = 1;
    setMapEmphasis(tips);
  }, [active, areaOfTip, setMapEmphasis]);
  useEffect(() => () => setMapEmphasis(null), [setMapEmphasis]);

  /** Tên của một lát trong tooltip và trong thuộc tính `data-value`; `""` là không có giá trị. */
  const sliceValue = (code: number) => (code < 0 || !coloring ? "" : coloring.label(code));

  const selected = areaFilter?.level === level ? areaFilter.codes : [];
  // Bộ lọc đặt ở một cấp khác (chọn một miền rồi xem theo tỉnh): các địa bàn của nó không có hình ở cấp này.
  const context =
    areaFilter && areaFilter.level !== level
      ? map.levels[areaFilter.level].filter((area) => areaFilter.codes.includes(area.code))
      : [];

  const words = { level: t(GRAIN_WORD[grain]) };
  const name = (index: number) => areas[index][lang];
  /** ", trong đó 2 tạm" khi trong số mẫu đang hiện của địa bàn có tip tạm. */
  const provisionalNote = (index: number) => {
    const shown = provisionalCounts?.visible[index] ?? 0;
    return shown > 0 ? t("areaProvisional", { count: shown }) : "";
  };
  /** "12 mẫu", hoặc "3 trong 12 mẫu" khi bộ lọc đang giấu bớt. */
  const amount = (index: number) =>
    (counts.visible[index] === counts.total[index]
      ? t("samplesCount", { count: counts.total[index] })
      : t("samplesCountOf", { shown: counts.visible[index], count: counts.total[index] })) + provisionalNote(index);
  const describe = (index: number) =>
    (counts.visible[index] === counts.total[index]
      ? t("areaSamples", { name: name(index), count: counts.total[index] })
      : t("areaSamplesOf", { name: name(index), shown: counts.visible[index], count: counts.total[index] })) +
    provisionalNote(index);
  // Hai dải mẫu không nằm trên hình: nhãn, chỉ số trong `counts` và `pies`.
  const bands = (["foreign", "unplaced"] as const).map((kind) => ({
    kind,
    index: bandIndex(areas.length, kind),
    label: t(kind === "foreign" ? "mapOutside" : "mapNoPlace"),
  }));
  const shownBands = bands.filter((band) => counts.total[band.index] > 0);
  const countText = (index: number) =>
    counts.visible[index] === counts.total[index]
      ? formatNumber(lang, counts.total[index])
      : `${formatNumber(lang, counts.visible[index])} / ${formatNumber(lang, counts.total[index])}`;
  const onKey = (event: KeyboardEvent, code: string) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    toggleArea(level, code);
  };

  // Danh sách địa bàn có mẫu, nhiều mẫu đang hiện nhất đứng trước.
  const listed = areas
    .map((_, index) => index)
    .filter((index) => counts.total[index] > 0)
    .sort(
      (a, b) =>
        counts.visible[b] - counts.visible[a] ||
        counts.total[b] - counts.total[a] ||
        name(a).localeCompare(name(b), lang),
    );
  const labels = scaleLabels(lang);
  const summary =
    placed.home === null
      ? t("mapPlacedOnly", { placed: placed.placed, ...words })
      : t("mapPlacedShort", { placed: placed.placed, home: placed.home, ...words });

  // Bản đồ lấp khung theo cả hai chiều mà giữ tỉ lệ: khung vẽ đo bằng `useSize`, hình vừa khít theo chiều hẹp hơn, nên
  // các toạ độ phần trăm (hộp chú thích, test) vẫn tính theo đúng khung của hình.
  const scale = size.width > 0 && size.height > 0 ? Math.min(size.width / map.width, size.height / map.height) : 0;

  return (
    <>
      <div className="panel__head">
        <h2>{t("mapTitle")}</h2>
        <InfoTip topic={t("mapTitle")}>
          <p className="map__coverage">
            {placed.home === null
              ? t("mapPlacedOnly", { placed: placed.placed, ...words })
              : t("mapPlaced", { placed: placed.placed, home: placed.home, ...words })}{" "}
            {placed.home !== null &&
              placed.home > placed.placed &&
              t("mapUnplaced", { count: placed.home - placed.placed })}
          </p>
          {grain === "province" && <p>{t(provinceSet === "vn34" ? "setCurrentHint" : "setOldHint")}</p>}
          {pieMode && <p>{t("mapPieNote")}</p>}
          <p>{t("mapListHint")}</p>
          <p>{t("mapNote")}</p>
          <p>{t("mapCredit")}</p>
        </InfoTip>
        <Choice<"map" | "list">
          compact
          legend={t("mapView")}
          value={view}
          options={[
            ["map", t("mapViewMap")],
            ["list", t("mapViewList")],
          ]}
          onChange={setView}
        />
      </div>
      <div className="panel__tools">
        <Choice<MapGrain>
          compact
          legend={t("mapGrain")}
          value={grain}
          options={[
            ["macro", t("grainMacro")],
            ["region", t("grainRegion")],
            ["province", t("grainProvince")],
          ]}
          onChange={setMapGrain}
        />
        {grain === "province" && (
          <Choice<ProvinceSet>
            compact
            legend={t("provinceSet")}
            value={provinceSet}
            options={[
              ["vn34", t("setCurrent")],
              ["vn63", t("setOld")],
            ]}
            onChange={setProvinceSet}
          />
        )}
        {coloring && (
          <Choice<MapStyle>
            compact
            legend={t("mapStyle")}
            value={mapStyle}
            options={[
              ["pie", t("mapStylePie")],
              ["density", t("mapStyleDensity")],
            ]}
            onChange={setMapStyle}
          />
        )}
      </div>

      {view === "map" && (
        <div className="map__frame" ref={frameRef}>
          <div
            className="map__figure"
            style={scale > 0 ? { width: map.width * scale, height: map.height * scale } : { visibility: "hidden" }}
          >
            <svg
              className="map__svg"
              viewBox={`0 0 ${map.width} ${map.height}`}
              role="group"
              aria-label={t("mapOf", words)}
              data-level={level}
            >
              {areas.map((area, index) => {
                const has = counts.total[index] > 0;
                // Biểu đồ tròn mang màu; nền chỉ cho thấy địa bàn nào có mẫu.
                const color = pieMode ? (has ? PIE_GROUND : EMPTY_COLOR) : colorOf(counts.visible[index]);
                const interactive = has
                  ? {
                      role: "button",
                      tabIndex: 0,
                      "aria-pressed": selected.includes(area.code),
                      "aria-label": describe(index),
                      onClick: () => toggleArea(level, area.code),
                      onKeyDown: (event: KeyboardEvent) => onKey(event, area.code),
                      onFocus: () => setActive(index),
                      onBlur: () => setActive(-1),
                    }
                  : { "aria-hidden": true };
                return (
                  <g
                    key={area.code}
                    className={has ? "map__area map__area--has" : "map__area"}
                    data-code={area.code}
                    data-shown={counts.visible[index]}
                    data-total={counts.total[index]}
                    onPointerEnter={() => setActive(index)}
                    onPointerLeave={() => setActive((current) => (current === index ? -1 : current))}
                    {...interactive}
                  >
                    <path className="map__shape" d={area.d} fill={color} />
                    {area.dots && (
                      // Chấm của địa bàn không có mẫu dùng màu xám của CSS: màu đất trống quá nhạt để thấy trên biển.
                      <path
                        className="map__dots"
                        d={area.dots}
                        style={color === EMPTY_COLOR ? undefined : { stroke: color }}
                      />
                    )}
                  </g>
                );
              })}
              {pies &&
                scale > 0 &&
                pieOrder.map((index) => {
                  const area = areas[index];
                  const pie = pies[index]!;
                  // Bán kính tính bằng pixel trên màn hình như Auspice, đổi sang đơn vị của hình.
                  const r = pieRadius(pie.count, visibleTips, nodeCount) / scale;
                  const [cx, cy] = area.at;
                  return (
                    <g
                      key={area.code}
                      className="map__pie"
                      data-code={area.code}
                      data-count={pie.count}
                      aria-hidden="true"
                      onPointerEnter={() => setActive(index)}
                      onPointerLeave={() => setActive((current) => (current === index ? -1 : current))}
                      onClick={() => toggleArea(level, area.code)}
                    >
                      {pie.mean !== null ? (
                        <circle className="map__mean" cx={cx} cy={cy} r={r} fill={pie.mean} stroke={pie.mean} />
                      ) : (
                        pie.slices.map((slice) => {
                          const shape = {
                            className: "map__slice",
                            "data-value": sliceValue(slice.code),
                            "data-count": slice.count,
                            fill: slice.color,
                            stroke: slice.color,
                          };
                          return slice.end - slice.start > FULL_TURN - 1e-9 ? (
                            <circle key={slice.code} cx={cx} cy={cy} r={r} {...shape} />
                          ) : (
                            <path key={slice.code} d={slicePath(cx, cy, r, slice.start, slice.end)} {...shape} />
                          );
                        })
                      )}
                    </g>
                  );
                })}
              {/* Đường viền của địa bàn đang chọn và đang trỏ tới vẽ đè lên trên, để không bị địa bàn bên cạnh che. */}
              {areas.map(
                (area, index) =>
                  (selected.includes(area.code) || index === active) && (
                    <path
                      key={area.code}
                      className={index === active ? "map__outline map__outline--active" : "map__outline"}
                      d={area.d + (area.dots ?? "")}
                    />
                  ),
              )}
              {/* Đường bao nét đứt của địa bàn đang lọc ở cấp khác, để thấy các số trên bản đồ đang bị giới hạn ở đâu. */}
              {context.map((area) => (
                <path key={area.code} className="map__outline map__outline--context" d={area.d} />
              ))}
              {map.labels.map((label) => (
                <text key={label.vi} className="map__label" x={label.at[0]} y={label.at[1] - 14} aria-hidden="true">
                  {label[lang]}
                </text>
              ))}
            </svg>
            {active >= 0 && (
              <div
                className={areas[active].at[0] > map.width * 0.55 ? "tooltip tooltip--left" : "tooltip"}
                style={{
                  left: `${(areas[active].at[0] / map.width) * 100}%`,
                  top: `${(areas[active].at[1] / map.height) * 100}%`,
                }}
              >
                <strong className="tooltip__name">{name(active)}</strong>
                <span>{counts.total[active] > 0 ? amount(active) : t("areaEmpty")}</span>
                {pies?.[active] && pies[active]!.mean === null && (
                  <ul className="tooltip__slices">
                    {[...pies[active]!.slices]
                      .sort((a, b) => b.count - a.count)
                      .slice(0, TOOLTIP_SLICES)
                      .map((slice) => (
                        <li key={slice.code}>
                          <i className="swatch" style={{ background: slice.color }} />
                          {sliceValue(slice.code) || t("missingValue")}: {formatNumber(lang, slice.count)}
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            )}
          </div>
          {!pieMode && (
            <div className="map__scale">
              <span>{t("mapScale")}</span>
              <ol>
                {SCALE.map((step, index) => (
                  <li key={step.from}>
                    <i className="swatch" style={{ background: step.color }} />
                    {labels[index]}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}

      {view === "list" && (
        <div className="map__listbox">
          {listed.length === 0 ? (
            <p className="hint">{t("areaEmpty")}</p>
          ) : (
            <table className="map__list">
              <caption className="visually-hidden">{t("mapList")}</caption>
              <thead className="visually-hidden">
                <tr>
                  <th scope="col">{t("mapArea")}</th>
                  <th scope="col">{t("mapCount")}</th>
                </tr>
              </thead>
              <tbody>
                {listed.map((index) => (
                  <tr key={areas[index].code}>
                    <th scope="row">
                      <button
                        type="button"
                        className="map__row"
                        aria-pressed={selected.includes(areas[index].code)}
                        onClick={() => toggleArea(level, areas[index].code)}
                      >
                        {pies?.[index] ? (
                          <PieMix pie={pies[index]!} />
                        ) : (
                          <i className="swatch" style={{ background: colorOf(counts.visible[index]) }} />
                        )}
                        {name(index)}
                      </button>
                    </th>
                    <td>{countText(index)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {shownBands.length > 0 && (
        <div className="map__bands">
          <h3 className="map__bandsHead">
            {t("mapBands")}
            <InfoTip topic={t("mapBands")}>
              <p>{t("mapBandsHint")}</p>
            </InfoTip>
          </h3>
          <ul>
            {shownBands.map((band) => (
              <li key={band.kind}>
                <button
                  type="button"
                  className="map__row map__band"
                  data-band={band.kind}
                  data-shown={counts.visible[band.index]}
                  data-total={counts.total[band.index]}
                  aria-pressed={placeFilter?.kind === band.kind}
                  onClick={() => togglePlace(band.kind, level)}
                >
                  {pies?.[band.index] ? (
                    <PieMix pie={pies[band.index]!} />
                  ) : (
                    <i className="swatch" style={{ background: colorOf(counts.visible[band.index]) }} />
                  )}
                  <span className="map__bandName">{band.label}</span>
                  <span className="map__bandCount">{countText(band.index)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="map__foot">
        <p className="map__summary" aria-live="polite">
          {summary}
        </p>
        {view === "map" && <p className="map__credit">{t("mapCreditShort")}</p>}
      </div>
    </>
  );
}

/** Dải màu nhỏ theo các lát của biểu đồ, cho chế độ "Danh sách". */
function PieMix({ pie }: { pie: Pie }) {
  if (pie.mean !== null) return <i className="swatch" style={{ background: pie.mean }} />;
  return (
    <i className="map__mix" aria-hidden="true">
      {pie.slices.map((slice) => (
        <i key={slice.code} style={{ background: slice.color, flexGrow: slice.count }} />
      ))}
    </i>
  );
}

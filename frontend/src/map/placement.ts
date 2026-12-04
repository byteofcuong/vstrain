import type { Column } from "../tree/columns";
import type { AreaFilter, PlaceFilter } from "../tree/filter";
import type { MapData, MapLevel } from "./types";

/**
 * Xếp tip vào địa bàn của bản đồ. Mỗi tip có tối đa một mã tỉnh (cột `unit`: `vn63:…` hoặc `vn34:…` tuỳ ngày lấy
 * mẫu) và một mã vùng hoặc miền (cột `region`: `vnr:…` hoặc `vnm:…`). Ở mỗi cấp, tip được xếp vào địa bàn chứa
 * nơi đã biết của nó; biết chưa đủ mịn cho cấp đó thì không xếp, không đoán.
 */

/** Các cấp để chọn cấp mở đầu, từ mịn tới thô. Cấp tỉnh ở đây là bộ 34, bộ đang có hiệu lực. */
const OPENING_LEVELS = ["vn34", "region", "macro"] as const;
export type OpeningLevel = (typeof OPENING_LEVELS)[number];

/**
 * Bảng tra của một cấp: mã địa bàn trong các cột → chỉ số địa bàn ở cấp đó. Mã không có trong bảng là mã không
 * xếp được ở cấp này.
 */
function lookup(map: MapData, level: MapLevel): { units: Map<string, number>; regions: Map<string, number> } {
  const indexOf = new Map(map.levels[level].map((area, index) => [area.code, index]));
  const units = new Map<string, number>();
  const regions = new Map<string, number>();
  const macroOfRegion = new Map(map.levels.region.map((area) => [area.code, area.parent]));
  /** Địa bàn ở cấp này chứa một tỉnh bộ 63. */
  const containing = (province: MapData["levels"]["vn63"][number]): string | undefined => {
    if (level === "vn63") return province.code;
    if (level === "vn34") return province.successor;
    return level === "region" ? province.parent : macroOfRegion.get(province.parent ?? "");
  };
  const set = (table: Map<string, number>, code: string, target: string | undefined) => {
    const index = target === undefined ? undefined : indexOf.get(target);
    if (index !== undefined) table.set(code, index);
  };

  for (const province of map.levels.vn63) set(units, province.code, containing(province));
  for (const unit of map.levels.vn34) {
    if (level === "vn34") {
      set(units, unit.code, unit.code);
    } else if (level !== "vn63") {
      // Đơn vị bộ 34 nằm trong một vùng (hay miền) chỉ khi mọi tỉnh gộp vào nó đều nằm trong vùng (miền) đó.
      const homes = new Set(map.levels.vn63.filter((province) => province.successor === unit.code).map(containing));
      if (homes.size === 1) set(units, unit.code, [...homes][0]);
    }
  }
  if (level === "region" || level === "macro") {
    for (const region of map.levels.region) set(regions, region.code, level === "region" ? region.code : region.parent);
  }
  if (level === "macro") {
    for (const macro of map.levels.macro) set(regions, macro.code, macro.code);
  }
  return { units, regions };
}

/**
 * Địa bàn của từng tip ở một cấp: chỉ số trong `map.levels[level]`, hoặc -1 khi không xếp được. Mã tỉnh được xét
 * trước cột vùng, để số của một vùng luôn gồm đủ số của các tỉnh trong nó.
 */
export function placeTips(map: MapData, level: MapLevel, unit: Column | null, region: Column | null): Int32Array {
  const tipCount = unit?.tipCodes.length ?? region?.tipCodes.length ?? 0;
  const { units, regions } = lookup(map, level);
  // Đổi bảng tra theo mã thành bảng tra theo chỉ số giá trị của từng cột, để vòng lặp trên tip chỉ đọc mảng số.
  const table = (column: Column | null, known: Map<string, number>) =>
    column ? Int32Array.from(column.values, (value) => known.get(value) ?? -1) : new Int32Array(0);
  const ofUnit = table(unit, units);
  const ofRegion = table(region, regions);

  const tips = new Int32Array(tipCount).fill(-1);
  for (let k = 0; k < tipCount; k++) {
    const unitCode = unit ? unit.tipCodes[k] : -1;
    if (unitCode >= 0) tips[k] = ofUnit[unitCode];
    if (tips[k] < 0) {
      const regionCode = region ? region.tipCodes[k] : -1;
      if (regionCode >= 0) tips[k] = ofRegion[regionCode];
    }
  }
  return tips;
}

/**
 * Địa bàn của từng mục từ mã tỉnh và mã vùng của nó, theo cùng luật với `placeTips`: tỉnh trước, vùng sau; -1 khi
 * không xếp được. Dùng cho tip tạm, thứ không có mặt trong các cột của build.
 */
export function placeCodes(
  map: MapData,
  level: MapLevel,
  units: readonly (string | null)[],
  regions: readonly (string | null)[],
): Int32Array {
  const { units: ofUnit, regions: ofRegion } = lookup(map, level);
  return Int32Array.from(units, (unit, k) => {
    const byUnit = unit === null ? undefined : ofUnit.get(unit);
    if (byUnit !== undefined) return byUnit;
    const region = regions[k];
    return (region === null || region === undefined ? undefined : ofRegion.get(region)) ?? -1;
  });
}

/** Số tip của từng địa bàn: tất cả (`total`) và số còn hiện sau các bộ lọc (`visible`). */
export function countAreas(
  areaOfTip: Int32Array,
  areaCount: number,
  tipVisible: Uint8Array,
): { total: Int32Array; visible: Int32Array } {
  const total = new Int32Array(areaCount);
  const visible = new Int32Array(areaCount);
  for (let k = 0; k < areaOfTip.length; k++) {
    const area = areaOfTip[k];
    if (area < 0) continue;
    total[area]++;
    if (tipVisible[k]) visible[area]++;
  }
  return { total, visible };
}

/** Mặt nạ theo tip: 1 là tip của nước nhà. `null` khi dataset không có cột quốc gia. */
export function homeMask(country: Column | null, name: string): Uint8Array | null {
  if (!country) return null;
  const code = country.values.indexOf(name);
  return Uint8Array.from(country.tipCodes, (tipCode) => (code >= 0 && tipCode === code ? 1 : 0));
}

/**
 * Mặt nạ theo tip: 1 là tip **biết chắc** của một nước khác (cột quốc gia có giá trị, khác nước nhà). `null` khi
 * dataset không có cột quốc gia. Khác `homeMask`: mẫu không có giá trị ở cột đó không phải là 1 ở cả hai mặt nạ.
 */
export function foreignMask(country: Column | null, name: string): Uint8Array | null {
  if (!country) return null;
  const code = country.values.indexOf(name);
  return Uint8Array.from(country.tipCodes, (tipCode) => (tipCode >= 0 && tipCode !== code ? 1 : 0));
}

/**
 * Trong các tip đang hiện: bao nhiêu tip của nước nhà (`home`, `null` khi không biết), và bao nhiêu trong số đó
 * xếp được vào một địa bàn ở cấp đang xem (`placed`). Không biết tip nào của nước nhà thì đếm mọi tip xếp được.
 */
export function coverage(
  areaOfTip: Int32Array,
  home: Uint8Array | null,
  tipVisible: Uint8Array,
): { home: number | null; placed: number } {
  let homeCount = 0;
  let placed = 0;
  for (let k = 0; k < tipVisible.length; k++) {
    if (!tipVisible[k] || (home !== null && !home[k])) continue;
    homeCount++;
    if (k < areaOfTip.length && areaOfTip[k] >= 0) placed++;
  }
  return { home: home === null ? null : homeCount, placed };
}

/** Mặt nạ theo tip: 1 là tip được xếp vào một trong các địa bàn đã chọn (chỉ số địa bàn). */
export function areaMask(areaOfTip: Int32Array, selected: readonly number[]): Uint8Array {
  const chosen = new Set(selected);
  return Uint8Array.from(areaOfTip, (area) => (chosen.has(area) ? 1 : 0));
}

/**
 * Chỉ số của hai dải mẫu không nằm trên bản đồ (Phase 77), đặt ngay sau các địa bàn của cấp đang xem: bảng bản đồ
 * đếm và vẽ chúng bằng chính `countAreas` và `makePies` của các địa bàn.
 */
export function bandIndex(areaCount: number, kind: PlaceFilter["kind"]): number {
  return areaCount + (kind === "foreign" ? 0 : 1);
}

/**
 * Như `areaOfTip`, nhưng tip không xếp được vào địa bàn nào đi vào một trong hai dải: mẫu của một nước khác, hay mẫu
 * không rõ nơi. Mẫu không có giá trị ở cột quốc gia **không** vào dải "ngoài nước nhà" (không biết thì không khẳng
 * định), nên nó vào dải "không rõ nơi" cùng mẫu Việt Nam chưa phân giải tới cấp đang xem; cột quốc gia không có
 * (`abroad` là `null`) thì mọi tip không xếp được vào dải ấy.
 */
export function bandOfTip(areaOfTip: Int32Array, abroad: Uint8Array | null, areaCount: number): Int32Array {
  const foreign = bandIndex(areaCount, "foreign");
  const unplaced = bandIndex(areaCount, "unplaced");
  return Int32Array.from(areaOfTip, (area, tip) =>
    area >= 0 ? area : abroad !== null && abroad[tip] ? foreign : unplaced,
  );
}

/** Mặt nạ của bộ lọc theo dải cho tip của build: 1 là tip thuộc dải, ở cấp của bộ lọc. */
export function placeMask(
  map: MapData,
  place: PlaceFilter,
  unit: Column | null,
  region: Column | null,
  home: Uint8Array | null,
): Uint8Array {
  const areaCount = map.levels[place.level].length;
  const banded = bandOfTip(placeTips(map, place.level, unit, region), home, areaCount);
  return areaMask(banded, [bandIndex(areaCount, place.kind)]);
}

/** Mặt nạ của bộ lọc theo dải cho các mục có mã tỉnh, mã vùng (tip tạm), như `placeMask` với tip của build. */
export function codesPlaceMask(
  map: MapData,
  place: PlaceFilter,
  units: readonly (string | null)[],
  regions: readonly (string | null)[],
  home: Uint8Array | null,
): Uint8Array {
  const areaCount = map.levels[place.level].length;
  const banded = bandOfTip(placeCodes(map, place.level, units, regions), home, areaCount);
  return areaMask(banded, [bandIndex(areaCount, place.kind)]);
}

/** Mặt nạ của bộ lọc theo địa bàn: 1 là tip được xếp vào một trong các địa bàn đã chọn, ở cấp của bộ lọc. */
export function selectionMask(map: MapData, area: AreaFilter, unit: Column | null, region: Column | null): Uint8Array {
  const selected = area.codes.map((code) => map.levels[area.level].findIndex((candidate) => candidate.code === code));
  return areaMask(
    placeTips(map, area.level, unit, region),
    selected.filter((index) => index >= 0),
  );
}

/**
 * Cấp mà bản đồ mở đầu: cấp mịn nhất xếp được ít nhất một nửa số tip của nước nhà; không cấp nào đạt thì lấy cấp
 * xếp được nhiều nhất (bằng nhau thì lấy cấp mịn hơn). Không biết số tip của nước nhà thì so với cấp xếp được
 * nhiều nhất.
 */
export function defaultLevel(placed: Record<OpeningLevel, number>, home: number | null): OpeningLevel {
  const most = Math.max(...OPENING_LEVELS.map((level) => placed[level]));
  const whole = home ?? most;
  const enough = OPENING_LEVELS.find((level) => whole > 0 && placed[level] * 2 >= whole);
  return enough ?? OPENING_LEVELS.find((level) => placed[level] === most)!;
}

/** Mặt nạ của bộ lọc theo địa bàn cho các mục có mã tỉnh, mã vùng (tip tạm), như `selectionMask` với tip của build. */
export function codesSelectionMask(
  map: MapData,
  area: AreaFilter,
  units: readonly (string | null)[],
  regions: readonly (string | null)[],
): Uint8Array {
  const selected = area.codes.map((code) => map.levels[area.level].findIndex((candidate) => candidate.code === code));
  return areaMask(placeCodes(map, area.level, units, regions), selected);
}

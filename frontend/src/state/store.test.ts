import { beforeEach, describe, expect, it } from "vitest";

import { NO_FILTERS } from "../tree/filter";
import { useUi } from "./store";

/**
 * Hai bộ lọc thêm ở Phase 77 (`specs/SPEC-viewer-bo-loc.md`): dải của bảng bản đồ (loại nhau với bộ lọc theo địa
 * bàn, M2) và "Chỉ giữ mẫu này" (M4). Store là nơi duy nhất biết luật loại nhau ấy.
 */
describe("bộ lọc theo dải và theo mẫu lẻ trong store", () => {
  beforeEach(() => {
    useUi.setState({ filters: NO_FILTERS });
  });

  it("bật, đổi rồi tắt một dải (M2)", () => {
    const { togglePlace } = useUi.getState();
    togglePlace("foreign", "vn63");
    expect(useUi.getState().filters.place).toEqual({ kind: "foreign", level: "vn63" });
    // Dải khác: thay cả bộ lọc, không cộng thêm.
    togglePlace("unplaced", "vn63");
    expect(useUi.getState().filters.place).toEqual({ kind: "unplaced", level: "vn63" });
    // Bấm lại đúng dải đang lọc: bỏ lọc.
    togglePlace("unplaced", "vn63");
    expect(useUi.getState().filters.place).toBeNull();
  });

  it("chọn một dải thì bỏ bộ lọc theo địa bàn, và ngược lại (M2)", () => {
    const { togglePlace, toggleArea, setPlace } = useUi.getState();
    toggleArea("vn63", "VN-SG");
    togglePlace("foreign", "vn63");
    expect(useUi.getState().filters.area).toBeNull();
    expect(useUi.getState().filters.place).toEqual({ kind: "foreign", level: "vn63" });

    toggleArea("vn63", "VN-SG");
    expect(useUi.getState().filters.place).toBeNull();
    expect(useUi.getState().filters.area).toEqual({ level: "vn63", codes: ["VN-SG"] });

    // Bỏ dải (không đặt dải nào) thì bộ lọc theo địa bàn ở lại.
    setPlace(null);
    expect(useUi.getState().filters.area).toEqual({ level: "vn63", codes: ["VN-SG"] });
  });

  it('thêm rồi bỏ một mẫu khỏi "Chỉ giữ mẫu này" (M4)', () => {
    const { toggleName } = useUi.getState();
    toggleName("S0000042");
    toggleName("S0000043");
    expect(useUi.getState().filters.names).toEqual(["S0000042", "S0000043"]);
    // Bấm lại một mẫu đã chọn: bỏ đúng mẫu đó, các mẫu khác ở lại.
    toggleName("S0000042");
    expect(useUi.getState().filters.names).toEqual(["S0000043"]);
  });
});

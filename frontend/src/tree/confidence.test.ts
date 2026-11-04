import { describe, expect, it } from "vitest";

import { MESSAGE_KEYS } from "../i18n";
import { qcKey } from "./confidence";

describe("confidence of a provisional tip", () => {
  it("names each QC status Nextclade gives, and says when there is none", () => {
    expect(["good", "mediocre", "bad"].map(qcKey)).toEqual(["qc_good", "qc_mediocre", "qc_bad"]);
    expect(qcKey(null)).toBe("qc_none");
    expect(qcKey("excellent")).toBe("qc_none");
    for (const key of ["qc_good", "qc_mediocre", "qc_bad", "qc_none", "uncertainTag", "uncertainNote"]) {
      expect(MESSAGE_KEYS).toContain(key);
    }
  });
});

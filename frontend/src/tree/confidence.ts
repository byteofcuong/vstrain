// Chỉ báo tin cậy của một tip tạm (Phase 55): QC của Nextclade, cành gắn và nhãn "vị trí không chắc". Backend tính
// `uncertain` theo ngưỡng của từng cây (`app/submissions/confidence.py`); ở đây chỉ chọn câu chữ.

export interface Confidence {
  qcStatus: string | null;
  branchSubstitutions: number;
  uncertain: boolean;
}

/** Khoá câu chữ cho trạng thái QC; `null` (gắn trước khi có QC, hay mầm bệnh không có QC) thì là "không có". */
export function qcKey(status: string | null): "qc_good" | "qc_mediocre" | "qc_bad" | "qc_none" {
  return status === "good" || status === "mediocre" || status === "bad" ? `qc_${status}` : "qc_none";
}

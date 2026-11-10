import type { ReactNode, RefObject } from "react";

import { useT } from "../state/store";
import { Icon } from "./Icon";
import { InfoTip } from "./InfoTip";

/**
 * Một hàng cho nút phóng (trái) và nút chia sẻ (phải); khung cây hẹp thì xuống dòng thay vì đè lên nhau (tách khỏi
 * `TreeCanvas`, Phase 65).
 */
export function TreeToolbar({
  barRef,
  zoomBy,
  resetView,
  zoomToFiltered,
  filteredDisabled,
  tools,
}: {
  barRef: RefObject<HTMLDivElement | null>;
  zoomBy(factor: number): void;
  resetView(): void;
  zoomToFiltered(): void;
  /** Không có mẫu nào đang hiện, hay mọi mẫu đều hiện: không có gì để phóng tới. */
  filteredDisabled: boolean;
  tools?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="tree__bar" ref={barRef}>
      <div className="tree__zoom toolbar" role="group" aria-label={t("zoomReset")}>
        <button type="button" onClick={() => zoomBy(1.6)} aria-label={t("zoomIn")} title={t("zoomIn")}>
          <Icon name="plus" />
        </button>
        <button type="button" onClick={() => zoomBy(1 / 1.6)} aria-label={t("zoomOut")} title={t("zoomOut")}>
          <Icon name="minus" />
        </button>
        <button
          type="button"
          className="tree__zoom-reset"
          onClick={resetView}
          aria-label={t("zoomReset")}
          title={t("zoomReset")}
        >
          <Icon name="fit" />
        </button>
        <button
          type="button"
          className="tree__zoom-reset"
          onClick={zoomToFiltered}
          disabled={filteredDisabled}
          aria-label={t("zoomToFiltered")}
          title={t("zoomToFiltered")}
        >
          <Icon name="zoomFiltered" />
        </button>
        <InfoTip topic={t("help")} label={t("help")} icon="help">
          {t("treeHelp")}
        </InfoTip>
        {/* Hướng dẫn luôn có trong trang cho trình đọc màn hình (mô tả của khung cây), dù hộp ⓘ đang đóng. */}
        <p id="tree-help" className="visually-hidden">
          {t("treeHelp")}
        </p>
      </div>

      {tools && <div className="tree__tools">{tools}</div>}
    </div>
  );
}

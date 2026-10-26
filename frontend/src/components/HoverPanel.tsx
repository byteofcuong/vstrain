import type { HoverInfo, HoverPlacement } from "../tree/hoverInfo";

/**
 * Bảng khi rê chuột vào tip hay nhánh, như `Container` và `InfoLine` của `hover.js` (Auspice): nền xám đậm, chữ trắng,
 * neo cạnh node theo `hoverPlacement`. Không nhận chuột.
 */
export function HoverPanel({
  info,
  placement,
  tag,
}: {
  info: HoverInfo;
  placement: HoverPlacement;
  tag?: string | null;
}) {
  return (
    <div className="hover-panel" style={placement} role="status">
      <div className="hover-panel__inner">
        {info.heading !== null && (
          <div className="hover-panel__heading">
            {info.heading}
            {tag && <span className="tag">{tag}</span>}
          </div>
        )}
        {info.lines.map((line, index) => (
          <div key={index} className={line.padBelow ? "hover-panel__line hover-panel__line--pad" : "hover-panel__line"}>
            <span className="hover-panel__name">{line.name} </span>
            {Array.isArray(line.value) ? (
              line.value.map((value) => (
                <div key={value} className="hover-panel__value">
                  {value}
                </div>
              ))
            ) : line.value !== null ? (
              <span className="hover-panel__value">{line.value}</span>
            ) : null}
          </div>
        ))}
        {info.comments.map((comment) => (
          <div key={comment} className="hover-panel__comment">
            {comment}
          </div>
        ))}
      </div>
    </div>
  );
}

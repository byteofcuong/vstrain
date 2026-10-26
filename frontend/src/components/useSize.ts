import { useCallback, useEffect, useState } from "react";

/**
 * Kích thước (px) của một phần tử, theo dõi bằng `ResizeObserver`; 0 × 0 khi chưa gắn vào trang. Trả một callback
 * ref, nên phần tử xuất hiện muộn (sau khi dữ liệu tải xong) vẫn được đo.
 */
export function useSize<T extends HTMLElement>(): [(element: T | null) => void, { width: number; height: number }] {
  const [element, setElement] = useState<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      setSize((old) => (old.width === width && old.height === height ? old : { width, height }));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  const ref = useCallback((node: T | null) => setElement(node), []);
  return [ref, size];
}

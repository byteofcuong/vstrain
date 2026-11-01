import { Component, type ErrorInfo, type ReactNode } from "react";

import { translate, type Lang } from "../i18n";

interface Props {
  lang: Lang;
  /** Đổi khoá (đổi trang) thì xoá lỗi cũ: lỗi của một trang không chặn trang khác. */
  resetKey: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
  key: string;
}

/**
 * Lỗi khi render một trang chỉ thay trang đó bằng lời báo và nút tải lại; thanh trên vẫn dùng được
 * (`specs/SPEC-e2e-co-lap.md`, E4). Trước Phase 51 ứng dụng không có lớp này, nên mọi lỗi render làm trắng trang.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.key ? null : { error: null, key: props.resetKey };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    const t = (key: Parameters<typeof translate>[1]) => translate(this.props.lang, key);
    return (
      <main className="message" role="alert">
        <p>{t("pageFailed")}</p>
        <button type="button" onClick={() => window.location.reload()}>
          {t("reloadPage")}
        </button>
      </main>
    );
  }
}

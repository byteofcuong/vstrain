import { useCallback, useEffect, useId, useState, type FormEvent } from "react";

import { accountProblem, passwordFits } from "../../account/form";
import { accountState, adminErrorMessage, when } from "../../admin/format";
import {
  ApiError,
  createAccount,
  editAccount,
  listAccounts,
  listLabs,
  resetAccountPassword,
  setAccountLab,
  setAccountLocked,
  type Account,
  type AccountInput,
  type Lab,
} from "../../api";
import type { MessageKey } from "../../i18n";
import { useAuth } from "../../state/auth";
import { useT, useUi } from "../../state/store";
import { Link } from "../Link";
import { LabsSection, type LabAction } from "./LabsSection";

type Loaded = { state: "loading" } | { state: "ready"; accounts: Account[]; labs: Lab[] } | { state: "error" };
type Notice =
  | { tone: "bad"; key: MessageKey }
  | { tone: "good"; key: MessageKey; email: string }
  | { tone: "good"; key: MessageKey; name: string };
type AccountField = "email" | "displayName" | "role" | "password" | "labId";
type Problems = Partial<Record<AccountField, MessageKey>>;
/** Tài khoản đang được sửa ngay trên dòng (Phase 68): tên và email đang gõ. */
type EditDraft = { id: number; displayName: string; email: string };

const ACCOUNT_FIELDS: readonly AccountField[] = ["email", "displayName", "role", "password", "labId"];
const EMPTY: AccountInput = { email: "", displayName: "", role: "submitter", password: "", labId: null };

/** Lời báo cho một lần API từ chối: lời riêng của mã đó, lời của trường (tên phòng sai), hoặc lời chung. */
const refusal = (error: unknown): MessageKey => {
  if (!(error instanceof ApiError)) return "actionFailed";
  if (error.status === 422 && error.details[0]?.code) return accountProblem(error.details[0].code);
  return adminErrorMessage(error.code);
};

/**
 * Phòng xét nghiệm và tài khoản: danh sách, phòng (`LabsSection`), chuyển phòng có hỏi lại, sửa tên và email, khoá và
 * mở khoá, đặt lại mật khẩu, tạo mới.
 */
export function UsersPanel() {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const me = useAuth((state) => state.user);
  const refreshMe = useAuth((state) => state.refresh);
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [working, setWorking] = useState(false);
  /** Tài khoản đang được đặt lại mật khẩu (form hiện ngay dưới dòng của nó), và mật khẩu đang gõ. */
  const [resetting, setResetting] = useState<number | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetProblem, setResetProblem] = useState<MessageKey | null>(null);
  /** Lần chuyển phòng đang chờ xác nhận (Phase 68, #9): đổi ô chọn chỉ hỏi, chưa gọi API. */
  const [moving, setMoving] = useState<{ accountId: number; labId: number | null } | null>(null);
  const [editing, setEditing] = useState<EditDraft | null>(null);
  const [editProblems, setEditProblems] = useState<Partial<Record<"displayName" | "email", MessageKey>>>({});
  const [draft, setDraft] = useState<AccountInput>(EMPTY);
  const [problems, setProblems] = useState<Problems>({});
  const ids = {
    email: useId(),
    name: useId(),
    role: useId(),
    password: useId(),
    lab: useId(),
    reset: useId(),
    editName: useId(),
    editEmail: useId(),
  };

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [accounts, labs] = await Promise.all([listAccounts(signal), listLabs(signal)]);
      setLoaded({ state: "ready", accounts, labs });
    } catch (error) {
      if (signal?.aborted) return;
      console.error(error);
      setLoaded({ state: "error" });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  /** Chạy một việc ghi rồi tải lại danh sách; lời báo thành công chỉ hiện khi việc đó xong. */
  const act = async (work: () => Promise<void>, done: Notice): Promise<boolean> => {
    setWorking(true);
    setNotice(null);
    try {
      await work();
      setNotice(done);
      await load();
      return true;
    } catch (error) {
      if (!(error instanceof ApiError)) console.error(error);
      setNotice({ tone: "bad", key: refusal(error) });
      return false;
    } finally {
      setWorking(false);
    }
  };

  const setLocked = (account: Account, locked: boolean) =>
    act(() => setAccountLocked(account.id, locked), {
      tone: "good",
      key: locked ? "accountLockedNotice" : "accountUnlockedNotice",
      email: account.email,
    });

  /** Gỡ thời gian chờ vì nhập sai (Phase 57): cùng endpoint với "Mở khoá". */
  const clearWait = (account: Account) =>
    act(() => setAccountLocked(account.id, false), {
      tone: "good",
      key: "accountWaitClearedNotice",
      email: account.email,
    });

  /** Chuyển phòng (Phase 58) sau khi admin xác nhận (Phase 68): mẫu đã nộp ở lại phòng cũ. */
  const moveTo = (account: Account, labId: number | null) => {
    setMoving(null);
    void act(() => setAccountLab(account.id, labId), { tone: "good", key: "labChangedNotice", email: account.email });
  };

  /** Ô chọn phòng vừa đổi: hỏi lại, trừ khi chọn lại đúng phòng hiện tại. */
  const askMove = (account: Account, labId: number | null) =>
    setMoving(labId === account.labId ? null : { accountId: account.id, labId });

  const startEdit = (account: Account | null) => {
    setEditing(account && { id: account.id, displayName: account.displayName, email: account.email });
    setEditProblems({});
  };

  /** Lưu tên, email đã sửa; chỉ gửi trường đã đổi (Phase 68, G11). */
  const saveEdit = async (event: FormEvent, account: Account) => {
    event.preventDefault();
    if (!editing) return;
    const displayName = editing.displayName.trim();
    const email = editing.email.trim();
    const change: { displayName?: string; email?: string } = {};
    if (displayName !== account.displayName) change.displayName = displayName;
    if (email.toLowerCase() !== account.email) change.email = email;
    const found: typeof editProblems = {};
    if (change.displayName !== undefined && displayName === "") found.displayName = "accountProblem_INVALID_NAME";
    if (change.email !== undefined && !email.includes("@")) found.email = "accountProblem_INVALID_EMAIL";
    setEditProblems(found);
    if (Object.keys(found).length > 0) return;
    if (Object.keys(change).length === 0) return startEdit(null);
    setWorking(true);
    setNotice(null);
    try {
      const saved = await editAccount(account.id, change);
      setNotice({ tone: "good", key: "accountEditedNotice", email: saved.email });
      startEdit(null);
      await load();
      // Sửa chính mình: thanh trên và trang tài khoản đọc lại tên, email.
      if (account.email === me?.email) await refreshMe();
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        const fromServer: typeof editProblems = {};
        for (const detail of error.details) {
          if (detail.field === "displayName" || detail.field === "email")
            fromServer[detail.field] ??= accountProblem(detail.code);
        }
        setEditProblems(fromServer);
      } else {
        if (!(error instanceof ApiError)) console.error(error);
        setNotice({ tone: "bad", key: refusal(error) });
      }
    } finally {
      setWorking(false);
    }
  };

  const startReset = (account: Account | null) => {
    setResetting(account?.id ?? null);
    setResetPassword("");
    setResetProblem(null);
  };

  const reset = async (event: FormEvent, account: Account) => {
    event.preventDefault();
    if (!passwordFits(resetPassword)) return setResetProblem("accountProblem_WEAK_PASSWORD");
    const done = await act(() => resetAccountPassword(account.id, resetPassword), {
      tone: "good",
      key: "passwordResetNotice",
      email: account.email,
    });
    if (done) startReset(null);
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const found: Problems = {};
    if (!draft.email.includes("@")) found.email = "accountProblem_INVALID_EMAIL";
    if (draft.displayName.trim() === "") found.displayName = "accountProblem_INVALID_NAME";
    if (!passwordFits(draft.password)) found.password = "accountProblem_WEAK_PASSWORD";
    if (draft.role === "submitter" && draft.labId === null) found.labId = "accountProblem_LAB_REQUIRED";
    setProblems(found);
    if (Object.keys(found).length > 0) return setNotice({ tone: "bad", key: "fixAccountProblems" });

    setWorking(true);
    setNotice(null);
    try {
      const created = await createAccount(draft);
      setDraft(EMPTY);
      setNotice({ tone: "good", key: "accountCreatedNotice", email: created.email });
      await load();
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        const fromServer: Problems = {};
        for (const detail of error.details) {
          const field = ACCOUNT_FIELDS.find((one) => one === detail.field);
          if (field && !fromServer[field]) fromServer[field] = accountProblem(detail.code);
        }
        setProblems(fromServer);
        setNotice({ tone: "bad", key: "fixAccountProblems" });
      } else {
        if (!(error instanceof ApiError)) console.error(error);
        setNotice({ tone: "bad", key: refusal(error) });
      }
    } finally {
      setWorking(false);
    }
  };

  const field = (name: AccountField, id: string, hint?: MessageKey) => ({
    input: { id, "aria-invalid": problems[name] ? (true as const) : undefined, "aria-describedby": `${id}-note` },
    note: (
      <p id={`${id}-note`} className={problems[name] ? "field__problem" : "hint"}>
        {problems[name] ? t(problems[name]) : hint ? t(hint) : ""}
      </p>
    ),
  });
  const emailField = field("email", ids.email);
  const nameField = field("displayName", ids.name);
  const roleField = field("role", ids.role);
  const passwordField = field("password", ids.password, "initialPasswordHint");
  const labField = field("labId", ids.lab);
  const labs = loaded.state === "ready" ? loaded.labs : [];
  const labName = (labId: number | null) => labs.find((lab) => lab.id === labId)?.name ?? t("noLab");
  const labAction: LabAction = (work, done) => act(work, { tone: "good", ...done });

  const noticeText = (shown: Notice) => {
    if (shown.tone === "bad") return t(shown.key);
    return "email" in shown ? t(shown.key, { email: shown.email }) : t(shown.key, { name: shown.name });
  };

  return (
    <>
      <h1>{t("adminUsers")}</h1>
      <p>{t("usersIntro")}</p>
      {notice && (
        <p
          className={notice.tone === "good" ? "notice notice--good" : "notice"}
          role={notice.tone === "good" ? "status" : "alert"}
        >
          {noticeText(notice)}
        </p>
      )}

      {loaded.state === "loading" && <p className="hint">{t("loading")}</p>}
      {loaded.state === "error" && (
        <div className="notice" role="alert">
          <p>{t("usersFailed")}</p>
          <button type="button" onClick={() => void load()}>
            {t("retry")}
          </button>
        </div>
      )}

      <LabsSection
        labs={loaded.state === "ready" ? loaded.labs : null}
        working={working}
        act={labAction}
        refuse={(key) => setNotice({ tone: "bad", key })}
      />

      {loaded.state === "ready" && (
        <section className="page__section" aria-label={t("adminUsers")}>
          <table className="records records--people">
            <thead>
              <tr>
                <th scope="col">{t("accountName")}</th>
                <th scope="col">{t("email")}</th>
                <th scope="col">{t("accountRole")}</th>
                <th scope="col">{t("accountLab")}</th>
                <th scope="col">{t("accountState")}</th>
                <th scope="col">{t("accountSince")}</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {loaded.accounts.map((account) => {
                const mine = account.email === me?.email;
                const state = accountState(account, Date.now(), lang);
                const asked = moving?.accountId === account.id ? moving : null;
                return (
                  <tr key={account.id} data-locked={account.isLocked} data-waiting={state.waiting}>
                    <th scope="row">
                      {account.displayName}
                      {mine && <small>{t("accountIsYou")}</small>}
                    </th>
                    <td data-label={t("email")}>{account.email}</td>
                    <td data-label={t("accountRole")}>
                      {t(account.role === "admin" ? "role_admin" : "role_submitter")}
                    </td>
                    <td data-label={t("accountLab")}>
                      <select
                        aria-label={t("labFor", { email: account.email })}
                        value={(asked ? asked.labId : account.labId) ?? ""}
                        disabled={working}
                        onChange={(event) =>
                          askMove(account, event.target.value === "" ? null : Number(event.target.value))
                        }
                      >
                        {/* Chỉ admin được không có phòng; người nộp thì không có lựa chọn đó. */}
                        {account.role === "admin" && <option value="">{t("noLab")}</option>}
                        {labs.map((lab) => (
                          <option key={lab.id} value={lab.id}>
                            {lab.name}
                          </option>
                        ))}
                      </select>
                      {asked && (
                        <div className="job__ask" role="group" aria-label={t("labMoveConfirm")}>
                          <p>
                            {t("labMoveAsk", {
                              email: account.email,
                              from: labName(account.labId),
                              to: labName(asked.labId),
                            })}
                          </p>
                          <button type="button" disabled={working} onClick={() => moveTo(account, asked.labId)}>
                            {t("labMoveConfirm")}
                          </button>{" "}
                          <button type="button" className="quiet" onClick={() => setMoving(null)}>
                            {t("cancel")}
                          </button>
                        </div>
                      )}
                    </td>
                    <td data-label={t("accountState")}>
                      {t(state.key, state.values)}
                      {state.waiting && !mine && (
                        <button
                          type="button"
                          className="quiet"
                          aria-label={t("clearWaitFor", { email: account.email })}
                          disabled={working}
                          onClick={() => void clearWait(account)}
                        >
                          {t("clearWait")}
                        </button>
                      )}
                    </td>
                    <td data-label={t("accountSince")}>{when(account.createdAt, lang)}</td>
                    <td>
                      {/* Tài khoản của chính mình: không tự khoá được, và mật khẩu đổi ở trang Tài khoản. */}
                      {editing?.id === account.id ? (
                        <form className="inline-form" onSubmit={(event) => void saveEdit(event, account)} noValidate>
                          <p className="hint">{t("editAccountFor", { email: account.email })}</p>
                          <label htmlFor={ids.editName}>{t("displayName")}</label>
                          <input
                            id={ids.editName}
                            type="text"
                            maxLength={100}
                            autoComplete="off"
                            aria-invalid={editProblems.displayName ? true : undefined}
                            value={editing.displayName}
                            onChange={(event) => setEditing({ ...editing, displayName: event.target.value })}
                          />
                          {editProblems.displayName && <p className="field__problem">{t(editProblems.displayName)}</p>}
                          <label htmlFor={ids.editEmail}>{t("email")}</label>
                          <input
                            id={ids.editEmail}
                            type="email"
                            autoComplete="off"
                            aria-invalid={editProblems.email ? true : undefined}
                            value={editing.email}
                            onChange={(event) => setEditing({ ...editing, email: event.target.value })}
                          />
                          {editProblems.email && <p className="field__problem">{t(editProblems.email)}</p>}
                          <span>
                            <button type="submit" disabled={working}>
                              {t("saveAccount")}
                            </button>{" "}
                            <button type="button" className="quiet" onClick={() => startEdit(null)}>
                              {t("cancel")}
                            </button>
                          </span>
                        </form>
                      ) : mine ? (
                        <>
                          <Link to="/account">{t("changePassword")}</Link>{" "}
                          <button
                            type="button"
                            className="quiet"
                            aria-label={t("editAccountFor", { email: account.email })}
                            disabled={working}
                            onClick={() => startEdit(account)}
                          >
                            {t("editAccount")}
                          </button>
                        </>
                      ) : resetting === account.id ? (
                        <form className="inline-form" onSubmit={(event) => void reset(event, account)}>
                          <label htmlFor={ids.reset}>{t("newPasswordFor", { email: account.email })}</label>
                          <input
                            id={ids.reset}
                            type="password"
                            autoComplete="new-password"
                            aria-invalid={resetProblem ? true : undefined}
                            aria-describedby={`${ids.reset}-note`}
                            value={resetPassword}
                            onChange={(event) => setResetPassword(event.target.value)}
                          />
                          <p id={`${ids.reset}-note`} className={resetProblem ? "field__problem" : "hint"}>
                            {t(resetProblem ?? "initialPasswordHint")}
                          </p>
                          <button type="submit" disabled={working}>
                            {t("setPassword")}
                          </button>{" "}
                          <button type="button" className="quiet" onClick={() => startReset(null)}>
                            {t("cancel")}
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={working}
                            onClick={() => void setLocked(account, !account.isLocked)}
                          >
                            {t(account.isLocked ? "unlockAccount" : "lockAccount")}
                          </button>{" "}
                          <button
                            type="button"
                            className="quiet"
                            disabled={working}
                            onClick={() => startReset(account)}
                          >
                            {t("resetPassword")}
                          </button>{" "}
                          <button
                            type="button"
                            className="quiet"
                            aria-label={t("editAccountFor", { email: account.email })}
                            disabled={working}
                            onClick={() => startEdit(account)}
                          >
                            {t("editAccount")}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <h2>{t("createAccount")}</h2>
      <form className="form" onSubmit={(event) => void create(event)} noValidate>
        <div className="field">
          <label htmlFor={ids.email}>{t("email")}</label>
          <input
            {...emailField.input}
            type="email"
            autoComplete="off"
            value={draft.email}
            onChange={(event) => setDraft({ ...draft, email: event.target.value })}
          />
          {emailField.note}
        </div>
        <div className="field">
          <label htmlFor={ids.name}>{t("displayName")}</label>
          <input
            {...nameField.input}
            type="text"
            maxLength={100}
            autoComplete="off"
            value={draft.displayName}
            onChange={(event) => setDraft({ ...draft, displayName: event.target.value })}
          />
          {nameField.note}
        </div>
        <div className="field">
          <label htmlFor={ids.role}>{t("accountRole")}</label>
          <select
            {...roleField.input}
            value={draft.role}
            onChange={(event) => setDraft({ ...draft, role: event.target.value === "admin" ? "admin" : "submitter" })}
          >
            <option value="submitter">{t("role_submitter")}</option>
            <option value="admin">{t("role_admin")}</option>
          </select>
          {roleField.note}
        </div>
        <div className="field">
          <label htmlFor={ids.lab}>{t("accountLab")}</label>
          <select
            {...labField.input}
            value={draft.labId ?? ""}
            onChange={(event) =>
              setDraft({ ...draft, labId: event.target.value === "" ? null : Number(event.target.value) })
            }
          >
            <option value="">{t(draft.role === "admin" ? "noLab" : "chooseLab")}</option>
            {labs.map((lab) => (
              <option key={lab.id} value={lab.id}>
                {lab.name}
              </option>
            ))}
          </select>
          {labField.note}
        </div>
        <div className="field">
          <label htmlFor={ids.password}>{t("initialPassword")}</label>
          <input
            {...passwordField.input}
            type="password"
            autoComplete="new-password"
            value={draft.password}
            onChange={(event) => setDraft({ ...draft, password: event.target.value })}
          />
          {passwordField.note}
        </div>
        <button type="submit" className="button button--primary" disabled={working}>
          {t("createAccount")}
        </button>
      </form>
    </>
  );
}

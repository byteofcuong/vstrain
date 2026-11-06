import { useCallback, useEffect, useId, useState, type FormEvent } from "react";

import { accountProblem, passwordFits } from "../../account/form";
import { accountState, adminErrorMessage, when } from "../../admin/format";
import {
  ApiError,
  createAccount,
  createLab,
  listAccounts,
  listLabs,
  renameLab,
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

type Loaded = { state: "loading" } | { state: "ready"; accounts: Account[]; labs: Lab[] } | { state: "error" };
type Notice =
  | { tone: "bad"; key: MessageKey }
  | { tone: "good"; key: MessageKey; email: string }
  | { tone: "good"; key: MessageKey; name: string };
type AccountField = "email" | "displayName" | "role" | "password" | "labId";
type Problems = Partial<Record<AccountField, MessageKey>>;

const ACCOUNT_FIELDS: readonly AccountField[] = ["email", "displayName", "role", "password", "labId"];
const EMPTY: AccountInput = { email: "", displayName: "", role: "submitter", password: "", labId: null };

/** Lời báo cho một lần API từ chối: lời riêng của mã đó, lời của trường (tên phòng sai), hoặc lời chung. */
const refusal = (error: unknown): MessageKey => {
  if (!(error instanceof ApiError)) return "actionFailed";
  if (error.status === 422 && error.details[0]?.code) return accountProblem(error.details[0].code);
  return adminErrorMessage(error.code);
};

/** Phòng xét nghiệm và tài khoản: danh sách, đổi tên phòng, chuyển phòng, khoá và mở khoá, đặt lại mật khẩu, tạo mới. */
export function UsersPanel() {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const me = useAuth((state) => state.user);
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [working, setWorking] = useState(false);
  /** Tài khoản đang được đặt lại mật khẩu (form hiện ngay dưới dòng của nó), và mật khẩu đang gõ. */
  const [resetting, setResetting] = useState<number | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetProblem, setResetProblem] = useState<MessageKey | null>(null);
  /** Phòng đang được đổi tên, và tên đang gõ. */
  const [renaming, setRenaming] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  const [labDraft, setLabDraft] = useState("");
  const [draft, setDraft] = useState<AccountInput>(EMPTY);
  const [problems, setProblems] = useState<Problems>({});
  const ids = {
    email: useId(),
    name: useId(),
    role: useId(),
    password: useId(),
    lab: useId(),
    reset: useId(),
    rename: useId(),
    newLab: useId(),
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

  /** Chuyển phòng (Phase 58): mẫu đã nộp ở lại phòng cũ. */
  const moveTo = (account: Account, labId: number | null) =>
    act(() => setAccountLab(account.id, labId), { tone: "good", key: "labChangedNotice", email: account.email });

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

  const startRename = (lab: Lab | null) => {
    setRenaming(lab?.id ?? null);
    setNewName(lab?.name ?? "");
  };

  const rename = async (event: FormEvent, lab: Lab) => {
    event.preventDefault();
    const name = newName.trim();
    const done = await act(async () => void (await renameLab(lab.id, name)), {
      tone: "good",
      key: "labRenamedNotice",
      name,
    });
    if (done) startRename(null);
  };

  const addLab = async (event: FormEvent) => {
    event.preventDefault();
    const name = labDraft.trim();
    if (name === "") return setNotice({ tone: "bad", key: "accountProblem_INVALID_LAB_NAME" });
    const done = await act(async () => void (await createLab(name)), { tone: "good", key: "labCreatedNotice", name });
    if (done) setLabDraft("");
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

      <section className="page__section labs" aria-labelledby={`${ids.newLab}-heading`}>
        <h2 id={`${ids.newLab}-heading`}>{t("labsHeading")}</h2>
        <p>{t("labsIntro")}</p>
        {loaded.state === "ready" && (
          <table className="records records--labs">
            <thead>
              <tr>
                <th scope="col">{t("labName")}</th>
                <th scope="col">{t("labMembers")}</th>
                <th scope="col">{t("labSamples")}</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {loaded.labs.map((lab) => (
                <tr key={lab.id}>
                  <th scope="row">{lab.name}</th>
                  <td>{lab.members}</td>
                  <td>{lab.samples}</td>
                  <td className="records__actions">
                    {renaming === lab.id ? (
                      <form className="inline-form" onSubmit={(event) => void rename(event, lab)}>
                        <label htmlFor={ids.rename}>{t("newLabNameFor", { name: lab.name })}</label>
                        <input
                          id={ids.rename}
                          type="text"
                          maxLength={100}
                          autoComplete="off"
                          value={newName}
                          onChange={(event) => setNewName(event.target.value)}
                        />
                        <span>
                          <button type="submit" disabled={working}>
                            {t("saveLabName")}
                          </button>{" "}
                          <button type="button" className="quiet" onClick={() => startRename(null)}>
                            {t("cancel")}
                          </button>
                        </span>
                      </form>
                    ) : (
                      <button type="button" className="quiet" disabled={working} onClick={() => startRename(lab)}>
                        {t("renameLab")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <form className="inline-form labs__add" onSubmit={(event) => void addLab(event)}>
          <label htmlFor={ids.newLab}>{t("labName")}</label>
          <input
            id={ids.newLab}
            type="text"
            maxLength={100}
            autoComplete="off"
            value={labDraft}
            onChange={(event) => setLabDraft(event.target.value)}
          />
          <span>
            <button type="submit" className="button" disabled={working}>
              {t("addLab")}
            </button>
          </span>
        </form>
      </section>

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
                        value={account.labId ?? ""}
                        disabled={working}
                        onChange={(event) =>
                          void moveTo(account, event.target.value === "" ? null : Number(event.target.value))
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
                      {mine ? (
                        <Link to="/account">{t("changePassword")}</Link>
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

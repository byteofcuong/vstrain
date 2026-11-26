import { useId, useState, type FormEvent } from "react";

import { createLab, deleteLab, renameLab, type Lab } from "../../api";
import type { MessageKey } from "../../i18n";
import { useT } from "../../state/store";

/** Một việc ghi của trang tài khoản: chạy, báo `done` (kèm tên phòng) khi xong, tải lại danh sách; `false` nếu hỏng. */
export type LabAction = (work: () => Promise<void>, done: { key: MessageKey; name: string }) => Promise<boolean>;

interface Props {
  /** `null` khi danh sách chưa tải xong hay tải hỏng: chỉ còn form thêm phòng. */
  labs: readonly Lab[] | null;
  working: boolean;
  act: LabAction;
  refuse: (key: MessageKey) => void;
}

/** Phòng xét nghiệm: bảng tên, số tài khoản, số mẫu; đổi tên, xoá phòng trống (Phase 68), thêm phòng. */
export function LabsSection({ labs, working, act, refuse }: Props) {
  const t = useT();
  const ids = { rename: useId(), newLab: useId() };
  /** Phòng đang được đổi tên, và tên đang gõ. */
  const [renaming, setRenaming] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  /** Phòng đang được hỏi lại trước khi xoá. */
  const [deleting, setDeleting] = useState<number | null>(null);
  const [labDraft, setLabDraft] = useState("");

  const startRename = (lab: Lab | null) => {
    setDeleting(null);
    setRenaming(lab?.id ?? null);
    setNewName(lab?.name ?? "");
  };

  const rename = async (event: FormEvent, lab: Lab) => {
    event.preventDefault();
    const name = newName.trim();
    const done = await act(async () => void (await renameLab(lab.id, name)), { key: "labRenamedNotice", name });
    if (done) startRename(null);
  };

  const remove = async (lab: Lab) => {
    setDeleting(null);
    await act(() => deleteLab(lab.id), { key: "labDeletedNotice", name: lab.name });
  };

  const addLab = async (event: FormEvent) => {
    event.preventDefault();
    const name = labDraft.trim();
    if (name === "") return refuse("accountProblem_INVALID_LAB_NAME");
    const done = await act(async () => void (await createLab(name)), { key: "labCreatedNotice", name });
    if (done) setLabDraft("");
  };

  return (
    <section className="page__section labs" aria-labelledby={`${ids.newLab}-heading`}>
      <h2 id={`${ids.newLab}-heading`}>{t("labsHeading")}</h2>
      <p>{t("labsIntro")}</p>
      {labs && (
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
            {labs.map((lab) => (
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
                  ) : deleting === lab.id ? (
                    <div className="job__ask" role="group" aria-label={t("deleteLabFor", { name: lab.name })}>
                      <p>{t("deleteLabAsk", { name: lab.name })}</p>
                      <button
                        type="button"
                        aria-label={t("deleteLabFor", { name: lab.name })}
                        disabled={working}
                        onClick={() => void remove(lab)}
                      >
                        {t("deleteLab")}
                      </button>{" "}
                      <button type="button" className="quiet" onClick={() => setDeleting(null)}>
                        {t("cancel")}
                      </button>
                    </div>
                  ) : (
                    <>
                      <button type="button" className="quiet" disabled={working} onClick={() => startRename(lab)}>
                        {t("renameLab")}
                      </button>
                      {/* Chỉ phòng chưa có tài khoản và chưa có mẫu mới xoá được; server kiểm lại khi xoá. */}
                      {lab.members === 0 && lab.samples === 0 && (
                        <>
                          {" "}
                          <button
                            type="button"
                            className="quiet"
                            aria-label={t("deleteLabFor", { name: lab.name })}
                            disabled={working}
                            onClick={() => {
                              startRename(null);
                              setDeleting(lab.id);
                            }}
                          >
                            {t("deleteLab")}
                          </button>
                        </>
                      )}
                    </>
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
  );
}

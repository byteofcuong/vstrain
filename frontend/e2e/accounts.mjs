// Tạo và xoá tài khoản tạm cho test đầu-cuối, trên stack riêng của test (`stack.mjs`, Phase 51).
// Tài khoản được tạo bằng chính lệnh quản trị `create-user`, vì hệ thống không có tự đăng ký. Mật khẩu là chuỗi
// ngẫu nhiên, chỉ tồn tại trong tiến trình test. File này là JavaScript thuần vì nó dùng API của Node, mà phần
// TypeScript của dự án không cài khai báo kiểu cho Node; kiểu của nó nằm ở `accounts.d.mts`.
import { randomBytes } from "node:crypto";

import { docker, sqlArgs } from "./stack.mjs";

/** Email cho một tài khoản tạm do chính test tạo qua giao diện; `removeAccount` nhận ra và xoá được nó. */
export function temporaryEmail() {
  return `e2e-${randomBytes(6).toString("hex")}@example.org`;
}

/** Một mật khẩu ngẫu nhiên có dấu tiếng Việt, bắt đầu bằng `words` để các mật khẩu của một test dễ phân biệt. */
export function temporaryPassword(words) {
  return `${words} ${randomBytes(9).toString("base64url")}`;
}

/** Các tiến trình đang chạy trong một service của stack, mỗi dòng một tiến trình kèm dòng lệnh của nó. */
export function processesOf(service) {
  if (!/^[a-z]+$/.test(service)) throw new Error(`Not a service name: ${service}`);
  return docker(["top", service]);
}

/** Chạy một câu SQL trên database của stack; chỉ dùng với chuỗi do chính các file test này dựng. */
export function sql(text) {
  return docker(sqlArgs(text));
}

/** Tên một phòng xét nghiệm tạm (Phase 58); `removeAccount` xoá phòng của tài khoản tạm khi phòng đã trống. */
export function temporaryLab() {
  return `Phòng e2e-${randomBytes(6).toString("hex")}`;
}

/**
 * Tạo một tài khoản tạm và trả về thông tin để đăng nhập. `lab` là tên phòng (chưa có thì lệnh tạo); không có thì
 * người nộp có phòng riêng, như mọi người nộp trước Phase 58.
 */
export function createAccount(role = "submitter", lab = null) {
  const tag = randomBytes(6).toString("hex");
  const account = {
    email: `e2e-${tag}@example.org`,
    displayName: `Người thử ${tag}`,
    // Có dấu tiếng Việt, để đường đi của mật khẩu có dấu cũng được thử.
    password: `mật khẩu ${randomBytes(12).toString("base64url")}`,
    role,
    lab,
  };
  docker(
    ["exec", "-T", "api", "python", "-m", "app.cli", "create-user"].concat(
      ["--email", account.email, "--name", account.displayName, "--role", role, "--password-stdin"],
      lab === null ? [] : ["--lab", lab],
    ),
    { input: account.password + "\n" },
  );
  return account;
}

/**
 * Xoá một tài khoản tạm cùng mọi thứ nó để lại: phiên, mẫu đã nộp (kéo theo chuỗi, kết quả gióng, chỗ đặt tạm),
 * job kiểm tra của các mẫu đó, và các dòng nhật ký. Email do `createAccount` sinh ra, chỉ gồm chữ và số.
 */
export function removeAccount(email) {
  if (!/^e2e-[0-9a-f]{12}@example\.org$/.test(email)) throw new Error(`Not a temporary account: ${email}`);
  const id = Number(sql(`SELECT id FROM app_user WHERE email = '${email}'`) || NaN);
  if (!Number.isInteger(id)) return;
  const samples = `SELECT sample_id FROM submission WHERE submitter_id = ${id}`;
  // Thứ tự: nhật ký và job được tìm qua lần nộp, nên xoá trước khi xoá mẫu (lần nộp bị xoá theo mẫu).
  sql(
    `DELETE FROM audit_log WHERE actor_id = ${id} OR subject = 'user:${id}'
        OR subject IN (SELECT 'sample:' || internal_id FROM sample WHERE id IN (${samples}))`,
  );
  sql(`DELETE FROM job WHERE id IN (SELECT job_id FROM submission WHERE submitter_id = ${id})`);
  sql(`DELETE FROM sample WHERE id IN (${samples})`);
  const lab = Number(sql(`SELECT lab_id FROM app_user WHERE id = ${id}`) || NaN);
  sql(`DELETE FROM app_user WHERE id = ${id}`);
  // Phòng của tài khoản tạm (Phase 58) đi theo nó khi không còn ai và không còn mẫu nào của phòng.
  if (Number.isInteger(lab)) {
    sql(
      `DELETE FROM lab WHERE id = ${lab}
          AND NOT EXISTS (SELECT 1 FROM app_user WHERE lab_id = ${lab})
          AND NOT EXISTS (SELECT 1 FROM submission WHERE lab_id = ${lab})`,
    );
    sql(`DELETE FROM audit_log WHERE subject = 'lab:${lab}' AND NOT EXISTS (SELECT 1 FROM lab WHERE id = ${lab})`);
  }
}

/** Xoá một phòng tạm (tên do `temporaryLab` sinh ra) khi không còn tài khoản và mẫu nào của nó. */
export function removeLab(name) {
  if (!/^Phòng e2e-[0-9a-f]{12}$/.test(name)) throw new Error(`Not a temporary lab: ${name}`);
  const id = Number(sql(`SELECT id FROM lab WHERE name = '${name}'`) || NaN);
  if (!Number.isInteger(id)) return;
  sql(
    `DELETE FROM lab WHERE id = ${id}
        AND NOT EXISTS (SELECT 1 FROM app_user WHERE lab_id = ${id})
        AND NOT EXISTS (SELECT 1 FROM submission WHERE lab_id = ${id})`,
  );
  sql(`DELETE FROM audit_log WHERE subject = 'lab:${id}' AND NOT EXISTS (SELECT 1 FROM lab WHERE id = ${id})`);
}

/**
 * Vài genome thật để nộp thử: bản ghi GenBank đủ điều kiện vào cây của dataset nhưng không nằm trong build hiện
 * hành, mỗi genome kèm ngày lấy mẫu của nó. Thứ tự cố định, để mỗi lần chạy dùng cùng dữ liệu.
 */
export function genomesOutsideBuild(slug, count) {
  if (!/^[a-z0-9-]+$/.test(slug) || !Number.isInteger(count)) throw new Error("Unexpected arguments");
  const rows = sql(
    `SELECT s.date_min, q.sequence FROM sample s
       JOIN sample_sequence q ON q.sample_id = s.id
       JOIN dataset_def d ON d.slug = '${slug}' AND d.pathogen = s.pathogen AND d.serotype = s.meta->>'serotype_genbank'
       JOIN build b ON b.dataset_id = d.id AND b.is_current
      WHERE s.source = 'genbank' AND s.status = 'accepted' AND q.acgt_count >= 10000
        AND s.date_min = s.date_max AND s.date_min < DATE '2025-01-01'
        AND s.id NOT IN (SELECT sample_id FROM build_sample WHERE build_id = b.id)
      ORDER BY md5(s.internal_id) LIMIT ${count}`,
  );
  const genomes = rows
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"))
    .map(([date, sequence]) => ({ date, sequence }));
  if (genomes.length < count) throw new Error(`Only ${genomes.length} genomes outside the current build of ${slug}`);
  return genomes;
}

/**
 * Chuỗi thật chỉ có gen E của một serotype (bản ghi GenBank mà ingest của Nextstrain tính độ phủ gen E từ 0,9), để
 * nộp như một phòng xét nghiệm chỉ giải gen E (Phase 54). Ngày là ngày sớm nhất của khoảng ngày lấy mẫu.
 */
export function eGenes(serotype, count) {
  if (!/^denv[1-4]$/.test(serotype) || !Number.isInteger(count)) throw new Error("Unexpected arguments");
  const rows = sql(
    `SELECT s.date_min, q.sequence FROM sample s
       JOIN sample_sequence q ON q.sample_id = s.id
      WHERE s.source = 'genbank' AND s.status = 'accepted' AND s.meta->>'serotype_genbank' = '${serotype}'
        AND q.acgt_count BETWEEN 1000 AND 4999 AND s.date_min < DATE '2025-01-01'
        AND s.meta->>'E_coverage' ~ '^[0-9]+(\\.[0-9]+)?$' AND (s.meta->>'E_coverage')::float >= 0.9
      ORDER BY md5(s.internal_id) LIMIT ${count}`,
  );
  const genes = rows
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"))
    .map(([date, sequence]) => ({ date, sequence }));
  if (genes.length < count) throw new Error(`Only ${genes.length} E gene sequences of ${serotype}`);
  return genes;
}

/** Một file văn bản trong bộ nhớ, ở dạng mà `setInputFiles` của Playwright nhận. */
export function textFile(name, mimeType, text) {
  return { name, mimeType, buffer: Buffer.from(text, "utf8") };
}

/** Một file FASTA trong bộ nhớ, ở dạng mà `setInputFiles` của Playwright nhận. */
export function fastaFile(name, text) {
  return textFile(name, "text/plain", text);
}

/** Số tip tạm và số mẫu nộp đang có trong database, để một test biết nó đã dọn sạch. */
export function submissionCounts() {
  const [submissions, placements] = sql(
    "SELECT (SELECT count(*) FROM submission), (SELECT count(*) FROM sample_placement)",
  )
    .split("\t")
    .map(Number);
  return { submissions, placements };
}

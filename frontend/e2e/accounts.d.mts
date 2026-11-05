import type { Locator } from "@playwright/test";

/** Kiểu của `accounts.mjs`. */
export interface Account {
  email: string;
  displayName: string;
  password: string;
  role: "submitter" | "admin";
  /** Tên phòng đã truyền cho `create-user --lab`; `null`: người nộp có phòng riêng (Phase 58). */
  lab: string | null;
}

export function sql(text: string): string;
export function processesOf(service: string): string;
export function createAccount(role?: "submitter" | "admin", lab?: string | null): Account;
export function removeAccount(email: string): void;
export function temporaryLab(): string;
export function removeLab(name: string): void;
export function temporaryEmail(): string;
export function temporaryPassword(words: string): string;

/** Một genome thật kèm ngày lấy mẫu của nó (YYYY-MM-DD). */
export interface Genome {
  date: string;
  sequence: string;
}

export function genomesOutsideBuild(slug: string, count: number): Genome[];
/** Chuỗi thật chỉ có gen E của một serotype, kèm ngày (Phase 54). */
export function eGenes(serotype: string, count: number): Genome[];

/** Một file trong bộ nhớ, ở dạng mà `setInputFiles` nhận. */
export type FilePayload = Extract<Parameters<Locator["setInputFiles"]>[0], { name: string }>;
export function textFile(name: string, mimeType: string, text: string): FilePayload;
export function fastaFile(name: string, text: string): FilePayload;
export function submissionCounts(): { submissions: number; placements: number };

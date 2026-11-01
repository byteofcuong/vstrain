/** Kiểu của `stack.mjs`. */
export const PROJECT: string;
export const DEV_PROJECT: string;
export const DATABASE: string;
export const API: string;
export const WEB: string;
export const HTTPS: string;
export const FILES: string[];
export const HTTPS_FILES: string[];

export function composeArgs(files?: string[], project?: string): string[];
export function docker(args: string[], options?: { input?: string; binary?: false; files?: string[] }): string;
export function sqlArgs(text: string): string[];

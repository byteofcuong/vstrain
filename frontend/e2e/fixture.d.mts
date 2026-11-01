/** Kiểu của `fixture.mjs`. */
export function build(): Promise<void>;
export function restore(files?: string[]): Promise<void>;
export function assertPagesReachTheStack(baseURL: string): Promise<void>;
export function stop(): void;

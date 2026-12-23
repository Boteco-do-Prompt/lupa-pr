export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

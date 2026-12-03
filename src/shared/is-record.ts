/** A plain object: not null, not an array. For reading JSON that may be anything. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

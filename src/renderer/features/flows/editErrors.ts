export type EditFieldName = 'name' | 'start' | 'access' | 'notes';

const fieldNames: string[] = ['name', 'start', 'access', 'notes'];

/** What the flow editor shows for a refused save. `badRows` are positions in the editor's screen list. */
export interface EditErrors {
	fields: Partial<Record<EditFieldName, string>>;
	badRows: ReadonlySet<number>;
	formError: string;
}

/**
 * Turns the errors of a refused save, keyed by the flow's position in what was sent (`0.name`, `0.screens.0.name`), into
 * what this flow's editor shows: the field errors, the screens to mark, and one line under the form.
 */
export function editErrors(errors: Record<string, string>, index: number, rowCount: number): EditErrors {
	const prefix = `${index}.`;
	const messages = Object.entries(errors);
	const fields: Partial<Record<EditFieldName, string>> = {};
	const badRows = new Set<number>();
	let screenError = false;

	for (const [key, message] of messages) {
		if (!key.startsWith(prefix)) continue;

		const local = key.slice(prefix.length);
		const screen = /^screens\.(\d+)\./.exec(local);

		if (fieldNames.includes(local)) fields[local as EditFieldName] = message;
		else if (screen) {
			screenError = true;
			if (Number(screen[1]) < rowCount) badRows.add(Number(screen[1]));
		}
	}

	if (!Object.keys(fields).length && !badRows.size) {
		return { fields, badRows, formError: messages[0]?.[1] ?? "The flows couldn't be saved." };
	}

	return { fields, badRows, formError: screenError ? 'Every screen needs a name.' : '' };
}

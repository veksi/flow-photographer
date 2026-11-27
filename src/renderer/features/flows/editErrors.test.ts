import { describe, expect, test } from 'vitest';
import { editErrors } from './editErrors.ts';

describe('editErrors', () => {
	test("maps this flow's field errors and ignores other flows", () => {
		expect(
			editErrors({ '1.name': 'Give it a name.', '1.start': 'Bad path.', '0.access': 'Other flow.' }, 1, 2)
		).toEqual({
			fields: { name: 'Give it a name.', start: 'Bad path.' },
			badRows: new Set(),
			formError: '',
		});
	});

	test('maps access', () => {
		expect(editErrors({ '0.access': 'Pick one.' }, 0, 0).fields).toEqual({ access: 'Pick one.' });
	});

	test('marks the screens with a bad name and asks for names', () => {
		expect(editErrors({ '2.screens.1.name': 'x', '2.screens.0.name': 'y' }, 2, 3)).toEqual({
			fields: {},
			badRows: new Set([0, 1]),
			formError: 'Every screen needs a name.',
		});
	});

	test('keeps the field errors and still asks for screen names', () => {
		expect(editErrors({ '0.name': 'Name?', '0.screens.0.name': 'x' }, 0, 1)).toEqual({
			fields: { name: 'Name?' },
			badRows: new Set([0]),
			formError: 'Every screen needs a name.',
		});
	});

	test('falls back to the first message when nothing is for this flow', () => {
		expect(editErrors({ '4.name': 'Another flow.' }, 0, 1)).toEqual({
			fields: {},
			badRows: new Set(),
			formError: 'Another flow.',
		});
	});

	test('falls back to the first message when a screen error points at no row', () => {
		expect(editErrors({ '0.screens.5.name': 'No such row.' }, 0, 2)).toEqual({
			fields: {},
			badRows: new Set(),
			formError: 'No such row.',
		});
	});

	test('falls back to a general message when there are no errors', () => {
		expect(editErrors({}, 0, 0).formError).toBe("The flows couldn't be saved.");
	});
});

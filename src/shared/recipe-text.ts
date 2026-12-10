import { cleanDesignerText } from './by-hand.ts';
import type { RecipeStep, Target } from './types.ts';

/** How a target reads: its name or text, or "test id" and the id. */
function describeTarget(target: Target | undefined): string {
	if (!target) return '';

	const label = 'testId' in target ? `test id "${target.testId}"` : `"${'role' in target ? target.name : target.text}"`;

	return target.nth === undefined ? label : `${label} (number ${target.nth + 1})`;
}

/** One recipe step in plain words, for the prompt hint and for the list a designer reads. */
export function describeStep(step: RecipeStep): string {
	const target = describeTarget(step.target);
	const value = step.value ?? '';

	switch (step.do) {
		case 'open':
			return `Open ${value}`;
		case 'click':
			return `Click ${target}`;
		case 'fill':
			return `Type "${value}" into ${target}`;
		case 'choose':
			return `Choose "${value}" in ${target}`;
		case 'press':
			return `Press ${value}`;
		case 'wait':
			return step.value !== undefined ? `Wait for "${value}"` : `Wait ${(step.ms ?? 0) / 1000} s`;
		case 'hand': {
			const note = cleanDesignerText(step.hand?.note ?? '');

			return note === '' ? 'A step you do by hand' : `You: ${note}`;
		}
	}
}

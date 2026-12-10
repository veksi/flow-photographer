import type { Recipe } from '../../shared/types.ts';

/** Made-up recipes for the pages of the test site (`login-site.ts`). */

/** `/offers` → New offer → fill the company and country. Ends on `/offers/new`. */
export const offerRecipe: Recipe = {
	steps: [
		{ do: 'open', value: '/offers' },
		{ do: 'click', target: { testId: 'new-offer' } },
		{ do: 'fill', target: { role: 'textbox', name: 'Company name' }, value: 'Test Company' },
		{ do: 'choose', target: { role: 'combobox', name: 'Country' }, value: 'Slovenia' },
	],
	end: { path: '/offers/new', status: 200, heading: 'new offer' },
	language: null,
	savedAt: '2026-11-30T10:00:00.000Z',
	broken: null,
};

/** `/offers` → Offer 42. Ends on `/offers/*`. */
export const offer42Recipe: Recipe = {
	steps: [
		{ do: 'open', value: '/offers' },
		{ do: 'click', target: { role: 'link', name: 'Offer 42' } },
	],
	end: { path: '/offers/*', status: 200, heading: 'offer #' },
	language: null,
	savedAt: '2026-11-30T10:00:00.000Z',
	broken: null,
};

/** `/entry/example`, a step by hand (a code sent by SMS), then Continue. Ends on a page of the entry. */
export const handRecipe: Recipe = {
	steps: [
		{ do: 'open', value: '/entry/example' },
		{
			do: 'hand',
			hand: {
				reason: 'The page asks for a code sent by SMS.',
				note: 'Typed the code.',
				end: { path: '/entry/{by-hand}', heading: 'your documents' },
			},
		},
		{ do: 'click', target: { role: 'button', name: 'Continue' } },
	],
	end: { path: '/entry/*/sign', status: 200, heading: 'sign' },
	language: null,
	savedAt: '2026-11-30T10:00:00.000Z',
	broken: null,
};

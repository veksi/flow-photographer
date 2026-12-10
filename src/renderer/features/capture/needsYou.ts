import { handSentences } from '../../../shared/by-hand.ts';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import type { Flow, Recipe, RecipeBook } from '../../../shared/types.ts';

const hasHandStep = (recipe: Recipe | null | undefined) => !!recipe?.steps.some((step) => step.do === 'hand');

/** Whether any live screen of the flow has a recipe (shared or of a variant) with a step by hand. */
export function flowNeedsYou(flow: Flow, book: RecipeBook | undefined): boolean {
	if (!book) return false;

	return flow.screens.some((screen) => {
		if (screen.deleted) return false;

		const own = book.screens[screenStoreKey(flow.id, screen.id)];

		return !!own && (hasHandStep(own.recipe) || Object.values(own.byVariant).some(hasHandStep));
	});
}

/** Whether a screen's last reason is one a step by hand left. */
export function leftByHand(reason: string | null): boolean {
	return (
		reason === handSentences.skipped ||
		reason === handSentences.closed ||
		(reason !== null && reason.startsWith(handSentences.timedOut('')))
	);
}

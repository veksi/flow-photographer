import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { screenStoreKey } from '../../../shared/screen-key.ts';
import { describeStep } from '../../../shared/recipe-text.ts';
import type { Flow, Project, Recipe, Screen } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { keys, useRecipes } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Caption } from '../../ui/Caption.tsx';

/** The steps of a recipe in plain words. */
function RecipeSteps({ title, recipe }: { title: string; recipe: Recipe }) {
	const id = useId();

	return (
		<div className="grid gap-1.5">
			<Caption id={id}>{title}</Caption>
			<ol aria-labelledby={id} className="m-0 grid list-decimal gap-1 pl-5 text-[13px]">
				{recipe.steps.map((step, index) => (
					<li key={index}>{describeStep(step)}</li>
				))}
			</ol>
			{recipe.broken && <p className="m-0 text-xs text-warn-fg">{`Last replay failed: ${recipe.broken}`}</p>}
		</div>
	);
}

/** The screen's recipes (the shared one, then the ones a variant needed) with the button to clear them. */
export function ScreenRecipes({ project, flow, screen }: { project: Project; flow: Flow; screen: Screen }) {
	const bridge = useBridge();
	const client = useQueryClient();
	const book = useRecipes(project.id).data;
	const [cleared, setCleared] = useState(false);
	const [error, setError] = useState('');
	const own = book?.screens[screenStoreKey(flow.id, screen.id)];
	const shown = [
		...(own?.recipe ? [{ title: 'Recipe', recipe: own.recipe }] : []),
		...Object.entries(own?.byVariant ?? {}).map(([variant, recipe]) => ({ title: `Recipe for ${variant}`, recipe })),
	];

	async function clear() {
		setError('');
		try {
			client.setQueryData(keys.recipes(project.id), await bridge.clearRecipe(project.id, flow.id, screen.id));
			setCleared(true);
		} catch (failure) {
			setError(`Couldn't clear the recipe: ${errorText(failure)}`);
		}
	}

	if (cleared) {
		return <p className="m-0 text-[13px] text-muted">Cleared. Claude reaches this screen afresh next time.</p>;
	}
	if (!book) return null;
	if (!shown.length) {
		return <p className="m-0 text-[13px] text-muted">No recipe yet. Claude finds this screen on the next run.</p>;
	}

	return (
		<div className="grid justify-items-start gap-3">
			{shown.map(({ title, recipe }) => (
				<RecipeSteps key={title} title={title} recipe={recipe} />
			))}
			{error && <p className="m-0 text-[13px] text-bad-fg">{error}</p>}
			<Button variant="secondary" size="small" onClick={() => void clear()}>
				Clear recipe
			</Button>
		</div>
	);
}

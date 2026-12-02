import { useId } from 'react';
import { Caption } from '../../ui/Caption.tsx';

/** What Claude did on the way to a screen it didn't reach, one step to a line. */
export function TriedSteps({ tried }: { tried: { tool: string; detail: string; refused: string | null }[] }) {
	const id = useId();

	return (
		<div className="grid gap-1.5">
			<Caption id={id}>Steps Claude tried</Caption>
			<ol aria-labelledby={id} className="m-0 grid list-decimal gap-1 pl-5 text-[13px]">
				{tried.map((step, index) => (
					<li key={index} className="break-words">
						<span>{`${step.tool} ${step.detail}`}</span>
						{step.refused && <span className="block text-bad-fg">{`Refused: ${step.refused}`}</span>}
					</li>
				))}
			</ol>
		</div>
	);
}

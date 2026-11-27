import { useId, type ReactNode } from 'react';
import { Caption } from '../../ui/Caption.tsx';
import { Card } from '../../ui/Card.tsx';

/** A captioned panel of the project form. */
export function FormSection({ caption, children }: { caption: string; children: ReactNode }) {
	const id = useId();

	return (
		<Card aria-labelledby={id} className="grid gap-4">
			<Caption id={id}>{caption}</Caption>
			{children}
		</Card>
	);
}

import type { Flow } from '../../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';
import { Caption } from '../../ui/Caption.tsx';
import { Card } from '../../ui/Card.tsx';
import { Icon } from '../../ui/Icon.tsx';

/** How the flow came to be: found by a scan or added by the designer, and whether the designer changed it since. */
const foundBy = (flow: Flow | undefined) =>
	`${!flow || flow.origin === 'designer' ? 'Added by you' : 'Scan'}${flow?.edited ? ', renamed by you' : ''}`;

/**
 * The editor's side: how the flow was found, and "Delete flow" for a flow that exists. `flow` is undefined for a new one.
 *
 * @param onDelete Delete the flow, after asking.
 */
export function FlowSidePanel({
	flow,
	busy,
	onDelete,
}: {
	flow: Flow | undefined;
	busy: boolean;
	onDelete: () => void;
}) {
	return (
		<aside aria-label="About this flow" className="grid max-w-[340px] flex-[1_1_280px] gap-3.5">
			<Card padding="snug" className="grid gap-1.5">
				<Caption>Found by</Caption>
				<span className="font-medium">{foundBy(flow)}</span>
			</Card>
			{flow && (
				<Card padding="snug" className="grid justify-items-start">
					<Button variant="danger" disabled={busy} onClick={onDelete}>
						<Icon name="trash" size={15} />
						Delete flow
					</Button>
				</Card>
			)}
		</aside>
	);
}

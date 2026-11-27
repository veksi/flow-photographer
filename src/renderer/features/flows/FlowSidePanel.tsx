import type { Flow } from '../../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';

const card = 'grid gap-1.5 rounded-[14px] border border-line bg-panel px-[18px] py-4';
const caption = 'm-0 text-[11px] leading-3.5 font-medium tracking-[0.6px] text-faint uppercase';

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
			<section className={card}>
				<h2 className={caption}>Found by</h2>
				<span className="font-medium">{foundBy(flow)}</span>
			</section>
			{flow && (
				<section className={card}>
					<Button variant="danger" className="ml-0! justify-start" disabled={busy} onClick={onDelete}>
						<Icon name="trash" size={15} />
						Delete flow
					</Button>
				</section>
			)}
		</aside>
	);
}

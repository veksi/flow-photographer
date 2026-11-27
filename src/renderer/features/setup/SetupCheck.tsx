import { useSetupCheck } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Card, CardHead } from '../../ui/Card.tsx';
import { SetupItemRow } from './SetupItemRow.tsx';

/**
 * The setup check card: what this Mac has and what is missing, with a way to fix what the app can fix itself (downloading
 * the browser for logging in).
 */
export function SetupCheck() {
	const { data: items, isFetching, error, refetch } = useSetupCheck();
	const missing = items?.filter((item) => !item.ok).length ?? 0;
	let lead = 'Checking this Mac…';
	let tone = '';

	if (!isFetching && error) {
		lead = errorText(error);
		tone = 'text-bad';
	} else if (!isFetching && items) {
		lead = missing
			? `${missing === 1 ? 'One thing is' : `${missing} things are`} missing. Fix ${missing === 1 ? 'it' : 'them'}, then press Check again.`
			: 'This Mac has everything the app needs.';
		tone = missing ? 'text-bad' : 'text-ok';
	}

	return (
		<Card>
			<CardHead>
				<h1>Setup check</h1>
				<Button variant="ghost" disabled={isFetching} onClick={() => void refetch()}>
					Check again
				</Button>
			</CardHead>
			<p className={`m-0 ${tone}`} aria-live="polite">
				{lead}
			</p>
			<ul className="m-0 grid list-none gap-2 p-0">
				{items?.map((item) => (
					<SetupItemRow key={item.id} item={item} onInstalled={refetch} />
				))}
			</ul>
		</Card>
	);
}

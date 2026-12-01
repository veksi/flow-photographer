import { useFigmaCheck, useSetupCheck } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Card } from '../../ui/Card.tsx';
import { PageTitle } from '../../ui/PageTitle.tsx';
import { SetupItemRow } from './SetupItemRow.tsx';
import { SetupRing } from './SetupRing.tsx';

/**
 * The setup check page: what this Mac has and what is missing, with a way to fix what the app can fix itself
 * (downloading the browser for logging in).
 */
export function SetupCheck() {
	const { data: items, isFetching, error, refetch } = useSetupCheck();
	// The Figma row only hints: it never counts in the lead or the ring, and it fills in whenever it arrives.
	const { data: figma, isFetching: figmaFetching, refetch: refetchFigma } = useFigmaCheck();
	const missing = items?.filter((item) => !item.ok).length ?? 0;
	let lead = 'Checking this Mac…';
	let tone = '';

	if (!isFetching && error) {
		lead = errorText(error);
		tone = 'text-bad-fg';
	} else if (!isFetching && items) {
		lead = missing
			? `${missing === 1 ? 'One thing is' : `${missing} things are`} missing. Fix ${missing === 1 ? 'it' : 'them'}, then press Check again.`
			: 'This Mac has everything the app needs.';
		tone = missing ? 'text-bad-fg' : 'text-ok-fg';
	}

	return (
		<div className="grid max-w-[760px] gap-[22px]">
			<PageTitle icon="camera" subtitle="What this Mac needs before Flow Photographer can take screenshots.">
				Setup check
			</PageTitle>
			<Card padding="snug" className="flex items-center gap-4">
				<SetupRing ok={(items?.length ?? 0) - missing} total={items?.length ?? 0} />
				<p className={`m-0 flex-1 text-base font-medium ${tone}`} aria-live="polite">
					{lead}
				</p>
				<Button
					variant="secondary"
					disabled={isFetching || figmaFetching}
					onClick={() => void Promise.all([refetch(), refetchFigma()])}
				>
					Check again
				</Button>
			</Card>
			<Card padding="none" className="overflow-hidden">
				<ul className="m-0 grid list-none p-0">
					{items?.map((item) => (
						<SetupItemRow key={item.id} item={item} onInstalled={refetch} />
					))}
					{figma && <SetupItemRow item={figma} onInstalled={refetch} />}
				</ul>
			</Card>
			<p className="m-0 text-center text-[13px] text-muted">
				Everything stays on this Mac. Logins are never stored by the app.
			</p>
		</div>
	);
}

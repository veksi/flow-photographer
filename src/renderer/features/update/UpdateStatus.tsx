import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { UpdateStatus as UpdateStatusValue } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { useUpdateStatus } from '../../lib/queries.ts';
import { Button } from '../../ui/Button.tsx';

function describeUpdate(status: UpdateStatusValue) {
	if (status.state === 'up-to-date') return 'Up to date';
	if (status.state === 'available') {
		return status.behind === 1 ? 'A newer version is available' : `${status.behind} updates are available`;
	}

	return status.message ?? 'Could not check for updates';
}

/** The sidebar's update line after the version: whether a newer version exists, and the button to install it. */
export function UpdateStatus({ version }: { version?: string }) {
	const bridge = useBridge();
	const status = useUpdateStatus();
	// On success the app restarts, so only a failure comes back here.
	const apply = useMutation({ mutationFn: () => bridge.applyUpdate() });
	const { reset, isPending } = apply;
	const applying = useRef(false);

	useEffect(() => {
		applying.current = isPending;
	});
	// A later check says more than an earlier failure: the failure message goes when new status arrives (not while applying).
	useEffect(() => {
		if (!applying.current) reset();
	}, [status.dataUpdatedAt, reset]);

	let label = 'Checking for updates…';
	let canUpdate = false;

	if (apply.isPending) {
		label = 'Updating…';
		canUpdate = true;
	} else if (apply.data) {
		label = apply.data.ok ? 'Up to date' : (apply.data.message ?? 'The update failed.');
		canUpdate = !apply.data.ok;
	} else if (apply.isError) {
		label = 'The update failed.';
		canUpdate = true;
	} else if (status.data) {
		label = describeUpdate(status.data);
		canUpdate = status.data.state === 'available';
	} else if (status.isError) {
		label = 'Could not check for updates';
	}

	return (
		<div className="flex flex-col items-start gap-2" aria-live="polite">
			<span className="text-[11px] leading-[14px] text-muted">
				{version && `${version} · `}
				<span>{label}</span>
			</span>
			{canUpdate && (
				<Button size="small" disabled={apply.isPending} onClick={() => apply.mutate()}>
					Update and restart
				</Button>
			)}
		</div>
	);
}

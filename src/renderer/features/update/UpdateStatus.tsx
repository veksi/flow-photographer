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

/**
 * The update line's text, whether "Update and restart" shows, and the update itself. What the last update attempt said
 * comes first; otherwise it is the latest check.
 */
function useUpdate(): { label: string; canUpdate: boolean; updating: boolean; update: () => void } {
	const bridge = useBridge();
	const status = useUpdateStatus();
	// On success the app restarts, so only a failure comes back here.
	const apply = useMutation({ mutationFn: () => bridge.applyUpdate() });
	const { reset, isPending: updating } = apply;
	const applying = useRef(false);

	useEffect(() => {
		applying.current = updating;
	});
	// A later check says more than an earlier failure: the failure message goes when new status arrives (not while applying).
	useEffect(() => {
		if (!applying.current) reset();
	}, [status.dataUpdatedAt, reset]);

	const update = () => apply.mutate();

	if (updating) return { label: 'Updating…', canUpdate: true, updating, update };
	if (apply.data) {
		const { ok, message } = apply.data;

		return { label: ok ? 'Up to date' : (message ?? 'The update failed.'), canUpdate: !ok, updating, update };
	}
	if (apply.isError) return { label: 'The update failed.', canUpdate: true, updating, update };
	if (status.data) {
		return { label: describeUpdate(status.data), canUpdate: status.data.state === 'available', updating, update };
	}

	return {
		label: status.isError ? 'Could not check for updates' : 'Checking for updates…',
		canUpdate: false,
		updating,
		update,
	};
}

/** The sidebar's update line after the version: whether a newer version exists, and the button to install it. */
export function UpdateStatus({ version }: { version?: string }) {
	const { label, canUpdate, updating, update } = useUpdate();

	return (
		<div className="flex flex-col items-start gap-2" aria-live="polite">
			<span className="text-[11px] leading-[14px] text-muted">
				{version && `${version} · `}
				<span>{label}</span>
			</span>
			{canUpdate && (
				<Button size="small" disabled={updating} onClick={update}>
					Update and restart
				</Button>
			)}
		</div>
	);
}

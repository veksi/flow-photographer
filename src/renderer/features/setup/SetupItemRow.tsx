import { useState } from 'react';
import type { SetupItem } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';

/** One line of the setup check. For a missing browser it offers the download; `onInstalled` runs the check again. */
export function SetupItemRow({ item, onInstalled }: { item: SetupItem; onInstalled: () => Promise<unknown> }) {
	const bridge = useBridge();
	const [installing, setInstalling] = useState(false);
	const [status, setStatus] = useState('');

	async function install() {
		setInstalling(true);
		setStatus('Downloading Chromium (about 150 MB)…');

		const result = await bridge.installBrowser().catch((error: unknown) => ({ ok: false, message: errorText(error) }));

		if (result.ok) {
			await onInstalled();
			setStatus('');
		} else {
			setStatus(result.message ?? 'The download failed.');
		}
		setInstalling(false);
	}

	// An optional item that is not ok is a hint: neutral, never red, and never "Missing" to a screen reader.
	const hint = item.optional === true && !item.ok;

	return (
		<li
			className={`flex items-center gap-3.5 px-[18px] py-3.5 not-first:border-t not-first:border-row-line ${item.ok || hint ? '' : 'bg-bad-bg/30'}`}
		>
			<span
				className={`grid size-7 shrink-0 place-items-center rounded-full ${item.ok ? 'bg-ok-bg text-ok-fg' : hint ? 'bg-neutral-bg text-neutral-fg' : 'bg-bad-bg text-bad-fg'}`}
			>
				{hint ? (
					<span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
				) : (
					<Icon name={item.ok ? 'check' : 'close'} size={item.ok ? 14 : 12} />
				)}
				<span className="sr-only">{item.ok ? 'Ready' : hint ? 'Optional' : 'Missing'}</span>
			</span>
			<span className="grid min-w-0 flex-1 gap-0.5">
				<span className="font-medium">{item.name}</span>
				<span className="text-[13px] text-muted">{item.detail}</span>
				{hint && <span className="text-[13px] text-soft">Optional</span>}
				{!item.ok && item.fix && <span className="text-[13px] text-soft">{item.fix}</span>}
				{status && <span className="text-[13px] text-muted">{status}</span>}
			</span>
			{!item.ok && item.action === 'install-browser' && (
				<Button size="small" disabled={installing} onClick={() => void install()}>
					Install
				</Button>
			)}
		</li>
	);
}

import { useState } from 'react';
import type { SetupItem } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';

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

	return (
		<li className="grid grid-cols-[20px_170px_1fr] items-baseline gap-x-2.5 gap-y-1 rounded-lg border border-line px-3 py-2.5">
			<span className={`font-bold ${item.ok ? 'text-ok' : 'text-bad'}`}>{item.ok ? '✓' : '✕'}</span>
			<span className="font-semibold">{item.name}</span>
			<span>{item.detail}</span>
			{!item.ok && item.fix && <span className="col-start-3 text-muted">{item.fix}</span>}
			{!item.ok && item.action === 'install-browser' && (
				<>
					<Button className="col-start-3 justify-self-start" disabled={installing} onClick={() => void install()}>
						Install
					</Button>
					<span className="col-start-3 text-muted">{status}</span>
				</>
			)}
		</li>
	);
}

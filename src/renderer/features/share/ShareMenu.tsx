import { useState } from 'react';
import type { Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { errorText } from '../../lib/text.ts';
import { Menu } from '../../ui/Menu.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { copiedText, longCodeText } from './shareText.ts';

type Message = { kind: 'done' | 'failed'; text: string } | null;

/**
 * The project header's Share menu: Copy share code and Export file…. Both happen in main; the window only asks.
 * The line under it says what happened; the next action replaces it.
 */
export function ShareMenu({ project }: { project: Project }) {
	const bridge = useBridge();
	const [message, setMessage] = useState<Message>(null);

	async function run(failure: string, action: () => Promise<string | null>) {
		setMessage(null);
		try {
			const text = await action();

			setMessage(text === null ? null : { kind: 'done', text });
		} catch (error) {
			setMessage({ kind: 'failed', text: `${failure}: ${errorText(error)}` });
		}
	}

	return (
		<>
			<Menu
				label="Share"
				text="Share"
				items={[
					{
						label: 'Copy share code',
						onSelect: () =>
							run("Couldn't copy the share code", async () => {
								const { long } = await bridge.copyShareCode(project.id);

								return long ? `${copiedText} ${longCodeText}` : copiedText;
							}),
					},
					{
						label: 'Export file…',
						onSelect: () =>
							run("Couldn't export the file", async () => {
								const saved = await bridge.exportShareFile(project.id);

								return saved === null ? null : `Saved to ${saved}.`;
							}),
					},
				]}
			/>
			{message?.kind === 'done' && (
				<p role="status" className="m-0 basis-full text-[13px] text-muted">
					{message.text}
				</p>
			)}
			{message?.kind === 'failed' && <Notice>{message.text}</Notice>}
		</>
	);
}

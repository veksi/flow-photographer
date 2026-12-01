import type { Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import { errorText } from '../../lib/text.ts';
import { Menu } from '../../ui/Menu.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { copiedText, longCodeText } from './shareText.ts';

/** What the last Share action did, for the line under the header. */
export type ShareMessage = { kind: 'done' | 'failed'; text: string } | null;

/**
 * The project header's Share menu: Copy share code and Export file…. Both happen in main; the window only asks.
 *
 * @param onMessage What happened, for `ShareMessageLine`; null clears the last one (a new action replaces it).
 */
export function ShareMenu({ project, onMessage }: { project: Project; onMessage: (message: ShareMessage) => void }) {
	const bridge = useBridge();

	async function run(failure: string, action: () => Promise<string | null>) {
		onMessage(null);
		try {
			const text = await action();

			onMessage(text === null ? null : { kind: 'done', text });
		} catch (error) {
			onMessage({ kind: 'failed', text: `${failure}: ${errorText(error)}` });
		}
	}

	return (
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
	);
}

/** The line under the project header that says what the last Share action did. */
export function ShareMessageLine({ message }: { message: ShareMessage }) {
	if (message?.kind === 'failed') return <Notice>{message.text}</Notice>;

	return message ? (
		<p role="status" className="m-0 text-[13px] text-text">
			{message.text}
		</p>
	) : null;
}

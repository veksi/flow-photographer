import { useQueryClient } from '@tanstack/react-query';
import { Fragment } from 'react';
import type { Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import type { LoginStatus } from '../../lib/loginStatus.ts';
import { keys } from '../../lib/queries.ts';
import { errorText, timeAgo } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Card } from '../../ui/Card.tsx';
import { useLoginStatus } from './loginStatus.ts';

type Tone = '' | 'ok' | 'bad';

type CardState = {
	text: string;
	tone?: Tone;
	detail?: string;
	buttons: ('confirm' | 'cancel' | 'check' | 'logOut' | 'logInAgain' | 'logIn')[];
};

const messageOf = (status: LoginStatus) => ('message' in status ? status.message : undefined);

/** What the card says for a status: the line, its colour, an optional detail and which buttons go with it. */
function describe(status: LoginStatus | undefined, project: Project): CardState {
	const state = status?.state ?? 'checking';

	if (!status || state === 'checking') return { text: 'Checking the saved login…', buttons: [] };
	if (state === 'busy' || state === 'waiting') {
		return {
			text: 'Waiting for you to log in in the browser window',
			detail: 'The window closes by itself once you reach the app.',
			buttons: ['confirm', 'cancel'],
		};
	}
	if (state === 'logged-in') {
		const savedAt = ('savedAt' in status && status.savedAt) || project.session?.savedAt;

		return {
			text: savedAt ? `Logged in · saved ${timeAgo(savedAt)}` : 'Logged in',
			tone: 'ok',
			buttons: ['check', 'logOut'],
		};
	}
	if (state === 'expired') return { text: 'Session expired', tone: 'bad', buttons: ['logInAgain'] };
	if (state === 'unreachable') {
		return { text: "Can't reach the address", tone: 'bad', detail: messageOf(status), buttons: ['check'] };
	}
	if (state === 'timed-out') return { text: 'Login timed out', buttons: ['logIn'] };
	if (state === 'error') {
		return { text: messageOf(status) || 'Something went wrong.', tone: 'bad', buttons: ['logIn', 'check'] };
	}

	return { text: 'Not logged in', detail: messageOf(status), buttons: ['logIn'] };
}

const toneClass: Record<Tone, string> = { '': '', ok: 'text-ok', bad: 'text-bad' };

/** The Login card: whether the project's saved login works, and how to log in, check again or log out. */
export function LoginCard({ project }: { project: Project }) {
	const bridge = useBridge();
	const client = useQueryClient();
	const { id } = project;
	const view = describe(useLoginStatus(id), project);

	async function logIn() {
		try {
			await bridge.startLogin(id);
		} catch (error) {
			const status: LoginStatus = { state: 'error', message: `Couldn't start the login: ${errorText(error)}` };

			client.setQueryData(keys.session(id), status);
		}
	}

	async function logOut() {
		const none: LoginStatus = { state: 'none' };

		await bridge.logout(id);
		client.setQueryData(keys.session(id), none);
		await client.invalidateQueries({ queryKey: keys.projects });
	}

	const buttons = {
		confirm: (
			<Button variant="link" onClick={() => void bridge.confirmLogin()}>
				I'm logged in
			</Button>
		),
		cancel: (
			<Button variant="ghost" onClick={() => void bridge.cancelLogin()}>
				Cancel
			</Button>
		),
		check: (
			<Button variant="ghost" onClick={() => void client.refetchQueries({ queryKey: keys.session(id) })}>
				Check again
			</Button>
		),
		logOut: (
			<Button variant="ghost" onClick={() => void logOut()}>
				Log out
			</Button>
		),
		logInAgain: <Button onClick={() => void logIn()}>Log in again</Button>,
		logIn: <Button onClick={() => void logIn()}>Log in</Button>,
	};

	return (
		<Card>
			<h2>Login</h2>
			<p className={`m-0 ${toneClass[view.tone ?? '']}`} aria-live="polite">
				{view.text}
			</p>
			{view.detail && <p className="m-0 text-muted">{view.detail}</p>}
			<div className="flex flex-wrap items-center gap-2">
				{view.buttons.map((name) => (
					<Fragment key={name}>{buttons[name]}</Fragment>
				))}
			</div>
		</Card>
	);
}

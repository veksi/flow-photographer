import { useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import type { Project } from '../../../shared/types.ts';
import { useBridge } from '../../lib/bridge.tsx';
import type { LoginStatus } from '../../lib/loginStatus.ts';
import { keys } from '../../lib/queries.ts';
import { errorText } from '../../lib/text.ts';
import { Button } from '../../ui/Button.tsx';
import { Pill } from '../../ui/Pill.tsx';
import { describeLogin, loginPill, type LineTone } from './describeLogin.ts';
import { useLoginStatus } from './useLoginStatus.ts';

const toneClass: Record<LineTone, string> = { ok: 'text-ok-fg', bad: 'text-bad-fg' };

/** The environment card: the test address, whether the saved login works, and how to log in, check again or log out. */
export function LoginCard({ project }: { project: Project }) {
	const bridge = useBridge();
	const client = useQueryClient();
	const { id } = project;
	const status = useLoginStatus(id);
	const view = describeLogin(status, project);
	const pill = loginPill(status);
	/** Why Log out was refused (a run is using the login); gone with the next try. */
	const [logoutError, setLogoutError] = useState('');

	async function logIn() {
		try {
			await bridge.startLogin(id);
		} catch (error) {
			const failed: LoginStatus = { state: 'error', message: `Couldn't start the login: ${errorText(error)}` };

			client.setQueryData(keys.session(id), failed);
		}
	}

	async function logOut() {
		const none: LoginStatus = { state: 'none' };

		setLogoutError('');
		try {
			await bridge.logout(id);
		} catch (error) {
			return setLogoutError(errorText(error));
		}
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
		<div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3.5">
			<section
				aria-labelledby={`env-${id}`}
				className="grid content-start gap-3.5 rounded-[14px] border border-env-1 bg-card-on px-[18px] py-4 shadow-[0_0_0_3px_color-mix(in_srgb,var(--c-env-1)_15%,transparent)]"
			>
				<div className="flex items-center justify-between gap-2">
					<div className="flex min-w-0 items-center gap-2.5">
						<span aria-hidden="true" className="size-2.5 flex-none rounded-[3px] bg-env-1" />
						<h2 id={`env-${id}`} className="m-0 truncate text-base font-medium">
							Test environment
						</h2>
					</div>
					<span className="flex-none">
						<Pill tone={pill.tone}>{pill.label}</Pill>
					</span>
				</div>
				<span className="text-muted wrap-anywhere">{project.testAddress}</span>
				<p className={`m-0 ${view.tone ? toneClass[view.tone] : ''}`} aria-live="polite">
					{view.text}
				</p>
				{view.detail && <p className="m-0 text-muted">{view.detail}</p>}
				{logoutError && (
					<p className="m-0 text-bad-fg" aria-live="polite">
						{logoutError}
					</p>
				)}
				<div className="flex flex-wrap items-center gap-2">
					{view.buttons.map((name) => (
						<Fragment key={name}>{buttons[name]}</Fragment>
					))}
				</div>
			</section>
		</div>
	);
}

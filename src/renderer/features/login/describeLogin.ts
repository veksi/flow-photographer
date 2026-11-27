import type { Project } from '../../../shared/types.ts';
import type { LoginStatus } from '../../lib/loginStatus.ts';
import { timeAgo } from '../../lib/text.ts';
import type { PillTone } from '../../ui/Pill.tsx';

export type LineTone = '' | 'ok' | 'bad';

export type LoginView = {
	text: string;
	tone?: LineTone;
	detail?: string;
	buttons: ('confirm' | 'cancel' | 'check' | 'logOut' | 'logInAgain' | 'logIn')[];
};

const messageOf = (status: LoginStatus) => ('message' in status ? status.message : undefined);

/** What the environment card says for a status: the line, its colour, an optional detail and which buttons go with it. */
export function describe(status: LoginStatus | undefined, project: Project): LoginView {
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

/** The pill at the top of the environment card. */
export function loginPill(status: LoginStatus | undefined): { tone: PillTone; label: string } {
	switch (status?.state) {
		case 'logged-in':
			return { tone: 'ok', label: 'Logged in' };
		case 'expired':
			return { tone: 'bad', label: 'Expired' };
		case 'busy':
		case 'waiting':
			return { tone: 'info', label: 'Waiting' };
		case 'unreachable':
			return { tone: 'bad', label: 'Unreachable' };
		case 'error':
			return { tone: 'bad', label: 'Error' };
		case 'none':
		case 'timed-out':
			return { tone: 'neutral', label: 'Not logged in' };
		default:
			return { tone: 'neutral', label: 'Checking…' };
	}
}

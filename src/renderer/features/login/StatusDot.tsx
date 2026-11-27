import type { LoginStatus } from '../../lib/loginStatus.ts';
import { dotTone } from './loginStatus.ts';

const tones = { ok: 'bg-ok', bad: 'bg-bad', none: 'bg-muted' };

/** A small dot for the saved login: green when logged in, red when expired, grey otherwise. */
export function StatusDot({ status }: { status?: LoginStatus }) {
	const tone = dotTone(status);

	return <span aria-hidden="true" data-tone={tone} className={`size-2 flex-none rounded-full ${tones[tone]}`} />;
}

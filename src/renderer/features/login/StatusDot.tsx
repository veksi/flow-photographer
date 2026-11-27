import type { LoginStatus } from '../../lib/loginStatus.ts';
import { dotTone } from './useLoginStatus.ts';

const tones = { ok: 'bg-ok-dot', bad: 'bg-bad-dot', none: 'bg-neutral-dot' };

/** A small dot for the saved login: green when logged in, red when expired, grey otherwise. */
export function StatusDot({ status }: { status?: LoginStatus }) {
	const tone = dotTone(status);

	return <span aria-hidden="true" data-tone={tone} className={`size-[7px] flex-none rounded-full ${tones[tone]}`} />;
}

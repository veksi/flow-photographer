/** A ring that fills as more of the setup is ok, with "ok/total" in the middle. */
export function SetupRing({ ok, total }: { ok: number; total: number }) {
	const radius = 22;
	const circumference = 2 * Math.PI * radius;

	return (
		<div aria-hidden="true" className="relative size-[52px] shrink-0">
			<svg width="52" height="52" viewBox="0 0 52 52" fill="none" strokeWidth="6" className="-rotate-90">
				<circle cx="26" cy="26" r={radius} className="stroke-track" />
				{total > 0 && ok > 0 && (
					<circle
						cx="26"
						cy="26"
						r={radius}
						className="stroke-ok-dot"
						strokeDasharray={`${(ok / total) * circumference} ${circumference}`}
					/>
				)}
			</svg>
			<span className="absolute inset-0 grid place-items-center text-[13px] font-bold">
				{total > 0 ? `${ok}/${total}` : '…'}
			</span>
		</div>
	);
}

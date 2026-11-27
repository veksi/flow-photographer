import type { Access, Flow, FlowEdit, FlowList } from '../../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';
import { Select } from '../../ui/Select.tsx';
import { accessLabels, accessValues } from './accessLabels.ts';
import { toEdits } from './toEdits.ts';

const chipBase = 'rounded-full border px-2 py-px text-xs';

function MissingChip({ className = '' }: { className?: string }) {
	return <span className={`${chipBase} border-bad text-bad ${className}`}>Not found in last scan</span>;
}

/** One flow in the list: a summary line that expands to its access, its screens and its actions. */
export function FlowItem({
	flow,
	list,
	open,
	onToggle,
	onSave,
	onEdit,
}: {
	flow: Flow;
	list: FlowList;
	open: boolean;
	onToggle: (open: boolean) => void;
	onSave: (edits: FlowEdit[]) => void;
	onEdit: () => void;
}) {
	const count = flow.screens.length;

	function changeAccess(access: Access) {
		onSave(toEdits(list.flows).map((edit) => (edit.id === flow.id ? { ...edit, access } : edit)));
	}

	function remove() {
		if (!confirm(`Delete ${flow.name}? A scan won't add it back.`)) return;
		onSave(toEdits(list.flows.filter((other) => other.id !== flow.id)));
	}

	return (
		<details
			open={open}
			onToggle={(event) => onToggle(event.currentTarget.open)}
			className="group rounded-lg border border-line"
		>
			<summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1.5 px-3 py-2.5 before:text-muted before:content-['▸'] group-open:before:content-['▾']">
				<span className="font-semibold">{flow.name}</span>
				<span className="text-muted">{flow.start}</span>
				<span
					className={`${chipBase} ${flow.access === 'logged-in' ? 'border-accent text-accent' : 'border-line text-muted'}`}
				>
					{accessLabels[flow.access]}
				</span>
				<span className="text-muted">{`${count} ${count === 1 ? 'screen' : 'screens'}`}</span>
				{flow.missing && <MissingChip />}
			</summary>
			<div className="grid gap-2.5 pr-3 pb-3 pl-[30px]">
				<label className="flex items-center gap-2">
					Starts
					<Select value={flow.access} onChange={(event) => changeAccess(event.target.value as Access)}>
						{accessValues.map((value) => (
							<option key={value} value={value}>
								{accessLabels[value]}
							</option>
						))}
					</Select>
				</label>
				{count ? (
					<ol className="m-0 grid list-decimal gap-1 pl-5">
						{flow.screens.map((screen) => (
							<li key={screen.id}>
								<span>{screen.name}</span>
								<span className="ml-2 text-muted">{screen.kind === 'state' ? 'state' : 'page'}</span>
								{screen.missing && <MissingChip className="ml-2" />}
							</li>
						))}
					</ol>
				) : (
					<p className="my-3.5 text-muted">No screens yet.</p>
				)}
				<div className="flex flex-wrap items-center gap-2">
					<Button variant="ghost" onClick={onEdit}>
						Edit
					</Button>
					<Button variant="danger" onClick={remove}>
						Delete flow
					</Button>
				</div>
			</div>
		</details>
	);
}

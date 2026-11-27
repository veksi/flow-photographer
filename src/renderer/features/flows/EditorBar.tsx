import { Button } from '../../ui/Button.tsx';

/**
 * The editor's top bar: the breadcrumb, a note while the form differs from what was opened, Cancel, and Save flow. The
 * Save button submits the editor's form.
 */
export function EditorBar({
	project,
	flow,
	changed,
	saving,
	onCancel,
}: {
	project: string;
	flow: string;
	changed: boolean;
	saving: boolean;
	onCancel: () => void;
}) {
	return (
		<header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
			<nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2.5 text-muted">
				<span>{project}</span>
				<span aria-hidden="true">/</span>
				<span className="font-medium text-text">{flow}</span>
			</nav>
			<div className="flex items-center gap-3">
				{changed && (
					<span className="inline-flex items-center gap-1.5 text-xs text-warn-ink">
						<span aria-hidden="true" className="size-1.5 rounded-full bg-warn-dot" />
						Unsaved changes
					</span>
				)}
				<Button variant="secondary" onClick={onCancel}>
					Cancel
				</Button>
				<Button type="submit" disabled={saving}>
					Save flow
				</Button>
			</div>
		</header>
	);
}

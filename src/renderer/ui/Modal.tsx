import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const widths = {
	md: 'w-[min(560px,calc(100vw-48px))]',
	lg: 'w-[min(880px,calc(100vw-48px))]',
	full: 'w-[min(1040px,calc(100vw-48px))]',
};

/**
 * A modal dialog. It opens with `showModal` while `open` is true, and asks to close on Escape and on a click on the
 * backdrop; it never closes itself, the caller stops drawing it (or sets `open` to false). It is drawn into the page body,
 * so a dialog opened from inside a form never sends that form. The content brings its own padding.
 *
 * @param labelledBy The id of the heading inside that names the dialog.
 * @param size The width: `md` for a short form, `lg` for a review, `full` for a picture viewer.
 */
export function Modal({
	open,
	onClose,
	labelledBy,
	size = 'md',
	children,
}: {
	open: boolean;
	onClose: () => void;
	labelledBy: string;
	size?: 'md' | 'lg' | 'full';
	children: ReactNode;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	// Whether the press began on the backdrop: a drag that selects text inside and is released outside must not close.
	const pressedBackdrop = useRef(false);

	useEffect(() => {
		const element = dialog.current;

		if (element && !element.open) element.showModal();

		return () => element?.close();
	}, [open]);

	if (!open) return null;

	return createPortal(
		<dialog
			ref={dialog}
			aria-labelledby={labelledBy}
			onCancel={(event) => {
				// The caller closes the dialog by no longer drawing it.
				event.preventDefault();
				onClose();
			}}
			onMouseDown={(event) => {
				pressedBackdrop.current = event.target === event.currentTarget;
			}}
			// A click on the backdrop has the dialog itself as its target; the padding is inside, so a click there does not.
			onClick={(event) => {
				if (pressedBackdrop.current && event.target === event.currentTarget) onClose();
				pressedBackdrop.current = false;
			}}
			className={`m-auto max-h-[calc(100vh-48px)] ${widths[size]} overflow-y-auto rounded-[18px] border border-line bg-panel p-0 text-text`}
		>
			{children}
		</dialog>,
		document.body
	);
}

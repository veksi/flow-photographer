import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { RunWait as Wait } from '../../../shared/types.ts';
import { RunWait } from './RunWait.tsx';

const now = Date.parse('2026-12-10T12:00:00.000Z');
const asked = (overrides: Partial<Wait> = {}): Wait => ({
	kind: 'asked',
	flowId: 'offers',
	flowName: 'Offers',
	screenName: 'Summary',
	reason: 'Enter the code from the text message.',
	lastNote: null,
	deadline: new Date(now + 9.5 * 60_000).toISOString(),
	inexact: false,
	error: null,
	...overrides,
});
const paused = (overrides: Partial<Wait> = {}): Wait => asked({ kind: 'paused', deadline: null, ...overrides });

function setup(wait: Wait, answer: () => Promise<string | null> = async () => null) {
	const onAnswer = vi.fn(answer);
	const onCancel = vi.fn();
	const user = userEvent.setup();

	render(<RunWait wait={wait} onAnswer={onAnswer} onCancel={onCancel} now={() => now} />);

	return { onAnswer, onCancel, user };
}

test("an asked wait shows the flow, the screen, Claude's line, the last note and the minutes left", () => {
	setup(asked({ lastNote: 'Typed the code.' }));

	expect(screen.getByRole('heading', { name: 'Waiting for you' })).toHaveAttribute('aria-live', 'polite');
	expect(screen.getByText("'Offers' · reaching 'Summary'")).toBeInTheDocument();
	expect(screen.getByText('Claude can\'t go on: "Enter the code from the text message."')).toBeInTheDocument();
	expect(
		screen.getByText('A browser window is open on that page. Do the step there, then come back here.')
	).toBeInTheDocument();
	expect(screen.getByText('Last time you wrote: "Typed the code."')).toBeInTheDocument();
	expect(
		screen.getByLabelText('What you did (kept with the recipe, shown next time and to teammates)')
	).toBeInTheDocument();
	expect(screen.getByText('Never write a code, a password or a link here.')).toBeInTheDocument();
	expect(screen.getByText('Waits 9 more minutes, then goes on with the other flows.')).toBeInTheDocument();
});

test('the screen is left out when it is not known, and the last note when there is none', () => {
	setup(asked({ screenName: null }));

	expect(screen.getByText("'Offers'")).toBeInTheDocument();
	expect(screen.queryByText(/reaching/)).not.toBeInTheDocument();
	expect(screen.queryByText(/Last time you wrote/)).not.toBeInTheDocument();
});

test('Done sends the note, Skip sends a skip, Cancel run calls onCancel', async () => {
	const { onAnswer, onCancel, user } = setup(asked());

	await user.type(screen.getByRole('textbox'), 'Typed the code.');
	await user.click(screen.getByRole('button', { name: 'Done, continue' }));

	expect(onAnswer).toHaveBeenCalledWith({ how: 'done', note: 'Typed the code.' });

	await user.click(screen.getByRole('button', { name: 'Skip' }));

	expect(onAnswer).toHaveBeenLastCalledWith({ how: 'skip', note: '' });

	await user.click(screen.getByRole('button', { name: 'Cancel run' }));

	expect(onCancel).toHaveBeenCalledOnce();
});

test('a refused Done shows its sentence and keeps the note', async () => {
	const { user } = setup(asked(), async () => 'Use at most 500 characters.');

	await user.type(screen.getByRole('textbox'), 'Typed the code.');
	await user.click(screen.getByRole('button', { name: 'Done, continue' }));

	expect(await screen.findByRole('alert')).toHaveTextContent('Use at most 500 characters.');
	expect(screen.getByRole('textbox')).toHaveValue('Typed the code.');
	expect(screen.getByRole('button', { name: 'Done, continue' })).toBeEnabled();
});

test('a button is off while its answer is on the way', async () => {
	let finish: (sentence: string | null) => void = () => {};
	const { user } = setup(asked(), () => new Promise((resolve) => (finish = resolve)));

	await user.click(screen.getByRole('button', { name: 'Done, continue' }));

	expect(screen.getByRole('button', { name: 'Done, continue' })).toBeDisabled();
	expect(screen.getByRole('button', { name: 'Skip' })).toBeDisabled();

	finish(null);

	expect(await screen.findByRole('button', { name: 'Skip' })).toBeEnabled();
});

test("the wait's own error shows", () => {
	setup(asked({ error: 'Stop on a page of the test app, then click Done.' }));

	expect(screen.getByRole('alert')).toHaveTextContent('Stop on a page of the test app, then click Done.');
});

test('a pause shows Continue and I did a step, and no Skip', async () => {
	const { onAnswer, user } = setup(paused());

	expect(screen.getByRole('heading', { name: 'Paused by you' })).toBeInTheDocument();
	expect(
		screen.getByText('A browser window is open where the run stopped. Leave it as it is, or do a step there.')
	).toBeInTheDocument();
	expect(screen.queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument();
	expect(screen.queryByRole('button', { name: 'Done, continue' })).not.toBeInTheDocument();

	await user.click(screen.getByRole('button', { name: 'Continue' }));

	expect(onAnswer).toHaveBeenLastCalledWith({ how: 'continue', note: '' });

	await user.type(screen.getByRole('textbox'), 'Logged in again.');
	await user.click(screen.getByRole('button', { name: 'I did a step, continue' }));

	expect(onAnswer).toHaveBeenLastCalledWith({ how: 'done', note: 'Logged in again.' });
});

test('a pause between screens shows no field and one Continue', () => {
	setup(paused({ kind: 'between' }));

	expect(screen.getByRole('heading', { name: 'Paused by you' })).toBeInTheDocument();
	expect(screen.getByText('Paused between screens.')).toBeInTheDocument();
	expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
	expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
	expect(screen.queryByRole('button', { name: 'I did a step, continue' })).not.toBeInTheDocument();
	expect(screen.getByRole('button', { name: 'Cancel run' })).toBeInTheDocument();
});

test('the footer says 1 more minute in the singular, and nothing for a pause', () => {
	const { unmount } = render(
		<RunWait
			wait={asked({ deadline: new Date(now + 90_000).toISOString() })}
			onAnswer={async () => null}
			onCancel={() => {}}
			now={() => now}
		/>
	);

	expect(screen.getByText('Waits 1 more minute, then goes on with the other flows.')).toBeInTheDocument();

	unmount();
	setup(paused());

	expect(screen.queryByText(/more minute/)).not.toBeInTheDocument();
});

test('the inexact line shows only when set', () => {
	const { unmount } = render(
		<RunWait wait={paused({ inexact: true })} onAnswer={async () => null} onCancel={() => {}} now={() => now} />
	);

	expect(screen.getByText('The window may not be exactly where the run stopped.')).toBeInTheDocument();

	unmount();
	setup(paused());

	expect(screen.queryByText(/may not be exactly/)).not.toBeInTheDocument();
});

test('the note field takes at most 500 characters', () => {
	setup(asked());

	expect(screen.getByRole('textbox')).toHaveAttribute('maxlength', '500');
});

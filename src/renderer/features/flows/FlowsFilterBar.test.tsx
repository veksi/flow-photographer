import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { countChoices, emptyFilter, type ChoiceCounts, type FlowFilter } from './flowFilter.ts';
import { FlowsFilterBar } from './FlowsFilterBar.tsx';

const counts: ChoiceCounts = countChoices({
	list: { scannedAt: null, dismissed: [], conflicts: [], resolved: [], sharedFiles: [], flows: [] },
	captures: undefined,
	outdated: undefined,
	links: undefined,
	frames: undefined,
});

type Props = Partial<Parameters<typeof FlowsFilterBar>[0]>;

function setup(props: Props = {}) {
	const onChange = vi.fn();

	render(
		<FlowsFilterBar filter={emptyFilter} counts={counts} hasFigmaPage summary={null} onChange={onChange} {...props} />
	);

	return { onChange, user: userEvent.setup() };
}

test('FlowsFilterBar: typing in the search box changes the text', async () => {
	const { onChange, user } = setup();

	await user.type(screen.getByRole('searchbox', { name: 'Search flows and screens' }), 'x');

	expect(screen.getByPlaceholderText('Search flows and screens')).toBeInTheDocument();
	expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...emptyFilter, text: 'x' });
});

test('FlowsFilterBar: ticking a choice adds it, and its chip removes it', async () => {
	const { onChange, user } = setup();

	await user.click(screen.getByRole('button', { name: 'Access' }));
	await user.click(screen.getByRole('menuitemcheckbox', { name: 'Logged in · 0' }));

	expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...emptyFilter, access: ['logged-in'] });
});

test('FlowsFilterBar: a chosen choice shows as a chip, and its button removes it', async () => {
	const filter: FlowFilter = { ...emptyFilter, access: ['logged-in'] };
	const { onChange, user } = setup({ filter });

	expect(screen.getByText('Logged in')).toBeInTheDocument();
	expect(screen.getByRole('button', { name: 'Access · 1' })).toBeInTheDocument();

	await user.click(screen.getByRole('button', { name: 'Remove filter: Logged in' }));

	expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...emptyFilter, access: [] });
});

test('FlowsFilterBar: the five menus list their choices with the counts', async () => {
	const { user } = setup();
	const menus = {
		Access: ['Logged in · 0', 'Logged out · 0', 'Not sure · 0'],
		Status: ['Ready · 0', 'New · 0', 'Not found in last scan · 0'],
		Screenshots: ['No screenshot · 0', "Couldn't reach · 0", 'Changed · 0', 'Outdated · 0'],
		Design: ['Linked to a design · 0', 'Not linked · 0'],
	};

	for (const [menu, items] of Object.entries(menus)) {
		await user.click(screen.getByRole('button', { name: menu }));

		for (const item of items) expect(screen.getByRole('menuitemcheckbox', { name: item })).toBeInTheDocument();

		await user.keyboard('{Escape}');
	}

	expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
});

test('FlowsFilterBar: Status offers Ignored and Deleted only while a flow is hidden', async () => {
	const { user } = setup({ counts: { ...counts, status: { ...counts.status, ignored: 3 } } });

	await user.click(screen.getByRole('button', { name: 'Status' }));

	expect(screen.getByRole('menuitemcheckbox', { name: 'Ignored · 3' })).toBeInTheDocument();
	expect(screen.queryByRole('menuitemcheckbox', { name: /^Deleted/ })).not.toBeInTheDocument();
});

test('FlowsFilterBar: More holds Kind, Figma and Added by, and Figma only with a Figma page', async () => {
	const { onChange, user } = setup();

	await user.click(screen.getByRole('button', { name: 'More' }));

	const menu = screen.getByRole('menu', { name: 'More' });

	expect(menu).toHaveTextContent(
		/Kind.*Page · 0.*State · 0.*Figma.*Placed · 0.*Not placed · 0.*Added by.*Scan · 0.*You · 0/
	);

	await user.click(screen.getByRole('menuitemcheckbox', { name: 'Not placed · 0' }));
	await user.click(screen.getByRole('menuitemcheckbox', { name: 'You · 0' }));

	expect(onChange).toHaveBeenNthCalledWith(1, { ...emptyFilter, figma: ['unplaced'] });
	expect(onChange).toHaveBeenNthCalledWith(2, { ...emptyFilter, origin: ['designer'] });
});

test('FlowsFilterBar: More has no Figma group without a Figma page', async () => {
	const { user } = setup({ hasFigmaPage: false });

	await user.click(screen.getByRole('button', { name: 'More' }));

	const menu = screen.getByRole('menu', { name: 'More' });

	expect(menu).toHaveTextContent(/Kind.*Added by/);
	expect(menu).not.toHaveTextContent('Figma');
	expect(screen.queryByRole('menuitemcheckbox', { name: /Placed/ })).not.toBeInTheDocument();
});

test('FlowsFilterBar: the summary and Clear show only while a filter is set', async () => {
	const { onChange, user } = setup({ summary: { flows: 5, total: 48, screens: 14 } });

	expect(screen.getByText('5 of 48 flows · 14 screens')).toBeInTheDocument();

	await user.click(screen.getByRole('button', { name: 'Clear' }));

	expect(onChange).toHaveBeenCalledExactlyOnceWith(emptyFilter);
});

test('FlowsFilterBar: the summary says "1 screen" for one', () => {
	setup({ summary: { flows: 1, total: 48, screens: 1 } });

	expect(screen.getByText('1 of 48 flows · 1 screen')).toBeInTheDocument();
});

test('FlowsFilterBar: with no summary there is no Clear button', () => {
	setup({ summary: null });

	expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
});

test('FlowsFilterBar: the summary is a polite live region', () => {
	setup({ summary: { flows: 5, total: 48, screens: 14 } });

	expect(screen.getByText('5 of 48 flows · 14 screens')).toHaveAttribute('aria-live', 'polite');
});

import { act, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { ApplyUpdateResult, UpdateStatus as UpdateStatusValue } from '../../../shared/types.ts';
import { keys } from '../../lib/queries.ts';
import { fakeBridge } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { UpdateStatus } from './UpdateStatus.tsx';

const available = (behind: number) => vi.fn(async (): Promise<UpdateStatusValue> => ({ state: 'available', behind }));

describe('UpdateStatus', () => {
	test('says the app is up to date', async () => {
		renderWithApp(<UpdateStatus />);

		expect(await screen.findByText('Up to date')).toBeInTheDocument();
		expect(screen.queryByRole('button')).not.toBeInTheDocument();
	});

	test('offers the update when there are newer commits', async () => {
		renderWithApp(<UpdateStatus />, { bridge: fakeBridge({ checkForUpdate: available(3) }) });

		expect(await screen.findByText('3 updates are available')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Update and restart' })).toBeInTheDocument();
	});

	test('says a newer version is available for a single commit', async () => {
		renderWithApp(<UpdateStatus />, { bridge: fakeBridge({ checkForUpdate: available(1) }) });

		expect(await screen.findByText('A newer version is available')).toBeInTheDocument();
	});

	test("shows the reason when the app can't update", async () => {
		renderWithApp(<UpdateStatus />, {
			bridge: fakeBridge({
				checkForUpdate: vi.fn(
					async (): Promise<UpdateStatusValue> => ({ state: 'local-changes', message: 'Local edits.' })
				),
			}),
		});

		expect(await screen.findByText('Local edits.')).toBeInTheDocument();
	});

	test('shows Updating… and disables the button while it applies', async () => {
		const { bridge, user } = renderWithApp(<UpdateStatus />, {
			bridge: fakeBridge({
				checkForUpdate: available(3),
				applyUpdate: vi.fn(() => new Promise<ApplyUpdateResult>(() => {})),
			}),
		});

		await user.click(await screen.findByRole('button', { name: 'Update and restart' }));

		expect(bridge.applyUpdate).toHaveBeenCalledTimes(1);
		expect(screen.getByText('Updating…')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Update and restart' })).toBeDisabled();
	});

	test('shows the message when the update fails', async () => {
		const { user } = renderWithApp(<UpdateStatus />, {
			bridge: fakeBridge({
				checkForUpdate: available(3),
				applyUpdate: vi.fn(async () => ({ ok: false, updated: false, message: 'Pull failed.' })),
			}),
		});

		await user.click(await screen.findByRole('button', { name: 'Update and restart' }));

		expect(await screen.findByText('Pull failed.')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Update and restart' })).toBeEnabled();
	});

	test('replaces the failure message with the result of a later check', async () => {
		const checkForUpdate = vi
			.fn<() => Promise<UpdateStatusValue>>()
			.mockResolvedValueOnce({ state: 'available', behind: 3 })
			.mockResolvedValue({ state: 'up-to-date' });
		const { client, user } = renderWithApp(<UpdateStatus />, {
			bridge: fakeBridge({
				checkForUpdate,
				applyUpdate: vi.fn(async () => ({ ok: false, updated: false, message: 'Pull failed.' })),
			}),
		});

		await user.click(await screen.findByRole('button', { name: 'Update and restart' }));
		expect(await screen.findByText('Pull failed.')).toBeInTheDocument();

		await act(async () => {
			await client.refetchQueries({ queryKey: keys.update });
		});

		expect(await screen.findByText('Up to date')).toBeInTheDocument();
		expect(screen.queryByText('Pull failed.')).not.toBeInTheDocument();
		expect(screen.queryByRole('button')).not.toBeInTheDocument();
	});
});

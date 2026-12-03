import { screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { defaultSettings } from '../../../shared/settings-defaults.ts';
import type { AppSettings } from '../../../shared/types.ts';
import { fakeBridge } from '../../test/fakeBridge.ts';
import { renderWithApp } from '../../test/render.tsx';
import { SettingsPage } from './SettingsPage.tsx';

const changed: AppSettings = {
	...defaultSettings,
	models: { ...defaultSettings.models, scan: 'opus' },
	opusRetry: false,
	warnRunPercent: 25,
};

const withSettings = (settings: AppSettings) =>
	fakeBridge({ getSettings: vi.fn(async () => structuredClone(settings)) });
const models = async (job: string) => within(await screen.findByRole('radiogroup', { name: job }));

test('shows the saved models with the default marked', async () => {
	renderWithApp(<SettingsPage />, { bridge: withSettings(changed) });

	const scan = await models('Scan');

	expect(scan.getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['Haiku', 'Sonnet (default)', 'Opus']);
	expect(scan.getByRole('radio', { name: 'Opus' })).toHaveAttribute('aria-checked', 'true');
	expect((await models('Screenshots')).getByRole('radio', { name: 'Sonnet (default)' })).toBeChecked();
	expect((await models('Explain changes')).getByRole('radio', { name: 'Haiku (default)' })).toBeChecked();
	expect((await models('Compare with design')).getByRole('radio', { name: 'Sonnet (default)' })).toBeChecked();
	expect(screen.getByRole('heading', { name: 'Claude' })).toBeInTheDocument();
});

test('shows the saved switches and limits', async () => {
	renderWithApp(<SettingsPage />, { bridge: withSettings(changed) });

	expect(
		await screen.findByRole('switch', { name: "Try screens it couldn't reach again with Opus" })
	).not.toBeChecked();
	expect(screen.getByLabelText('Warn when one run uses')).toHaveValue('25');
	expect(screen.getByLabelText('Warn when the plan passes')).toHaveValue('80');
	expect(screen.getByLabelText('Stop a run that uses')).toHaveValue('40');
	expect(screen.getAllByText('% of the 5-hour limit')).toHaveLength(2);
	expect(screen.getByText('%')).toBeInTheDocument();
});

test('saves a changed model', async () => {
	const { user, bridge } = renderWithApp(<SettingsPage />);

	await user.click((await models('Screenshots')).getByRole('radio', { name: 'Opus' }));
	await user.click(screen.getByRole('button', { name: 'Save' }));

	expect(bridge.saveSettings).toHaveBeenCalledWith({
		...defaultSettings,
		models: { ...defaultSettings.models, capture: 'opus' },
	});
});

test('saves the limits as whole numbers and the switches', async () => {
	const { user, bridge } = renderWithApp(<SettingsPage />);
	const stop = await screen.findByLabelText('Stop a run that uses');

	await user.clear(stop);
	await user.type(stop, '55');
	await user.click(screen.getByRole('switch', { name: "Try screens it couldn't reach again with Opus" }));
	await user.click(screen.getByRole('button', { name: 'Save' }));

	expect(bridge.saveSettings).toHaveBeenCalledWith({ ...defaultSettings, stopRunPercent: 55, opusRetry: false });
});

test('shows the error the save returns under its field', async () => {
	const { user } = renderWithApp(<SettingsPage />, {
		bridge: fakeBridge({
			saveSettings: vi.fn(async () => ({
				ok: false as const,
				errors: { stopRunPercent: 'Stop must be above the run warning.' },
			})),
		}),
	});
	const stop = await screen.findByLabelText('Stop a run that uses');

	await user.clear(stop);
	await user.type(stop, '5');
	await user.click(screen.getByRole('button', { name: 'Save' }));

	expect(await screen.findByText('Stop must be above the run warning.')).toBeInTheDocument();
	expect(stop).toHaveAccessibleDescription('Stop must be above the run warning.');
	expect(stop).toBeInvalid();
	expect(screen.getByLabelText('Warn when one run uses')).toBeValid();
});

test('Reset to defaults fills the defaults without saving', async () => {
	const { user, bridge } = renderWithApp(<SettingsPage />, { bridge: withSettings(changed) });

	await user.click(await screen.findByRole('button', { name: 'Reset to defaults' }));

	expect((await models('Scan')).getByRole('radio', { name: 'Sonnet (default)' })).toBeChecked();
	expect(screen.getByLabelText('Warn when one run uses')).toHaveValue('10');
	expect(screen.getByRole('switch', { name: "Try screens it couldn't reach again with Opus" })).toBeChecked();
	expect(bridge.saveSettings).not.toHaveBeenCalled();
});

test('Settings lists Place in Figma with Haiku chosen', async () => {
	renderWithApp(<SettingsPage />, { bridge: withSettings(defaultSettings) });

	expect((await models('Place in Figma')).getByRole('radio', { name: 'Haiku (default)' })).toBeChecked();
});

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { cspPlugin } from './vite/csp.ts';

export default defineConfig({
	root: 'src/renderer',
	base: './',
	build: {
		outDir: '../../dist/renderer',
		emptyOutDir: true,
	},
	plugins: [react(), tailwindcss(), cspPlugin()],
	test: {
		environment: 'jsdom',
		include: ['**/*.test.tsx', '**/*.test.ts'],
		setupFiles: ['./test-setup.ts'],
	},
});

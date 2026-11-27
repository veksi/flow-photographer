import { defineConfig } from 'vite';

export default defineConfig({
	build: {
		outDir: 'dist',
		emptyOutDir: false,
		minify: false,
		lib: {
			entry: 'src/preload/preload.ts',
			formats: ['cjs'],
			fileName: () => 'preload.cjs',
		},
		rollupOptions: {
			external: ['electron'],
		},
	},
});

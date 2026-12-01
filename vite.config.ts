import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { withPwa } from '@vite-pwa/sveltekit';
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';

export default defineConfig({
	resolve: {
		alias: {
			'$lib': fileURLToPath(new URL('./src/lib', import.meta.url)),
			'#lib': fileURLToPath(new URL('./src/lib', import.meta.url))
		}
	},
	plugins: [
		withPwa(
			// SvelteKit options (formerly passed to sveltekit())
			{
				preprocess: vitePreprocess(),
				compilerOptions: {
					// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
					runes: ({ filename }: { filename: string }) =>
						filename.split(/[/\\]/).includes('node_modules') ? undefined : true
				},
				adapter: adapter({
					pages: 'build',
					assets: 'build',
					fallback: '404.html',
					precompress: false,
					strict: true
				}),
				paths: {
					base: '/omniedit'
				},
				prerender: {
					// Handle cases where links might point to IDs that don't exist.
					// See https://svelte.dev/docs/kit/configuration#prerender-handleMissingId
					handleMissingId: ({ id, path }: { id: string; path: string }) => {
						console.warn(`Missing ID "${id}" on page "${path}"`);
					}
				}
			},
			// PWA options
			{
				registerType: 'autoUpdate',
				manifest: {
					name: "Omniedit",
					short_name: "Omniedit",
					description: "Mobile-first extremely space-efficient text editor using an omnibox.",
					icons: [
						{
							src: "lucide-text-cursor-input.svg",
							sizes: "256x256",
							type: "image/svg+xml"
						},
						{
							src: "lucide-text-cursor-input-192.png",
							sizes: "192x192",
							type: "image/png"
						}
					],
					start_url: ".",
					display: "standalone",
					theme_color: "#4258ff",
					background_color: "#ffffff"
				}
			}
		)
	],
	ssr: {
		noExternal: ['@lucide/svelte']
	}
});

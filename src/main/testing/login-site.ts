import { createServer } from 'node:http';

/**
 * A tiny local site with a login form, for tests and for trying the login window by hand. It
 * accepts any username and password, keeps nothing, and sets one cookie: `sid=test`.
 *
 * - `/` goes to `/app` when logged in, else to `/login`.
 * - `/login` shows the form; posting it logs in.
 * - `/app` is the app page (no inputs); without the cookie it goes to `/login`.
 * - `/down` answers 503 with a plain error page, like an environment that is down.
 */

const page = (title: string, body: string) =>
	`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

const loginForm = page(
	'Log in',
	`<h1>Log in</h1>
	<form method="post" action="/login">
		<label>User <input name="user" type="text"></label>
		<label>Password <input name="password" type="password"></label>
		<button type="submit">Log in</button>
	</form>`
);

const appPage = page('App', '<h1>App</h1><p>You are logged in.</p>');

/** A saved session (Playwright's `storageState`) that the site takes as logged in. */
export const loggedInState = () => ({
	cookies: [
		{
			name: 'sid',
			value: 'test',
			domain: '127.0.0.1',
			path: '/',
			expires: -1,
			httpOnly: true,
			secure: false,
			sameSite: 'Lax' as const,
		},
	],
	origins: [],
});

export function startLoginSite(): Promise<{ url: string; close: () => Promise<void> }> {
	const server = createServer((request, response) => {
		const loggedIn = /(?:^|;\s*)sid=test(?:;|$)/.test(request.headers.cookie ?? '');
		const redirect = (location: string, headers: Record<string, string> = {}) => {
			response.writeHead(302, { Location: location, ...headers });
			response.end();
		};
		const html = (body: string) => {
			response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
			response.end(body);
		};
		const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;

		if (pathname === '/login' && request.method === 'POST') {
			// The form's content is read and thrown away.
			request.resume();
			request.on('end', () => redirect('/', { 'Set-Cookie': 'sid=test; HttpOnly; Path=/; SameSite=Lax' }));
		} else if (pathname === '/') redirect(loggedIn ? '/app' : '/login');
		else if (pathname === '/login') html(loginForm);
		else if (pathname === '/app') {
			if (loggedIn) html(appPage);
			else redirect('/login');
		} else if (pathname === '/down') {
			response.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
			response.end(page('Service unavailable', '<h1>503 Service unavailable</h1>'));
		} else {
			response.writeHead(404);
			response.end();
		}
	});

	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();
			const port = typeof address === 'object' && address ? address.port : 0;

			resolve({
				url: `http://127.0.0.1:${port}/`,
				close: () =>
					new Promise((done) => {
						server.closeAllConnections();
						server.close(() => done());
					}),
			});
		});
	});
}

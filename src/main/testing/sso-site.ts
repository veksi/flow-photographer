import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';

/**
 * Two tiny local servers for the single-sign-on tests: an app on `127.0.0.1` and an identity
 * provider on `localhost`, so the app's pages and the login page are on different hosts. Each
 * counts the requests it gets, as `"GET /login"`. Nothing here logs anyone in.
 *
 * The app:
 * - `/start` links to `/dash`, `/late`, `/later` and `/shot`.
 * - `/dash` sends the browser to the identity provider's login page (302), as an app does once its
 *   session is gone.
 * - `/hold` answers after 2 s: a request in flight that keeps a page's settle from ending.
 * - `/late` asks `/hold`, and opens `/dash` 300 ms after it loaded, once per tab: always during the
 *   settle that follows its load.
 * - `/later` keeps one request (`/tick`) in flight at all times, so a page's settle runs to its limit,
 *   and opens `/dash` 7.5 s after it loaded, once per tab.
 * - `/shot` shows a made-up email, and opens `/dash` the moment anything changes the page, such as
 *   the masking before a screenshot, once per tab.
 *
 * The identity provider answers `/login` with a login form, and anything else with 404.
 */

const page = (title: string, body: string) =>
	`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

const startPage = page(
	'Start',
	`<h1>Start</h1>
	<a href="/dash">Dashboard</a>
	<a href="/late">Late</a>
	<a href="/later">Later</a>
	<a href="/shot">Shot</a>`
);

/**
 * Opens `/dash` after `ms`, as an app's script does when it finds its session gone, and so lands on
 * the login page. Once per tab: the way back to this page does not go again.
 */
const awayOnce = (ms: number) =>
	`<script>
		if (!sessionStorage.getItem('went')) {
			sessionStorage.setItem('went', '1');
			setTimeout(() => location.assign('/dash'), ${ms});
		}
	</script>`;

/** Opens `/dash` once the page changes after it loaded. */
const awayOnChange = `<script>
	new MutationObserver((_, observer) => {
		observer.disconnect();
		if (!sessionStorage.getItem('went')) {
			sessionStorage.setItem('went', '1');
			location.assign('/dash');
		}
	}).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
</script>`;

const loginPage = page(
	'Sign in',
	`<h1>Sign in</h1>
	<form method="post" action="/login">
		<label>User <input name="user" type="text"></label>
		<label>Password <input name="password" type="password"></label>
		<button type="submit">Sign in</button>
	</form>`
);

export interface SsoSite {
	/** The app, on `127.0.0.1`. */
	url: string;
	/** Every request the identity provider got, as `"GET /login"`. */
	idpRequests: string[];
	close: () => Promise<void>;
}

function listen(server: Server): Promise<number> {
	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();

			resolve(typeof address === 'object' && address ? address.port : 0);
		});
	});
}

const closed = (server: Server) =>
	new Promise<void>((done) => {
		server.closeAllConnections();
		server.close(() => done());
	});

export async function startSsoSite(): Promise<SsoSite> {
	const idpRequests: string[] = [];
	let loginUrl = '';

	const html = (response: ServerResponse, body: string) => {
		response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
		response.end(body);
	};

	const idp = createServer((request, response) => {
		const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;

		idpRequests.push(`${request.method ?? 'GET'} ${pathname}`);
		request.resume();

		if (pathname === '/login' && request.method === 'GET') html(response, loginPage);
		else {
			response.writeHead(404);
			response.end();
		}
	});

	const app = createServer((request, response) => {
		const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;

		request.resume();

		if (pathname === '/start') html(response, startPage);
		else if (pathname === '/dash') {
			response.writeHead(302, { Location: loginUrl });
			response.end();
		} else if (pathname === '/hold') {
			setTimeout(() => {
				response.writeHead(200, { 'Content-Type': 'application/json' });
				response.end('{}');
			}, 2000);
		} else if (pathname === '/late') {
			html(response, page('Late', `<h1>Late</h1><script>fetch('/hold');</script>${awayOnce(300)}`));
		} else if (pathname === '/shot') {
			html(response, page('Shot', `<h1>Shot</h1><p>Contact: jane.doe@example.com</p>${awayOnChange}`));
		} else if (pathname === '/later') {
			html(
				response,
				page(
					'Later',
					`<h1>Later</h1>
					<script>
						const tick = () => fetch('/tick').then(tick, tick);
						tick();
					</script>
					${awayOnce(7500)}`
				)
			);
		} else if (pathname === '/tick') {
			setTimeout(() => {
				response.writeHead(200, { 'Content-Type': 'application/json' });
				response.end('{}');
			}, 200);
		} else {
			response.writeHead(404);
			response.end();
		}
	});

	const idpPort = await listen(idp);
	const appPort = await listen(app);

	loginUrl = `http://localhost:${idpPort}/login`;

	return {
		url: `http://127.0.0.1:${appPort}/`,
		idpRequests,
		close: async () => {
			await Promise.all([closed(app), closed(idp)]);
		},
	};
}

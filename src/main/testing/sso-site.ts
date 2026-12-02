import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';

/**
 * Two tiny local servers for the single-sign-on tests: an app on `127.0.0.1` and an identity
 * provider on `localhost`, so the app's pages and the login page are on different hosts. Each
 * counts the requests it gets, as `"GET /login"`. Nothing here logs anyone in.
 *
 * The app:
 * - `/start` links to `/dash`, `/late`, `/later`, `/shot` and `/shot-window`.
 * - `/dash` sends the browser to the identity provider's login page (302), as an app does once its
 *   session is gone.
 * - `/slow-dash` does the same as `/dash` after 1 s.
 * - `/always` opens `/dash` 100 ms after every time it is shown, also when it comes back from the
 *   browser's back-forward cache: an app that sends every load of a page to the login. (Not at once:
 *   a navigation during the load replaces the page in the history, so the way back would skip it.)
 * - `/loop` sends the browser to the identity provider's `/bounce` (302), whose page sends it straight
 *   back to `/loop`: a page that keeps leaving the host on its own.
 * - `/window` has a button that opens the identity provider's login page in a new window.
 * - `/hold` answers after 2 s: a request in flight that keeps a page's settle from ending.
 * - `/late` asks `/hold`, and opens `/dash` 300 ms after it loaded, once per tab: always during the
 *   settle that follows its load.
 * - `/later` keeps one request (`/tick`) in flight at all times, so a page's settle runs to its limit,
 *   and opens `/dash` 7.5 s after it loaded, once per tab.
 * - `/shot` shows a made-up email, and opens `/dash` the moment anything changes the page, such as
 *   the masking before a screenshot, once per tab.
 * - `/shot-window` does the same, but opens `/start` in a new window.
 *
 * The identity provider answers `/login` with a login form, `/bounce` as above, and anything else
 * with 404.
 */

const page = (title: string, body: string) =>
	`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

const startPage = page(
	'Start',
	`<h1>Start</h1>
	<a href="/dash">Dashboard</a>
	<a href="/late">Late</a>
	<a href="/later">Later</a>
	<a href="/shot">Shot</a>
	<a href="/shot-window">Shot window</a>`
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

/** Runs `code` once the page changes after it loaded, once per tab. */
const onChange = (code: string) => `<script>
	new MutationObserver((_, observer) => {
		observer.disconnect();
		if (!sessionStorage.getItem('went')) {
			sessionStorage.setItem('went', '1');
			${code};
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
	let appUrl = '';

	const html = (response: ServerResponse, body: string) => {
		response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
		response.end(body);
	};

	const idp = createServer((request, response) => {
		const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;

		idpRequests.push(`${request.method ?? 'GET'} ${pathname}`);
		request.resume();

		if (pathname === '/login' && request.method === 'GET') html(response, loginPage);
		else if (pathname === '/bounce') {
			html(response, page('Bounce', `<script>location.replace('${appUrl}loop');</script>`));
		} else {
			response.writeHead(404);
			response.end();
		}
	});

	const app = createServer((request, response) => {
		const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;

		request.resume();

		if (pathname === '/start') html(response, startPage);
		else if (pathname === '/slow-dash') {
			setTimeout(() => {
				response.writeHead(302, { Location: loginUrl });
				response.end();
			}, 1000);
		} else if (pathname === '/always') {
			html(
				response,
				page(
					'Always',
					`<h1>Always</h1><script>addEventListener('pageshow', () => setTimeout(() => location.assign('/dash'), 100));</script>`
				)
			);
		} else if (pathname === '/dash' || pathname === '/loop') {
			response.writeHead(302, { Location: pathname === '/dash' ? loginUrl : new URL('/bounce', loginUrl).href });
			response.end();
		} else if (pathname === '/window') {
			html(response, page('Window', `<button type="button" onclick="window.open('${loginUrl}')">New window</button>`));
		} else if (pathname === '/hold') {
			setTimeout(() => {
				response.writeHead(200, { 'Content-Type': 'application/json' });
				response.end('{}');
			}, 2000);
		} else if (pathname === '/late') {
			html(response, page('Late', `<h1>Late</h1><script>fetch('/hold');</script>${awayOnce(300)}`));
		} else if (pathname === '/shot') {
			html(
				response,
				page('Shot', `<h1>Shot</h1><p>Contact: jane.doe@example.com</p>${onChange(`location.assign('/dash')`)}`)
			);
		} else if (pathname === '/shot-window') {
			html(
				response,
				page(
					'Shot window',
					`<h1>Shot window</h1><p>Contact: jane.doe@example.com</p>${onChange(`window.open('/start')`)}`
				)
			);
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
	appUrl = `http://127.0.0.1:${appPort}/`;

	return {
		url: appUrl,
		idpRequests,
		close: async () => {
			await Promise.all([closed(app), closed(idp)]);
		},
	};
}

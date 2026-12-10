import { createServer } from 'node:http';

/**
 * A tiny local site with a login form, for tests and for trying the login window by hand. It
 * accepts any username and password, keeps nothing, and sets one cookie: `sid=test`.
 *
 * - `/` goes to `/app` when logged in, else to `/login`.
 * - `/login` shows the form; posting it logs in.
 * - `/app` is the app page (no inputs); without the cookie it goes to `/login`.
 * - `/down` answers 503 with a plain error page, like an environment that is down.
 * - `/missing` answers 404 with a page.
 *
 * It also has made-up pages for trying the screenshot tools: `/offers` (links, buttons that send
 * requests, a pop-up, an alert, a download), `/offers/new` (a form), `/offers/42`, `/redirect-away`
 * (to the same server under another host name), `/account/password` and `/logout-now` (logged in
 * only; the logout ends the session on the server too), `/slow`, `/prefs` (theme, language and a
 * width-dependent menu), `/people` (made-up personal data in text, fields, attributes, a shadow root
 * and a frame, for the masking tests), `/code` (one-time-code fields), `/late` (an email that arrives
 * from `/late-data` 300 ms after the page loaded), `/spa` (a click changes the route and loads its
 * heading and an email from `/late-data`), `/no-shot` (its script breaks the masking, so a
 * screenshot of it fails), `/sw.js`, `/file.txt`, and `/api/*` and `/graphql`, which record every
 * write they receive in `writes` (`"POST /api/offers"`) and answer `200 {}`.
 *
 * For the steps only a person can do: `/entry/<token>` (a made-up link from an email; `example` is not
 * a link anyone made: 404) shows a one-time-code field and a Verify button, which posts to
 * `/entry/<token>/verify`; that sets the cookie `verified=<token>` and goes back to `/entry/<token>`,
 * which then shows `Your documents` with the token printed as a reference and two links to `/entry/<token>/sign`: `Sign a document` and `Sign offer <token>`. `/wizard` keeps its three
 * steps in a script variable, so only a page that went through them shows `Step 3`. `/once` shows its
 * button the first time each address is asked for, so a recipe with a click on it can't be played again.
 * `/hop/<from>/<to>` goes on to `/entry/<to>` by itself half a second after it loaded, like a link that
 * redirects once its script has run.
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

const appPage = page('App', '<h1>App</h1><p>You are logged in.</p><a href="/logout-now">Log out now</a>');

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const offersPage = (otherUrl: string) =>
	page(
		'Offers',
		`<h1>Offers</h1>
	<a data-testid="new-offer" href="/offers/new">New offer</a>
	<a href="/offers/42">Offer 42</a>
	<button type="button">Edit</button>
	<button type="button">Edit</button>
	<button type="button" onclick="send('/api/search')">Search</button>
	<button type="button" onclick="send('/api/offers')">Save draft</button>
	<button type="button" onclick="send('/graphql', JSON.stringify({ query: 'query { offers { id } }' }))">Load</button>
	<button type="button" onclick="send('/graphql', JSON.stringify({ query: 'mutation { archive }' }))">Archive</button>
	<button type="button" onclick="navigator.sendBeacon('/api/track')">Beacon</button>
	<button type="button" onclick="window.open('/offers')">Popup</button>
	<button type="button" onclick="alert('Saved')">Alert</button>
	<a href="${otherUrl}offers">Away</a>
	<a href="/redirect-away">Redirect away</a>
	<a href="/file.txt" download>Download</a>
	<input type="file" aria-label="Attachment">
	<script>
		function send(path, body) {
			fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ?? '{}' }).catch(() => {});
		}
	</script>`
	);

const newOfferPage = page(
	'New offer',
	`<h1>New offer</h1>
	<form method="post" action="/api/offers">
		<label>Company name <input name="company" type="text"></label>
		<label>Country <select name="country"><option>Croatia</option><option>Slovenia</option></select></label>
		<button type="submit">Create offer</button>
	</form>`
);

const prefsPage = (language: string) =>
	page(
		'Preferences',
		`<style>
		#settings { display: none; }
		@media (min-width: 768px) { #settings { display: inline; } #menu { display: none; } }
	</style>
	<h1>Preferences</h1>
	<p id="theme"></p>
	<p>Language: ${escapeHtml(language)}</p>
	<button id="menu" type="button">Menu</button>
	<a id="settings" href="/offers/42">Settings</a>
	<script>
		document.getElementById('theme').textContent =
			'Theme: ' + (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
	</script>`
	);

const slowPage = page(
	'Slow',
	`<p>Loading</p>
	<script>
		setTimeout(() => {
			const heading = document.createElement('h1');

			heading.textContent = 'Ready';
			document.body.append(heading);
		}, 1000);
	</script>`
);

/** Made-up personal data in every place the masking looks: text, fields, attributes, a shadow root, a frame. */
const peoplePage = page(
	'People',
	`<h1>People</h1>
	<p>Email: jane.doe@example.com</p>
	<p>IBAN: GB82 WEST 1234 5698 7654 32</p>
	<p>Phone: +44 20 7946 0958</p>
	<p>Phone: 020 7946 0958</p>
	<p>Card: 4111 1111 1111 1111</p>
	<p>Not a card: 4111 1111 1111 1112</p>
	<p>Price: 1.234,00 € · Date: 01.12.2026 · Order 123456789</p>
	<p class="client-name">Ada Example</p>
	<p class="account-name">Light Ltd</p>
	<input aria-label="Contact" value="jane.doe@example.com">
	<input type="password" aria-label="Secret" value="test-secret-1">
	<input aria-label="Search" placeholder="jane.doe@example.com">
	<img alt="jane.doe@example.com" title="jane.doe@example.com" width="40" height="20" src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==">
	<div id="host"></div>
	<iframe srcdoc="<p>frame jane.doe@example.com</p>" width="300" height="60"></iframe>
	<script>
		document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML = '<p>shadow jane.doe@example.com</p><p class="account-name">Shadow Ltd</p>';
	</script>`
);

/** One-time-code fields in the three ways a page makes them, and an ordinary field that stays as it is. */
const codePage = page(
	'Code',
	`<h1>Code</h1>
	<input aria-label="Code" autocomplete="one-time-code" value="123456">
	<input aria-label="Number code" type="number" autocomplete="one-time-code" value="654321">
	<div>
		<input aria-label="Digit 1" maxlength="1" value="1">
		<input aria-label="Digit 2" maxlength="1" value="2">
		<input aria-label="Digit 3" maxlength="1" value="3">
		<input aria-label="Digit 4" maxlength="1" value="4">
	</div>
	<input aria-label="Name" value="Ada">`
);

/** A page whose data comes after it has loaded, as from an API. */
const latePage = page(
	'Late',
	`<h1>Late</h1>
	<p id="contact">Loading</p>
	<script>
		fetch('/late-data')
			.then((response) => response.json())
			.then((data) => (document.getElementById('contact').textContent = 'Contact: ' + data.email));
	</script>`
);

/**
 * A single-page app: "Open contact" changes the route without loading a document, and the heading and
 * an email come from `/late-data` 300 ms later.
 */
const spaPage = page(
	'Contacts',
	`<h1>Contacts</h1>
	<p id="contact"></p>
	<button type="button" id="open">Open contact</button>
	<script>
		document.getElementById('open').addEventListener('click', () => {
			history.pushState(null, '', '/spa/contact');
			document.querySelector('h1').textContent = 'Loading';
			fetch('/late-data')
				.then((response) => response.json())
				.then((data) => {
					document.querySelector('h1').textContent = 'Contact';
					document.getElementById('contact').textContent = 'Contact: ' + data.email;
				});
		});
	</script>`
);

const entryCodePage = (token: string) =>
	page(
		'Enter the code',
		`<h1>Enter the code</h1>
		<form method="post" action="/entry/${escapeHtml(token)}/verify">
			<label>One-time code <input name="code" type="text" autocomplete="one-time-code"></label>
			<button type="submit">Verify</button>
		</form>`
	);

/** The page after the step: a link named with the token, and the token printed as a reference. */
const entryDocumentsPage = (token: string) =>
	page(
		'Your documents',
		`<h1>Your documents</h1>
		<p>Reference ${escapeHtml(token)}</p>
		<a href="/entry/${escapeHtml(token)}/sign">Sign a document</a>
		<a href="/entry/${escapeHtml(token)}/sign">Sign offer ${escapeHtml(token)}</a>`
	);

/** The steps live in a script variable: a page loaded again starts at the first. */
const wizardPage = page(
	'Wizard',
	`<h1 id="title">Step 1</h1>
	<button type="button" id="next">Next</button>
	<script>
		let step = 1;

		document.getElementById('next').addEventListener('click', () => {
			step = Math.min(3, step + 1);
			document.getElementById('title').textContent = 'Step ' + step;
		});
	</script>`
);

const hopPage = (to: string) =>
	page(
		'Hop',
		`<h1>Hop</h1>
		<script>setTimeout(() => location.replace('/entry/${escapeHtml(to)}'), 500);</script>`
	);

const oncePage = (first: boolean) =>
	page('Once', `<h1>Once</h1>${first ? '<button type="button">Go once</button>' : '<p>Gone.</p>'}`);

/** A page whose own script replaces `Symbol.for`, which the masking needs: its screenshot fails. */
const noShotPage = page('No shot', `<h1>No shot</h1><script>Symbol.for = () => { throw new Error('No.'); };</script>`);

/** A worker that takes over a page and then writes: it shows whether service workers are blocked. */
const serviceWorker = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
	event.waitUntil(clients.claim().then(() => fetch('/api/offers', { method: 'POST' })));
});`;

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

export interface LoginSite {
	url: string;
	/** The same server under another host name (`localhost`, where `url` has `127.0.0.1`). */
	otherUrl: string;
	/** `"POST /api/offers"` for every write request received by `/api/*` and `/graphql`. */
	writes: string[];
	close: () => Promise<void>;
}

export function startLoginSite(): Promise<LoginSite> {
	const writes: string[] = [];
	// "Log out now" ends the session here too, so a saved session stops working until the next login.
	let revoked = false;
	let otherUrl = '';
	/** The addresses `/once` was asked for. */
	const askedOnce = new Set<string>();
	const server = createServer((request, response) => {
		const loggedIn = !revoked && /(?:^|;\s*)sid=test(?:;|$)/.test(request.headers.cookie ?? '');
		const redirect = (location: string, headers: Record<string, string> = {}) => {
			response.writeHead(302, { Location: location, ...headers });
			response.end();
		};
		const html = (body: string) => {
			response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
			response.end(body);
		};
		const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;

		const text = (type: string, body: string) => {
			response.writeHead(200, { 'Content-Type': type });
			response.end(body);
		};
		const method = request.method ?? 'GET';
		const hop = /^\/hop\/([^/]+)\/([^/]+)$/.exec(pathname);
		const entry = /^\/entry\/([^/]+)(\/verify|\/sign)?$/.exec(pathname);

		if (pathname === '/login' && method === 'POST') {
			// The form's content is read and thrown away.
			request.resume();
			request.on('end', () => {
				revoked = false;
				redirect('/', { 'Set-Cookie': 'sid=test; HttpOnly; Path=/; SameSite=Lax' });
			});
		} else if (pathname.startsWith('/api/') || pathname === '/graphql') {
			if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) writes.push(`${method} ${pathname}`);

			request.resume();
			request.on('end', () => text('application/json', '{}'));
		} else if (entry && entry[1] !== 'example' && entry[2] === '/verify' && method === 'POST') {
			const token = entry[1] ?? '';

			request.resume();
			request.on('end', () => {
				response.writeHead(303, { Location: `/entry/${token}`, 'Set-Cookie': `verified=${token}; Path=/` });
				response.end();
			});
		} else if (pathname === '/offers') html(offersPage(otherUrl));
		else if (pathname === '/offers/new') html(newOfferPage);
		else if (pathname === '/offers/42') html(page('Offer 42', '<h1>Offer 42</h1>'));
		else if (pathname === '/redirect-away') redirect(`${otherUrl}offers`);
		else if (pathname === '/account/password') {
			if (loggedIn)
				html(page('Change password', '<h1>Change password</h1><input type="password" aria-label="New password">'));
			else redirect('/login');
		} else if (pathname === '/logout-now') {
			if (loggedIn) {
				revoked = true;
				redirect('/login', { 'Set-Cookie': 'sid=; Max-Age=0; HttpOnly; Path=/; SameSite=Lax' });
			} else redirect('/login');
		} else if (pathname === '/slow') html(slowPage);
		else if (pathname === '/prefs') {
			const language = (request.headers['accept-language'] ?? '').split(',')[0]?.split(';')[0]?.trim() ?? '';

			html(prefsPage(language));
		} else if (pathname === '/people') html(peoplePage);
		else if (pathname === '/code') html(codePage);
		else if (pathname === '/late') html(latePage);
		else if (pathname === '/spa') html(spaPage);
		else if (entry && entry[1] !== 'example' && entry[2] === '/sign') html(page('Sign', '<h1>Sign</h1>'));
		else if (entry && entry[1] !== 'example' && entry[2] === undefined) {
			const token = entry[1] ?? '';
			const verified = request.headers.cookie?.split(/;\s*/).includes(`verified=${token}`) === true;

			html(verified ? entryDocumentsPage(token) : entryCodePage(token));
		} else if (entry && entry[1] === 'example') {
			response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
			response.end(page('Not found', '<h1>Not found</h1>'));
		} else if (hop) html(hopPage(hop[2] ?? ''));
		else if (pathname === '/wizard') html(wizardPage);
		else if (pathname === '/once') {
			const first = !askedOnce.has(request.url ?? '');

			askedOnce.add(request.url ?? '');
			html(oncePage(first));
		} else if (pathname === '/no-shot') html(noShotPage);
		else if (pathname === '/late-data') {
			setTimeout(() => text('application/json', JSON.stringify({ email: 'jane.doe@example.com' })), 300);
		} else if (pathname === '/sw.js') text('text/javascript', serviceWorker);
		else if (pathname === '/file.txt') text('text/plain; charset=utf-8', 'Made-up file content.\n');
		else if (pathname === '/') redirect(loggedIn ? '/app' : '/login');
		else if (pathname === '/login') html(loginForm);
		else if (pathname === '/app') {
			if (loggedIn) html(appPage);
			else redirect('/login');
		} else if (pathname === '/down') {
			response.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
			response.end(page('Service unavailable', '<h1>503 Service unavailable</h1>'));
		} else if (pathname === '/missing') {
			response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
			response.end(page('Not found', '<h1>Not found</h1>'));
		} else {
			response.writeHead(404);
			response.end();
		}
	});

	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();
			const port = typeof address === 'object' && address ? address.port : 0;

			otherUrl = `http://localhost:${port}/`;

			resolve({
				url: `http://127.0.0.1:${port}/`,
				otherUrl,
				writes,
				close: () =>
					new Promise((done) => {
						server.closeAllConnections();
						server.close(() => done());
					}),
			});
		});
	});
}

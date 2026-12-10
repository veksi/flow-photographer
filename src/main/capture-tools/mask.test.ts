import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Browser, BrowserServer, Page } from 'playwright-core';
import { defaultCaptureSettings } from '../../shared/capture-defaults.ts';
import { detectors } from '../../shared/types.ts';
import type { Detector, Masking } from '../../shared/types.ts';
import { connectBrowser, isBrowserInstalled, launchBrowserServer } from '../browser.ts';
import { startLoginSite } from '../testing/login-site.ts';
import { maskPage, maskString, maskedScreenshot, unmaskPage } from './mask.ts';

const skip = (await isBrowserInstalled()) ? false : 'Chromium for Playwright is not installed';
const all = [...detectors];
const bullets = (text: string) => '•'.repeat(text.length);
const email = 'jane.doe@example.com';

let site: Awaited<ReturnType<typeof startLoginSite>>;
let server: BrowserServer | undefined;
let browser: Browser | undefined;

before(async () => {
	site = await startLoginSite();

	if (!skip) {
		server = await launchBrowserServer();
		browser = await connectBrowser(server.wsEndpoint());
	}
});

after(async () => {
	await browser?.close();
	await server?.close();
	await site?.close();
});

test('maskString covers each kind of personal data and keeps the length', () => {
	const covered = (text: string, counts: Partial<Record<Detector, number>>) =>
		assert.deepEqual(maskString(text, all), { text: bullets(text), counts }, text);

	assert.deepEqual(maskString(`Mail ${email} now`, all), {
		text: `Mail ${bullets(email)} now`,
		counts: { email: 1 },
	});
	covered('GB82 WEST 1234 5698 7654 32', { iban: 1 });
	covered('GB82WEST12345698765432', { iban: 1 });
	covered('+44 20 7946 0958', { phone: 1 });
	covered('020 7946 0958', { phone: 1 });
	covered('4111 1111 1111 1111', { card: 1 });
	covered('4111-1111-1111-1111', { card: 1 });
	covered('4111111111111111', { card: 1 });
});

test('maskString leaves what only looks like personal data', () => {
	for (const text of [
		'4111 1111 1111 1112',
		'4111 1111-1111 1111',
		'1.234,00 €',
		'01.12.2026',
		'Order 123456789',
		'v2.0.1',
		'AB12 CDEF GHIJ',
		'Nothing here',
	]) {
		assert.deepEqual(maskString(text, all), { text, counts: {} }, text);
	}
});

test('maskString covers phone numbers with a group in parentheses', () => {
	for (const phone of ['+1 (555) 123-4567', '+44 (0)20 7946 0958', '+44(0)20 7946 0958']) {
		assert.deepEqual(maskString(`Call ${phone} now`, all), {
			text: `Call ${bullets(phone)} now`,
			counts: { phone: 1 },
		});
	}

	// Parentheses and times don't turn prices, dates or IDs into phone numbers.
	for (const text of ['01.12.2026 10:30', '01.12.2026 (10:30)', 'Total (0) 12 (3) 45', '0.99 (10 pcs)']) {
		assert.deepEqual(maskString(text, all), { text, counts: {} }, text);
	}
});

test('maskString applies only the enabled detectors', () => {
	assert.deepEqual(maskString(email, ['phone']), { text: email, counts: {} });
	assert.deepEqual(maskString(`${email} 020 7946 0958`, ['phone']), {
		text: `${email} ${bullets('020 7946 0958')}`,
		counts: { phone: 1 },
	});
});

test('maskString covers several matches in one text', () => {
	const { text, counts } = maskString(`${email}, 4111 1111 1111 1111 and ${email}`, all);

	assert.equal(text, `${bullets(email)}, ${bullets('4111 1111 1111 1111')} and ${bullets(email)}`);
	assert.deepEqual(counts, { card: 1, email: 2 });
});

const everything: Masking = { ...defaultCaptureSettings().masking, selectors: ['.client-name'] };
const nothing: Masking = {
	detectors: { email: false, iban: false, phone: false, card: false },
	selectors: [],
};

async function openPage(path: string): Promise<Page> {
	assert.ok(browser);

	const context = await browser.newContext();
	const page = await context.newPage();

	await page.goto(`${site.url}${path}`);

	return page;
}

const peoplePage = () => openPage('people');

/** Everything the masking could touch, read the way a person would: texts, values, attributes. */
const readPage = (page: Page) =>
	page.evaluate(() => {
		const texts: string[] = [];
		const fields: Array<Record<string, string | null>> = [];
		const visit = (root: Node) => {
			const walker = (root.ownerDocument ?? (root as Document)).createTreeWalker(
				root,
				NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
			);

			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				if (node.nodeType === Node.TEXT_NODE) {
					// A script's own source is not on the page.
					if (node.parentElement?.localName !== 'script') texts.push((node as Text).data);

					continue;
				}

				const element = node as HTMLInputElement;

				fields.push({
					// An empty `style` is what Playwright's own screenshot leaves on fields.
					...Object.fromEntries(
						element
							.getAttributeNames()
							.filter((name) => name !== 'style' || element.getAttribute('style'))
							.map((name) => [name, element.getAttribute(name)])
					),
					tag: element.localName,
					value: 'value' in element ? element.value : null,
				});

				if (element.shadowRoot) visit(element.shadowRoot);

				if (element.localName === 'iframe' && (element as unknown as HTMLIFrameElement).contentDocument) {
					visit((element as unknown as HTMLIFrameElement).contentDocument as Document);
				}
			}
		};

		visit(document);

		return { texts, fields, record: Symbol.for('flow-photographer.mask') in window };
	});

const textOf = async (page: Page) => {
	const { texts, fields } = await readPage(page);

	return [...texts, ...fields.map((field) => field.value ?? '')].join('\n');
};

test('masking covers text, values, attributes, shadow roots and frames', { skip }, async () => {
	const page = await peoplePage();

	try {
		const report = await maskPage(page, everything);
		const text = await textOf(page);

		for (const gone of ['example.com', 'GB82', '+44', '020 7946', '4111 1111 1111 1111', 'Ada Example']) {
			assert.ok(!text.includes(gone), gone);
		}

		for (const kept of ['4111 1111 1111 1112', '1.234,00', '01.12.2026', '123456789']) {
			assert.ok(text.includes(kept), kept);
		}

		const { fields } = await readPage(page);
		const contact = fields.find((field) => field['aria-label'] === 'Contact');
		const search = fields.find((field) => field['aria-label'] === 'Search');
		const image = fields.find((field) => field.tag === 'img');

		assert.equal(contact?.value, bullets(email));
		assert.equal(search?.placeholder, bullets(email));
		assert.equal(image?.alt, bullets(email));
		assert.equal(image?.title, bullets(email));
		assert.deepEqual(report.selectors, { '.client-name': 1 });
		assert.deepEqual(report.invalid, []);
		assert.ok(report.counts.email >= 5, `${report.counts.email} emails`);
		assert.ok(report.counts.phone >= 2 && report.counts.iban >= 1 && report.counts.card >= 1);
		assert.ok(report.areas.length > 0);

		for (const area of report.areas) assert.ok(area.width > 0 && area.height > 0, JSON.stringify(area));
	} finally {
		await page.context().close();
	}
});

test('areas are in page coordinates, also for text inside a frame', { skip }, async () => {
	const page = await peoplePage();

	try {
		const report = await maskPage(page, { ...nothing, detectors: everything.detectors });
		const frame = await page.locator('iframe').boundingBox();
		const scroll = await page.evaluate(() => ({ x: scrollX, y: scrollY }));

		assert.ok(frame);
		assert.ok(
			report.areas.some(
				(area) =>
					area.x >= frame.x + scroll.x &&
					area.y >= frame.y + scroll.y &&
					area.x + area.width <= frame.x + scroll.x + frame.width &&
					area.y + area.height <= frame.y + scroll.y + frame.height
			),
			JSON.stringify(report.areas)
		);
	} finally {
		await page.context().close();
	}
});

test('password fields are covered whatever the settings', { skip }, async () => {
	const page = await peoplePage();

	try {
		const report = await maskPage(page, nothing);
		const { fields } = await readPage(page);
		const secret = fields.find((field) => field['aria-label'] === 'Secret');

		assert.equal(secret?.value, bullets('test-secret-1'));
		assert.equal(report.counts.secret, 1);
		assert.equal(report.counts.email, 0);
		assert.ok((await textOf(page)).includes(email));
	} finally {
		await page.context().close();
	}
});

test('unmask puts the page back exactly', { skip }, async () => {
	const page = await peoplePage();

	try {
		const before = await readPage(page);

		await maskPage(page, everything);
		assert.notDeepEqual(await readPage(page), before);

		await unmaskPage(page);
		assert.deepEqual(await readPage(page), before);

		// Twice in a row, and asking again after unmasking, change nothing.
		await maskPage(page, everything);
		await maskPage(page, everything);
		await unmaskPage(page);
		await unmaskPage(page);
		assert.deepEqual(await readPage(page), before);
	} finally {
		await page.context().close();
	}
});

test('a selector that matches nothing or is broken is reported, never thrown', { skip }, async () => {
	const page = await peoplePage();

	try {
		const masking = { ...nothing, selectors: ['.missing', '.a[', '.client-name'] };
		const report = await maskPage(page, masking);

		assert.deepEqual(report.selectors, { '.missing': 0, '.client-name': 1 });
		assert.deepEqual(report.invalid, ['.a[']);

		await unmaskPage(page);

		const { png } = await maskedScreenshot(page, masking);

		assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	} finally {
		await page.context().close();
	}
});

test('a covered picture is hidden and comes back', { skip }, async () => {
	const page = await peoplePage();

	try {
		const before = await readPage(page);
		const report = await maskPage(page, { ...nothing, selectors: ['img', 'input[aria-label=Contact]'] });
		const { fields } = await readPage(page);

		assert.deepEqual(report.selectors, { img: 1, 'input[aria-label=Contact]': 1 });
		assert.equal(fields.find((field) => field.tag === 'img')?.style, 'visibility: hidden;');
		// The two covered elements, and the password field that is always covered.
		assert.equal(report.areas.length, 3);

		await unmaskPage(page);
		assert.deepEqual(await readPage(page), before);
	} finally {
		await page.context().close();
	}
});

test('the page is restored even when the screenshot fails', { skip }, async (t) => {
	const page = await peoplePage();

	try {
		const before = await readPage(page);

		t.mock.method(page, 'screenshot', async () => {
			throw new Error('no screenshot');
		});

		await assert.rejects(maskedScreenshot(page, everything), /no screenshot/);
		assert.deepEqual(await readPage(page), before);
		assert.equal(before.record, false);
	} finally {
		await page.context().close();
	}
});

test('a screenshot is taken while covered, and the page is back afterwards', { skip }, async () => {
	const page = await peoplePage();

	try {
		const before = await readPage(page);
		const { png, report } = await maskedScreenshot(page, everything);

		assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		assert.ok(report.counts.email >= 5);
		assert.deepEqual(await readPage(page), before);
	} finally {
		await page.context().close();
	}
});

test('the screenshot is taken while the page is covered', { skip }, async (t) => {
	const page = await peoplePage();

	try {
		const original = page.screenshot.bind(page);
		let seen: string | null = null;

		t.mock.method(page, 'screenshot', async (...args: Parameters<Page['screenshot']>) => {
			seen = await textOf(page);

			return original(...args);
		});

		await maskedScreenshot(page, everything);

		assert.ok(seen !== null, 'the screenshot was taken');

		for (const gone of ['example.com', 'GB82', '+44', 'Ada Example', 'test-secret-1']) {
			assert.ok(!(seen as string).includes(gone), `${gone} showed in the screenshot`);
		}

		assert.ok((seen as string).includes('•'));
	} finally {
		await page.context().close();
	}
});

test('one-time-code fields are covered whatever the settings', { skip }, async () => {
	const page = await openPage('code');

	try {
		const before = await readPage(page);
		const report = await maskPage(page, nothing);
		const { fields } = await readPage(page);
		const field = (label: string) => fields.find((candidate) => candidate['aria-label'] === label);

		assert.equal(field('Code')?.value, bullets('123456'));
		// A number field can't hold bullets, so it is hidden instead.
		assert.equal(field('Number code')?.style, 'visibility: hidden;');

		for (const digit of [1, 2, 3, 4]) assert.equal(field(`Digit ${digit}`)?.value, '•');

		assert.equal(field('Name')?.value, 'Ada');
		assert.equal(report.counts.secret, 6);

		await unmaskPage(page);
		assert.deepEqual(await readPage(page), before);
	} finally {
		await page.context().close();
	}
});

/** Puts a form on the page, covers it with no detectors on, and says how many fields were taken as secret. */
async function secretCount(html: string): Promise<{ secret: number; values: Array<string | null> }> {
	const page = await peoplePage();

	try {
		await page.evaluate((body) => {
			document.body.innerHTML = body;
		}, html);

		const report = await maskPage(page, nothing);
		const { fields } = await readPage(page);

		return {
			secret: report.counts.secret,
			values: fields.filter((field) => field.tag === 'input').map((field) => field.value),
		};
	} finally {
		await page.context().close();
	}
}

test('a 6-character tel field named "otp" is secret', { skip }, async () => {
	const { secret, values } = await secretCount(
		'<form><input type="tel" maxlength="6" name="otp" value="123456"></form>'
	);

	assert.equal(secret, 1);
	assert.deepEqual(values, [bullets('123456')]);
});

test('a 6-character text field with placeholder "Code" is secret', { skip }, async () => {
	const { secret, values } = await secretCount(
		'<form><input type="text" maxlength="6" placeholder="Code" value="123456"><input type="text" value="Ada"></form>'
	);

	assert.equal(secret, 1);
	assert.deepEqual(values, [bullets('123456'), 'Ada']);
});

test('a code field is found by its id, aria-label or pattern too', { skip }, async () => {
	const { secret } = await secretCount(
		'<form><input type="text" maxlength="6" id="verify-code" value="123456"></form>' +
			'<form><input type="text" maxlength="8" aria-label="Your PIN" value="12345678"></form>' +
			'<form><input type="text" maxlength="6" pattern="[0-9]{6}" value="123456"></form>'
	);

	assert.equal(secret, 3);
});

test('a 5-character text field named "postcode" in a long address form is not secret', { skip }, async () => {
	const { secret, values } = await secretCount(
		'<form>' +
			'<input type="text" name="first" value="Ada"><input type="text" name="last" value="Example">' +
			'<input type="text" name="street" value="Main"><input type="text" name="city" value="Town">' +
			'<input type="text" name="state" value="TS"><input type="text" maxlength="5" name="postcode" value="12345">' +
			'</form>'
	);

	assert.equal(secret, 0);
	assert.equal(values.at(-1), '12345');
});

test('a field named like a code is secret in a form of 2 text fields, not in a form of 6', { skip }, async () => {
	const code = '<input type="text" maxlength="6" name="zip-code" value="123456">';
	const text = (name: string) => `<input type="text" name="${name}" value="Ada">`;
	const small = await secretCount(`<form>${text('first')}${code}</form>`);
	const large = await secretCount(
		`<form>${['first', 'last', 'street', 'city', 'state'].map(text).join('')}${code}</form>`
	);

	assert.equal(small.secret, 1);
	assert.equal(large.secret, 0);
	assert.equal(large.values.at(-1), '123456');
});

test('without a form, the fields of the whole page are counted', { skip }, async () => {
	const text = (name: string) => `<input type="text" name="${name}" value="Ada">`;
	const busy = await secretCount(
		`${['first', 'last', 'street', 'city'].map(text).join('')}<input type="text" maxlength="6" name="pin" value="123456">`
	);
	const quiet = await secretCount(`${text('first')}<input type="text" maxlength="6" name="pin" value="123456">`);

	assert.equal(busy.secret, 0);
	assert.equal(quiet.secret, 1);
});

test('a short field with no code hint, or with the wrong length, is not secret', { skip }, async () => {
	const { secret } = await secretCount(
		'<form><input type="text" maxlength="6" name="nickname" value="abcdef"></form>' +
			'<form><input type="text" maxlength="12" name="otp" value="123456789012"></form>' +
			'<form><input type="text" maxlength="3" name="otp" value="123"></form>'
	);

	assert.equal(secret, 0);
});

test('a code field in an open shadow root is secret', { skip }, async () => {
	const page = await peoplePage();

	try {
		await page.evaluate(() => {
			const host = document.createElement('div');

			document.body.replaceChildren(host);
			host.attachShadow({ mode: 'open' }).innerHTML = '<input type="tel" maxlength="6" name="otp" value="123456">';
		});

		assert.equal((await maskPage(page, nothing)).counts.secret, 1);
	} finally {
		await page.context().close();
	}
});

test('a revealed password is covered like any password, whatever the settings', { skip }, async () => {
	const page = await peoplePage();

	try {
		await page.evaluate(() => {
			document.body.innerHTML =
				'<input aria-label="Revealed" type="text" autocomplete="current-password" value="hunter2hunter2">' +
				'<input aria-label="New" type="text" autocomplete="section-a new-password" value="hunter3hunter3">' +
				'<input aria-label="Cased" type="text" autocomplete="Username Current-Password" value="hunter4hunter4">' +
				'<input aria-label="Name" type="text" autocomplete="name" value="Ada">';
		});

		const before = await readPage(page);
		const report = await maskPage(page, nothing);
		const { fields } = await readPage(page);
		const field = (label: string) => fields.find((candidate) => candidate['aria-label'] === label);

		assert.equal(field('Revealed')?.value, bullets('hunter2hunter2'));
		assert.equal(field('New')?.value, bullets('hunter3hunter3'));
		assert.equal(field('Cased')?.value, bullets('hunter4hunter4'));
		assert.equal(field('Name')?.value, 'Ada');
		assert.equal(report.counts.secret, 3);

		await unmaskPage(page);
		assert.deepEqual(await readPage(page), before);
	} finally {
		await page.context().close();
	}
});

test('a chosen selector also covers matches inside open shadow roots', { skip }, async () => {
	const page = await peoplePage();

	try {
		const before = await readPage(page);
		const report = await maskPage(page, { ...nothing, selectors: ['.account-name'] });
		const text = await textOf(page);

		assert.deepEqual(report.selectors, { '.account-name': 2 });
		assert.ok(!text.includes('Light Ltd') && !text.includes('Shadow Ltd'), text);

		await unmaskPage(page);
		assert.deepEqual(await readPage(page), before);
	} finally {
		await page.context().close();
	}
});

test(
	'a pattern given to the mask is hidden in text and fields, with every detector off, and put back',
	{ skip },
	async () => {
		const page = await peoplePage();

		try {
			await page.evaluate(() => {
				document.body.insertAdjacentHTML(
					'beforeend',
					'<p id="ref">Ref 2024-00123 and x2024-00123</p><input aria-label="Ref" value="2024-00123">'
				);
			});

			const before = await readPage(page);
			const report = await maskPage(page, nothing, '(?<![A-Za-z0-9])(?:2024-00123)(?![A-Za-z0-9])');

			assert.equal(await page.locator('#ref').textContent(), 'Ref •••••••••• and x2024-00123');
			assert.equal(await page.getByLabel('Ref').inputValue(), '••••••••••');
			assert.deepEqual(report.counts, { card: 0, iban: 0, email: 0, phone: 0, secret: 1 });

			await unmaskPage(page);
			assert.deepEqual(await readPage(page), before);
		} finally {
			await page.context().close();
		}
	}
);

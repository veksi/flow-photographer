import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLoginWatcher, hostKey, isLoginPage, isLoginPath, isSameHost } from './login-page.js';

const app = 'https://example.com';
const appPage = { url: 'https://example.com/dashboard', hasPasswordField: false, hasOneTimeCodeField: false };
const loginForm = { url: 'https://example.com/login', hasPasswordField: true, hasOneTimeCodeField: false };
const codePage = { url: 'https://example.com/verify', hasPasswordField: false, hasOneTimeCodeField: true };
const ssoPage = { url: 'https://idp.example.org/authorize', hasPasswordField: false, hasOneTimeCodeField: false };

test('hostKey ignores scheme and www, keeps the port', () => {
	assert.equal(hostKey('http://www.Example.com/a'), 'example.com');
	assert.equal(hostKey('https://example.com:8443/'), 'example.com:8443');
	assert.equal(hostKey('ftp://example.com'), null);
	assert.equal(hostKey('not a url'), null);
});

test('isSameHost', () => {
	assert.ok(isSameHost('https://www.example.com/dashboard', 'http://example.com'));
	assert.ok(!isSameHost('http://localhost:4000/', 'http://localhost:3000/app/'));
	assert.ok(!isSameHost('https://login.microsoftonline.com/x', 'https://example.com'));
});

test('isLoginPath matches path and hash segments', () => {
	for (const url of [
		'https://e.com/login',
		'https://e.com/auth/callback',
		'https://e.com/#/sign-in',
		'https://e.com/app#/2FA',
		'https://e.com/sso?x=1',
		'https://e.com/mfa',
		'https://e.com/account/two-factor',
	]) {
		assert.ok(isLoginPath(url), url);
	}
	for (const url of [
		'https://e.com/',
		'https://e.com/author',
		'https://e.com/logins-report',
		'https://e.com/?next=/login',
	]) {
		assert.ok(!isLoginPath(url), url);
	}
});

test('isLoginPage', () => {
	assert.ok(!isLoginPage(appPage, app));
	assert.ok(isLoginPage({ ...appPage, hasPasswordField: true }, app));
	assert.ok(isLoginPage({ ...appPage, hasOneTimeCodeField: true }, app));
	assert.ok(isLoginPage({ ...appPage, url: 'https://idp.example.org/home' }, app));
});

test('watcher: no login page seen means never done', () => {
	const watcher = createLoginWatcher(app);

	assert.equal(watcher.observe(appPage, 0), false);
	assert.equal(watcher.observe(appPage, 1000), false);
	assert.equal(watcher.observe(appPage, 5000), false);
	assert.equal(watcher.seenLoginPage(), false);
});

test('watcher: done after 2 s on the app following a login page', () => {
	const watcher = createLoginWatcher(app);

	assert.equal(watcher.observe(loginForm, 0), false);
	assert.equal(watcher.observe(appPage, 100), false);
	assert.equal(watcher.observe(appPage, 2099), false);
	assert.equal(watcher.observe(appPage, 2100), true);
	assert.equal(watcher.seenLoginPage(), true);
});

test('watcher: a login page in between restarts the 2 s', () => {
	const watcher = createLoginWatcher(app);

	watcher.observe(loginForm, 0);
	watcher.observe(appPage, 100);
	assert.equal(watcher.observe(codePage, 1500), false);
	assert.equal(watcher.observe(appPage, 1600), false);
	assert.equal(watcher.observe(appPage, 3599), false);
	assert.equal(watcher.observe(appPage, 3600), true);
});

test('watcher: blank and browser error pages are not login pages', () => {
	const watcher = createLoginWatcher(app);
	const blank = { url: 'about:blank', hasPasswordField: false, hasOneTimeCodeField: false };
	const error = { url: 'chrome-error://chromewebdata/', hasPasswordField: false, hasOneTimeCodeField: false };

	assert.equal(watcher.observe(blank, 0), false);
	assert.equal(watcher.observe(error, 100), false);
	assert.equal(watcher.seenLoginPage(), false);
	assert.equal(watcher.observe(appPage, 200), false);
	assert.equal(watcher.observe(appPage, 5000), false);
});

test('watcher: SSO host never counts as done', () => {
	const watcher = createLoginWatcher(app);

	watcher.observe(loginForm, 0);
	assert.equal(watcher.observe(ssoPage, 100), false);
	assert.equal(watcher.observe(ssoPage, 5000), false);
});

test('watcher: acceptsOnClose', () => {
	const watcher = createLoginWatcher(app);

	assert.equal(watcher.acceptsOnClose(appPage), false, 'no login page seen yet');
	watcher.observe(loginForm, 0);
	assert.equal(watcher.acceptsOnClose(codePage), false, 'still on the code page');
	assert.equal(watcher.acceptsOnClose(ssoPage), false, 'on another host');
	assert.equal(watcher.acceptsOnClose(appPage), true);
});

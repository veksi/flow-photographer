/**
 * The sentences the capture guards, the tool server, a run's summary and the window all say.
 * Each lives here once, so a change to the wording is one edit and the copies can't drift apart.
 */
export const guardSentences = {
	/** A page on another host than the test address was refused. */
	offHost: 'That page is on another host, so it was not opened.',
	/** The saved login stopped working part-way through a run. */
	expired: 'Your login expired. Log in again, then take the rest.',
	/** The reason a screen is given when it took more steps than allowed. */
	tooManySteps: 'Took too many steps',
	/** A page opened a new window, which the guard closed. */
	popup: 'That opened a new window, so it was closed.',
} as const;

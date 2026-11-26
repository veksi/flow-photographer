// A local site with a login form, for trying the login window by hand. Accepts any username and
// password. Run: node scripts/login-test-site.js
import { startLoginSite } from '../src/main/testing/login-site.js';

const site = await startLoginSite();

console.log(`Login test site: ${site.url} (Ctrl+C to stop)`);

// Registers Swaperoo in your Contentful organization, uploads it and opens the install page.
// Safe to run again: it updates the app it made before.
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
process.chdir(decodeURIComponent(root));

const NAME = 'Swaperoo';
/** Where the app shows up. The same list as the manual steps in docs/INSTALL.md. */
const LOCATIONS = [
  { location: 'app-config' },
  { location: 'entry-sidebar' },
  { location: 'page', navigationItem: { name: NAME, path: '/' } },
];

const args = process.argv.slice(2);
const host = args.includes('--eu') ? 'api.eu.contentful.com' : (args.find((a) => a.startsWith('--host='))?.slice(7) ?? 'api.contentful.com');
const say = (text) => console.log(`\n${text}`);
const stop = (text) => {
  console.error(`\nStopped: ${text}`);
  process.exit(1);
};

/** Contentful packs its answer into the error's message. */
function reason(error) {
  try {
    const { status, message, details } = JSON.parse(error.message);
    return { status, text: [message, details?.reasons, details?.errors?.map((e) => e.details ?? e.name).join(', ')].flat().filter(Boolean).join(' ') };
  } catch {
    return { status: error.status, text: error.message };
  }
}

const [major, minor, patch] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && (minor < 22 || (minor === 22 && patch < 2)))) {
  stop(`Swaperoo needs Node.js 22.22.2 or newer, and this is ${process.versions.node}. Update Node.js, run "npm install" and try again.`);
}
if (!existsSync('node_modules/@contentful/app-scripts')) stop('Run "npm install" first.');

say('1 of 4. Building the app');
try {
  execSync('npm run build', { stdio: 'inherit' });
} catch {
  stop('The app couldn’t be built. The lines above say why.');
}

const { createClient } = require('contentful-management');
const inquirer = require('inquirer').default ?? require('inquirer');
const open = require('open').default ?? require('open');
const { getManagementToken } = require('@contentful/app-scripts/lib/get-management-token.js');
const { cacheEnvVars } = require('@contentful/app-scripts/lib/cache-credential/index.js');
const { createZipFileFromDirectory } = require('@contentful/app-scripts/lib/upload/create-zip-from-directory.js');

say('2 of 4. Signing in to Contentful');
console.log('If a browser window opens, sign in, copy the token it shows and paste it here. It’s kept in the file .env on this computer only.');
const token = await getManagementToken(host);
const client = createClient({ accessToken: token, host }, { type: 'plain' });

let organizations;
try {
  organizations = (await client.organization.getAll({ query: { limit: 100 } })).items;
} catch (e) {
  stop(`Contentful didn’t accept the token. ${reason(e).text}\nDelete the line CONTENTFUL_ACCESS_TOKEN from the file .env and try again.`);
}
if (!organizations.length) stop('This account doesn’t belong to an organization.');
const pick = async (message, choices) => (await inquirer.prompt([{ type: 'list', name: 'answer', message, choices }])).answer;
const known = organizations.find((o) => o.sys.id === process.env.CONTENTFUL_ORG_ID);
const organization =
  known ?? (organizations.length === 1 ? organizations[0] : await pick('Which organization should have the app?', organizations.map((o) => ({ name: o.name, value: o }))));
const organizationId = organization.sys.id;

say(`3 of 4. Registering ${NAME} in ${organization.name}`);
let definition;
try {
  const all = (await client.appDefinition.getMany({ organizationId, query: { limit: 1000 } })).items;
  definition = all.find((d) => d.sys.id === process.env.CONTENTFUL_APP_DEF_ID);
  const same = all.find((d) => d.name === NAME);
  if (!definition && same) {
    const update = await pick(`${organization.name} already has an app called ${NAME}. What should happen?`, [
      { name: 'Update that app with this version', value: true },
      { name: 'Keep it, and register a second one', value: false },
    ]);
    if (update) definition = same;
  }
  definition = definition
    ? await client.appDefinition.update({ organizationId, appDefinitionId: definition.sys.id }, { ...definition, locations: LOCATIONS })
    : await client.appDefinition.create({ organizationId }, { name: NAME, src: 'http://localhost:3000', locations: LOCATIONS });
} catch (e) {
  const { status, text } = reason(e);
  stop(status === 403 ? `Your role in ${organization.name} can’t register apps. Ask an Owner or Admin for the Developer role. ${text}` : `The app couldn’t be registered. ${text}`);
}
const appDefinitionId = definition.sys.id;
await cacheEnvVars({ CONTENTFUL_ORG_ID: organizationId, CONTENTFUL_APP_DEF_ID: appDefinitionId });

say('4 of 4. Uploading the app');
try {
  const file = await createZipFileFromDirectory('build');
  const uploader = createClient({ accessToken: token, host, hostUpload: host.replace(/^api/, 'upload') }, { type: 'plain' });
  const { sys: uploaded } = await uploader.appUpload.create({ organizationId }, { file });
  const bundle = await client.appBundle.create({ organizationId, appDefinitionId }, { appUploadId: uploaded.id });
  // Without an address of its own, Contentful serves the app from the upload.
  const { src: _, ...hosted } = await client.appDefinition.get({ organizationId, appDefinitionId });
  await client.appDefinition.update({ organizationId, appDefinitionId }, { ...hosted, bundle: { sys: { type: 'Link', linkType: 'AppBundle', id: bundle.sys.id } } });
} catch (e) {
  stop(`The upload didn’t work. ${reason(e).text}\nNothing in your spaces has changed, and you can run this again.`);
}

const url = `https://${host.replace('api', 'app')}/deeplink?link=apps&id=${appDefinitionId}`;
say(`${NAME} is ready. Choose a test space and environment in the window that opens, then press Install at the top.\nIf no window opens, go to:\n${url}`);
await open(url).catch(() => undefined);

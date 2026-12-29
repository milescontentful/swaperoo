# Swaperoo

A Contentful app for content and marketing teams. It changes words across a whole space and keeps content consistent, with a before and after for every change and an undo for every run.

- **Search and replace** changes one phrase or a whole list of them, in every text field, list and language, and in the titles and descriptions of media. Leave “Replace with” empty to only list where words are used, and download the list.
- **Clean up** applies ready-made fixes, from stray spaces to approved product names and your preferred words. **Check my content** shows how much each fix would change before you pick any, and opens just those changes.
- **Past runs** lists what was changed. Undo a run, finish one that was interrupted, or save it under a name to use again.
- **A panel beside each entry** starts a search from there and undoes the last bulk change to that entry.

## Try it

You need [Node.js](https://nodejs.org) 22.22.2 or newer.

```bash
npm install
npm run demo
```

Open http://localhost:3001. This is the real app on made-up content, with nothing connected to Contentful. Turn on **Large sample** for a messy space with 1,500 entries in five languages.

To put it in a space, follow [the install guide](docs/INSTALL.md). Known problems and untested parts are in [the working log](docs/WORKLOG.md).

## How it keeps content safe

- The undo record is saved **before** anything changes. If it can't be saved, nothing is changed.
- An entry that someone edits after the preview is left alone and reported.
- A run only saves. Publishing is a separate choice, follows the person's role, and always asks first with a list of the entries that use the ones going live.
- Entries that already had unpublished edits are never published by a run.
- Page addresses and links start unticked, and “Tick all” leaves them out, because changing them can break things.
- Undo works field by field. It puts the old text back only where the field still holds what the run wrote.

## Commands

| Command | What it does |
| --- | --- |
| `npm run demo` | Runs the app on sample content at port 3001 |
| `npm start` | Runs the app at port 3000, for use inside Contentful |
| `npm test` | Runs the tests |
| `npm run build` | Checks types and builds into `build/` |
| `npm run setup` | Builds the app, registers it in your Contentful organization and uploads it. Run it again to update. |
| `npm run install-app` | Opens Contentful to install the app in a space |

## Code layout

| Folder | What is in it |
| --- | --- |
| `src/engine` | Matching, clean-up rules, field checks, applying and undoing. No React and no Contentful packages. |
| `src/contentful` | Reading and saving entries, request limits, undo records and settings |
| `src/ui` | The screens, built with Contentful's Forma 36 |
| `scripts` | The `setup` command |
| `src/demo` | A stand-in for Contentful with sample content, used by the demo and the tests |

The clean-up rules also work on text that isn't in Contentful yet:

```ts
import { DEFAULT_STANDARDS, normalizeValue } from './src/engine';

const context = {
  type: 'Symbol', // short text; also 'Text', 'RichText' or 'Array'
  locale: 'en-US',
  standards: { ...DEFAULT_STANDARDS, names: [{ approved: 'Acme Router', variants: ['Acme Box'] }] },
};

normalizeValue('  The acme-router  guide ', context, ['trim', 'spaces', 'names']);
// { value: 'The Acme Router guide', ruleIds: ['trim', 'spaces', 'names'] }
```

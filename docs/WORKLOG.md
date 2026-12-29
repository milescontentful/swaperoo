# Working log

Bugs, install problems and open questions. Newest first in each list. When you find something, add a line with the date, what you did, what happened and what you expected.

## State of this version (0.6.0, 2026-12-29)

Tested against a strict stand-in for Contentful, with a small sample and a made-up space of over 1,000 messy entries in five languages. Every run in those tests is undone and compared character by character. The built app was also driven from install to publish, undo and the entry panel through Contentful's real app SDK, with a stand-in page around it. **It has not run in a real Contentful space.**

## Check in a real space

These rest on Contentful's documentation or developer packages, and only a real space can confirm them.

| # | What to check | Why it matters | Result |
| --- | --- | --- | --- |
| 1 | The settings screen can add the “Swaperoo run” content type **before** the app is installed | The first install depends on it. If it fails, choose the browser option, install, then switch. | |
| 2 | The entry panel appears for the chosen content types after saving Settings | Uses Contentful's sidebar assignment | |
| 3 | Reading a large space (over 10,000 entries) reaches the end | The app now uses cursors, which have no such limit | Partly. Cursors and the filters for entries work on real content. The whole app hasn't read a large space yet. |
| 4 | Publish permission is judged correctly for roles with rules, such as “only blog posts” | The publish button depends on it. Contentful checks again when publishing. | |
| 5 | An entry with languages published one by one is only saved | Publishing it would release every language | |
| 6 | Undo records in the browser survive closing the page | Browsers can block storage for embedded apps. The app says so when that happens. | |
| 7 | “Open search and replace” in the entry panel carries the words over | Uses the page's address | |
| 8 | Someone typing in an entry during a run | The entry should be left alone and reported | |
| 9 | Error messages are readable | Contentful's real errors may look different from the ones in the tests | |

## Install problems

| Date | Problem | Status |
| --- | --- | --- |
| 2026-12-29 | `npm run setup` registers and uploads the app. It has only met a stand-in for Contentful's API, not a real organization. | If it fails, follow “Doing step 2 by hand” in the install guide |
| 2026-12-29 | Registering by hand asks eight questions, and one wrong answer hides part of the app. | Fixed by `npm run setup` |
| 2026-12-29 | Install did nothing, without a message, when Contentful's current settings couldn't be read. | Fixed |
| 2026-12-29 | Recent Chrome versions may block or ask about pages that load from `localhost`. This affects `npm start`, not the uploaded app. | See the install guide |

## Seen in a real space

Checked through a Contentful connector in a test environment, not with the app itself. The stand-in now behaves the same way.

- Listing entries with a cursor works together with the filters and order the app uses.
- An out-of-date save is refused with `VersionMismatch` and an empty message, so the app supplies its own words.
- Text over 256 characters in a short field is refused on **save**. Every other field rule only counts on **publish**.
- One entry can be published in one language and changed in another. The app only saves such an entry.
- The “Swaperoo run” content type and an undo record in the app's format are accepted, and the history's own query finds the record. Links stored inside a record don't make it show up as an entry that uses them.
- Rich text saved by the app, including the empty piece left after a half-bold phrase, can be saved and published.
- A page of 1,000 long entries never arrived. The app asks for smaller pages when that happens.

## Known limits

- **Speed.** The app sends about six requests a second, to stay under the limit of the Free plan. A run saves up to about six entries a second, so 5,000 entries take around 15 minutes. The page has to stay open.
- **Half-formatted phrases.** A phrase that is partly bold starts unticked. If someone ticks it, all the new words look like its longest part. A phrase that is partly a link or code is shown but not changed.
- **Not searched.** JSON, and fields that editors can't see or edit.
- **Linked entries.** The publish dialog lists entries that use the ones going live directly, and one step further when asked. It checks the first 200 entries of a run.
- **Undo of a published run.** It puts the old text back as a saved change, then offers to publish it.
- **Sentence case** is made for English. It skips German, and it can lowercase names it doesn't know, so each change is reviewed.

## Fixed

| Date | Bug |
| --- | --- |
| 2026-12-29 | An empty “Replace with” ticked every match for removal, though people also search just to see where words are used. |
| 2026-12-29 | Looking at another tab threw away a search and its ticks. |
| 2026-12-29 | A failed rename in Past runs was titled as if the list couldn't be loaded. |
| 2026-12-29 | An error named a field by its internal ID, not the name editors see. |
| 2026-12-29 | A search missed a phrase written with two spaces, so part of the old name stayed behind. |
| 2026-12-29 | Clean-up could leave repeated list items when correcting them made them the same. |
| 2026-12-29 | “e-mails” stayed as it was when “e-mail” became “email”. |
| 2026-12-29 | One kind of hidden character (U+200C) was not removed. |
| 2026-12-29 | With a filter on, the results could miss that ticked changes don't fit a field together. |
| 2026-12-29 | An acronym beside a product name was put in lowercase in titles. |
| 2026-12-29 | Changing tabs during an undo stopped it without saying so. The tabs now wait. |
| 2026-12-29 | A lost connection marked every remaining entry as failed. The run now stops and can be finished later. |
| 2026-12-29 | A title in capitals stayed that way when a product name in it was corrected first. |
| 2026-12-29 | “Tick all” also ticked page addresses and links, which could have broken many links in one go. |
| 2026-12-29 | “Whole words only” missed a product name that touches Japanese or Korean text. |
| 2026-12-29 | Running the clean-ups a second time could still find changes, because titles were judged before names and units were corrected. |
| 2026-12-29 | A stopped run counted entries it never reached as “left alone or failed”. |
| 2026-12-29 | Buttons with large numbers cut off their label. |
| 2026-12-29 | The entry panel didn't count matches in page addresses. |
| 2026-12-29 | A blocked change showed an “After” line with the words missing. |
| 2026-12-29 | Sentence case changed a brand name's capitals in titles it should have left alone. |

## Decisions to make

- A license for the code. There is none yet, so by default nobody else may reuse it.
- Media titles and descriptions are searched like any content type. An admin can leave them out in Settings, under “Content types to leave alone”. Say so if they should be off at first.

## Ideas for later

- Rules per language, and rules for phone numbers and currency
- Clean-ups a team writes itself
- Faster large runs with Contentful's bulk operations, where the plan has them
- Clean up an entry when it is saved, or on a schedule

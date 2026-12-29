# Installing Swaperoo

Use a test space or a sandbox environment first. This version has not run in a real Contentful space yet.

## Before you start

- Node.js 22.22.2 or newer. Check with `node -v`.
- An Owner, Admin or Developer role in your Contentful **organization**, to register the app.
- An Admin or Developer role in the **space**, to install it.

## 1. Get the code

```bash
git clone https://github.com/milescontentful/swaperoo.git
cd swaperoo
npm install
```

## 2. Register and upload the app

```bash
npm run setup
```

This one command builds the app, registers it in your organization with the right places to appear, uploads it, and opens the install page. For EU data residency, use `npm run setup -- --eu`.

A browser window opens so that you can sign in and copy an access token. Paste it into the terminal. If you belong to several organizations, choose one. The token is saved in a file called `.env`, which git ignores. Don't share that file.

After you change the code or pull a new version, run the same command again. It updates the app it made before, and spaces that have it installed get the new version.

## 3. Install it in a space

On the page that opened, choose the space and environment. To get back to that page later, run `npm run install-app`.

The settings screen opens, and its choices are ready to use as they are. To see the panel beside entries, choose at least one content type under **Panel beside entries**. Then press **Install** at the top.

By default this adds a content type called **Swaperoo run**, which holds the undo records. To add nothing to the space, set **Keep them in** to **Each person's browser** before you press Install.

## 4. Check the roles

People use Swaperoo with their own Contentful role, so nobody can change more than they could by hand. For shared undo records, a role also needs to read, create, edit and delete entries of **Swaperoo run**. Without that, the app still works, and that person's undo records stay in their own browser.

## Things to try first

1. Search for a phrase you know is in the space and compare the number of matches with what you expect.
2. Save a small change, check the entry, then undo it.
3. On **Clean up**, press **Check my content** and see which clean-ups would change something.
4. Paste two or three replacements at once with **Paste a list**.
5. In Settings, add a product name and press **Look for misspellings in your content**.
6. Edit an entry in another tab between the preview and the save. It should be left alone.
7. Publish one entry that other entries use, and read the list in the dialog.
8. Sign in as someone who can't publish. There should be no publish button.

## Working on the code

`npm start` serves the app at http://localhost:3000. To use it inside Contentful while you work on it, open the app definition in Contentful, turn off hosting by Contentful and enter that address. `npm run setup` switches back to the uploaded version.

## Doing step 2 by hand

`npm run create-app-definition` asks a list of questions. Answer them like this, then run `npm run build` and `npm run upload`, and say yes to activating it.

| Question | Answer |
| --- | --- |
| App name | `Swaperoo` |
| Select where your app can be rendered | **App configuration screen**, **Entry sidebar** and **Page**. Press space to select each one, then Enter. |
| Would you like your page location to render in the main navigation? | `Yes` |
| Provide a name for the link | `Swaperoo` |
| Provide a path | `/` |
| Contentful CMA endpoint URL | Press Enter. For EU data residency, type `api.eu.contentful.com`. |
| Would you like to specify App Parameter schemas? | `No` |

## If something goes wrong

| What you see | What to do |
| --- | --- |
| `npm install` warns about the engine, or the build fails right away | Update Node.js to 22.22.2 or newer. |
| “Your role can't register apps” | Ask an Owner or Admin of the organization for the Developer role, or ask one of them to run the command. |
| `Port 3000 is already in use` | Stop the other program. The app definition expects this exact port. |
| The app stays blank while using `npm start` | Chrome may ask to let the site reach devices on your local network. Allow it, or use `npm run setup`, which avoids this. |
| “This app only works inside Contentful” | You opened the address directly. Open Swaperoo from the Apps menu of the space. |
| Swaperoo isn't in the Apps menu | The Page location is missing. Add it in the app definition, with a navigation link. |
| “The Swaperoo run content type couldn't be added” | Your role can't create content types, or the space is at its limit. Choose the browser option for undo records. |
| Some matches are missing | Fields that are hidden or read-only for editors, JSON fields and protected fields are never searched. Try turning off “Whole words only”. |

Please add anything else to [the working log](WORKLOG.md).

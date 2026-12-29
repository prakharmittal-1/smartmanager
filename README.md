# Sheet to box register

Daily production register for a corrugated box factory: orders, sheets, boxes, wastage and stock.

## Put it live
The register is at https://smartmanager.prakharmittal476.workers.dev

It goes live from the owner's computer, not through Cloudflare's GitHub connection. In this folder:
1. Only the first time on a computer: `npm install`, then `npx wrangler login`. Press **Allow** in the browser, signed in to the Cloudflare account that holds the register.
2. `npm test`. Go on only if everything passes.
3. `npm run deploy`

The database id is saved in `wrangler.jsonc`, so every update uses the same data. Pushing to GitHub only keeps a copy of the code. Keep the GitHub connection off in Cloudflare (**smartmanager → Settings → Builds → Disconnect**), otherwise every push also goes live.

On a new, empty register the first person to open the address becomes the owner. Create the owner login straight away.

## Give it to the factory
1. In **Setup**, under People who can sign in, press **Add a person**, choose Factory person and set a password.
2. Send them the web address. On their phone: open it, sign in, then in the browser menu choose **Add to Home screen**.

## Bring in existing data
**Setup → Copy of all data → Bring in a copy**, then choose the `register-copy.json` file.

## If the owner forgets the password
In Cloudflare open **D1 → box-register → Console** and run `DELETE FROM users; DELETE FROM sessions;`, then open the site at once and create the owner login again. The register data stays.

## For developers
`npm install`, `npm test`, `npm run dev`. See `CLAUDE.md`.

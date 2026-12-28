# Sheet to box register

Daily production register for a corrugated box factory: orders, sheets, boxes, wastage and stock.

## Put it live (once)
1. Make a free account at https://dash.cloudflare.com
2. Open **Workers & Pages**, choose **Create application**, then **GitHub**, and select this repository.
3. Keep the settings as they are (deploy command `npx wrangler deploy`) and press **Save and Deploy**. The database is created by itself.
4. If the settings offer builds for other branches, turn that off, so that only `main` goes live.
5. Open the web address it shows, ending in `.workers.dev`, **straight away** and create the owner login. The first person to do this becomes the owner.

## Give it to the factory
1. In **Setup**, under People who can sign in, press **Add a person**, choose Factory person and set a password.
2. Send them the web address. On their phone: open it, sign in, then in the browser menu choose **Add to Home screen**.

## Bring in existing data
**Setup → Copy of all data → Bring in a copy**, then choose the `register-copy.json` file.

## If the owner forgets the password
In Cloudflare open **D1 → box-register → Console** and run `DELETE FROM users; DELETE FROM sessions;`, then open the site at once and create the owner login again. The register data stays.

## For developers
`npm install`, `npm test`, `npm run dev`. See `CLAUDE.md`.

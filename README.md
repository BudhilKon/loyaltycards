# Points card website

Pages: `/` staff login (dashboard, customer list and scanner), `/admin.html` manage shops and view any shop's dashboard, `/join.html?shop=CODE` customer sign-up (the till QR).

## 1. Database (Supabase, free plan)
1. Create a project at supabase.com.
2. SQL Editor: paste `schema.sql` and run it.
3. Copy the project URL and the secret key (or `service_role` key) from the API settings. Never share that key.

## 2. Upload to Vercel
1. Unzip this folder and upload its contents to a new **private** GitHub repository.
2. On vercel.com: Add New, Project, import the repository. Framework preset: **Other**.
3. Add these environment variables, then Deploy:

| Name | Value |
| --- | --- |
| SUPABASE_URL | your project URL |
| SUPABASE_SERVICE_KEY | the secret key |
| SESSION_SECRET | 32+ random characters |
| ADMIN_CODE | a long password only you know |

If you change variables later, redeploy.

## 3. Test
Open your site, add a shop, open the join link on one phone and `/` on another.
Points can be awarded once per minute (to prevent accidental double-scans). Redeeming a reward deducts the shop's reward threshold and keeps any leftover points.

## 4. Google Wallet (optional, add after step 3 works)
1. Create an issuer account in the Google Pay & Wallet console; note the Issuer ID.
2. In Google Cloud, enable the Google Wallet API, create a service account and a JSON key.
3. In the Wallet console, add the service account email as a user with Developer access.
4. Add GOOGLE_ISSUER_ID, GOOGLE_SA_EMAIL (`client_email`) and GOOGLE_PRIVATE_KEY (`private_key`) in Vercel, then redeploy.
5. New accounts are in demo mode: add your own Google account as a test user. Request publishing access before real customers use it.

## Limits of this first version
- No Apple Wallet. iPhone customers use the web card.
- All shops share the scissors picture and the logo (`public/hero.png`, `public/logo.png`).
- Sign-up has no bot protection.
- Vercel's free plan is for non-commercial use only. Change plan or host before charging.

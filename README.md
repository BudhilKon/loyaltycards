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

## Limits of this first version
- Customers use the web card (bookmark or add to home screen on iPhone and Android).
- Sign-up has no bot protection.
- Vercel's free plan is for non-commercial use only. Change plan or host before charging.

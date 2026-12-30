# MM booth app: how to use it

Booths enter stock received and the daily closing on a phone, in Lao. Tam sees all booths on one page and exports to Excel.

| Page | Who | Address |
|---|---|---|
| Booth page | Booth staff | `https://tamz-01.github.io/mm-booth-app/?b=A` (change A to B, C, D, E or F) |
| Overview | Tam | `https://tamz-01.github.io/mm-booth-app/admin.html` |

**Folder layout.** Only this `mm-booth-app` folder goes to GitHub. The `private data` folder next to it (prices, names, 29/12 figures) stays on the computer. Never move files from it into this folder.

---

## 1. Set up the database (once)

1. In Supabase, open the project, then **SQL Editor**.
2. Paste all of `supabase/01-schema.sql` and press **Run**.
3. Paste all of `private data/02-private-data.sql` (outside this folder) and press **Run**.

## 2. Set your own password (once)

In the SQL Editor, type this with your own password (10 characters or more) and press **Run**. Do the same again if you forget it.

```sql
select mm.set_admin_password('your own password here');
```

Afterwards delete the text from the editor so that it is not kept there.

## 3. Connect the page to the database (once)

In Supabase, open **Project Settings > API Keys**. Copy the project URL and the **publishable** key into `js/config.js`. Never use the secret key.

## 4. Give each booth its PIN

Open the overview page > **Booths and PINs** > **New PIN**. Send each booth its link and PIN yourself. The PIN is shown only once. If a phone is lost, press **New PIN** again: the old one stops working at once.

## 5. Publish a change

Open **GitHub Desktop**, write a short summary, press **Commit to main**, then **Push origin**. The page updates by itself in about 1 to 2 minutes.

- To change Lao wording: edit the first text on a line in `js/lo.js`.
- To change prices, items or Lao unit names: use the overview page, not the code.

---

## Rules the app follows

- Everything is counted in singles. `opening + received + chairs brought back = sold + left + damaged + free`.
- An empty box means "not filled in". It is never treated as 0.
- Opening stock is what the booth confirmed that day. If it has not confirmed, it is what was left at the last closing.
- A chair adds its price when given out and takes off the refund on the day it comes back.
- A closing or stock line is never overwritten without a trace: see **History** and **Earlier versions**.
- Booths can only write on days that are open (**Booths and PINs > Days**).
- One price per item applies to all days, the same as in the Excel report.

## How the data is protected

The page's code is public, so nothing in it is secret. The database tables cannot be read from the internet. The page can only call the functions in `supabase/01-schema.sql`, and each one checks the sign-in and works out the booth from it. After 8 wrong PINs a booth's sign-in is blocked for 5 minutes. Phones already signed in keep working.

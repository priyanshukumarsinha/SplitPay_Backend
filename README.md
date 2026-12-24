# SplitPay Backend

The API for [SplitPay](https://github.com/priyanshukumarsinha/SplitPay), a web app for sharing expenses in a group.

> **Status: in progress.** It records who paid what. It does not move real money.

## Built with

Node.js, Express, Prisma and MySQL. Passwords are hashed with bcrypt, and login uses access and refresh tokens.

## Main routes

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/api/user/create` | Create an account |
| POST | `/api/user/login` | Log in |
| POST | `/api/user/logout` | Log out |
| GET | `/api/user/me` | Current user |
| GET | `/api/user/groups` | Groups you belong to |
| GET | `/api/follow/:username` | Follow someone |
| DELETE | `/api/unfollow/:username` | Unfollow someone |
| POST | `/api/group/create` | Create a group |
| GET | `/api/group/:id` | Group and its members |
| POST | `/api/group/add` | Add a member |
| DELETE | `/api/group/remove` | Remove a member |
| PUT | `/api/group/update` | Update a group |
| POST | `/api/expense/create` | Add an expense, split equally or in custom parts |
| DELETE | `/api/expense/:id` | Delete an expense |
| POST | `/api/payment/create` | Record a payment between two members |
| GET | `/api/group/:id/balances` | Balances, who should pay whom, and the history |
| POST | `/api/message/create` | Send a group message |
| GET | `/api/message/:groupId` | Read group messages |

Everything except creating an account, logging in and looking up a user needs a login.

## How the money works

- Amounts are stored as whole paise, so nothing is lost to rounding. 100 rupees between three people is 33.34, 33.33 and 33.33.
- A balance is what a person paid, less their share of each expense, with payments added. The balances of a group always add up to zero.
- Settling up looks for groups of people who can clear their debts among themselves. More such groups means fewer payments. For up to 12 people this gives the fewest possible payments. Above that it is still correct, but may use a few more.
- Changes to one group take turns with a database lock, so a double click cannot record the same payment twice.
- Someone can leave a group only when they are settled up.

Example of a custom split:

```json
{
  "groupId": 1,
  "description": "Dinner",
  "amount": "100",
  "paidById": 2,
  "shares": [{ "userId": 2, "amount": "70.50" }, { "userId": 3, "amount": "29.50" }]
}
```

Leave out `shares` to split equally between everyone, or give `members` to choose who is in it.

## Run it

You need Node.js 20 or later and a MySQL database.

1. Copy `.env.sample` to `.env` and fill in your own values:

   | Name | Purpose |
   | --- | --- |
   | `DATABASE_URL` | MySQL connection |
   | `PORT` | API port |
   | `CORS_ORIGIN` | Address of the site |
   | `ACCESS_TOKEN_SECRET`, `ACCESS_TOKEN_EXPIRY` | Access token |
   | `REFRESH_TOKEN_SECRET`, `REFERSH_TOKEN_EXPIRY` | Refresh token. The second name is spelled this way in the code. |

2. Install, create the tables and start:

   ```bash
   npm install
   npx prisma migrate deploy
   npm run dev
   ```

## Put it online

The [server setup in WebShield](https://github.com/priyanshukumarsinha/WebShield/tree/main/deploy) runs this API and its MySQL database on a small server.

## Tests

Run `npm test`. The tests use a small in-memory database, so they need no setup.

Speed measurements, with the setup and what they mean, are in [docs/LOAD_TEST.md](docs/LOAD_TEST.md).

## Known limits

- Groups made before expenses existed had one total, with no record of who paid. That total is not carried over.
- Deleting an account fails while the person is still in a group.

# SplitPay Backend

The API for [SplitPay](https://github.com/priyanshukumarsinha/SplitPay), a web app for sharing expenses in a group.

> **Status: in progress.** Users, follows, groups and messages are built. Single expenses and settling up are not.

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
| POST | `/api/message/create` | Send a group message |
| GET | `/api/message/:groupId` | Read group messages |

Everything except creating an account, logging in and looking up a user needs a login.

## Run it

You need Node.js 20 or later and a MySQL database.

1. Create a `.env` file with these names and your own values:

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

## Next

- Single expenses, balances and settling up
- Store money as whole paise
- Tests for shares and permissions

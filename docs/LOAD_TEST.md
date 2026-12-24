# Load test

Measured on 24 December 2026 with [wrk](https://github.com/wg/wrk).

**Machine:** a cloud computer with 2 cores (Intel Xeon, 2.1 GHz), 7 GB of memory and Linux 6.18. The server, MySQL 8.4 and wrk ran on the same machine and shared the two cores, so nothing here includes a real network.

**Setup:** one Node.js 22 process with 10 database connections. The data was 20 people in 40 groups of five, with 50 expenses in each group. Each line is the middle of three runs of 10 seconds. No request failed.

| Request | Clients at once | Requests a second | Half answered within | 99% answered within |
| --- | --- | --- | --- | --- |
| My groups (home page) | 10 | 222 | 44 ms | 70 ms |
| | 100 | 199 | 485 ms | 580 ms |
| One group with its history | 10 | 160 | 61 ms | 95 ms |
| | 100 | 141 | 674 ms | 863 ms |
| Add an expense, 40 groups | 10 | 171 | 57 ms | 117 ms |
| | 100 | 175 | 553 ms | 727 ms |
| Add an expense, all in one group | 10 | 127 | 78 ms | 127 ms |
| | 100 | 123 | 766 ms | 1,116 ms |
| Sign in | 10 | 25 | 383 ms | 465 ms |
| | 100 | 17 | 4.1 s | 7.4 s |

After thousands of expenses were added at the same moment, the balances of all 40 groups still added up to zero.

## What the test found

**The home page was slow.** It loaded every expense of every group to show one balance for each group. MySQL now adds the balances up, and the page needs the same few queries for any number of groups.

| My groups, 10 clients | Requests a second | Half answered within |
| --- | --- | --- |
| Before | 20 | 476 ms |
| After | 222 | 44 ms |

## What the numbers mean

- **Signing in is slow on purpose.** Passwords are hashed with bcrypt, which takes a lot of work so that stolen hashes are hard to guess. On two cores that allows about 25 sign-ins a second.
- **Expenses in the same group take turns,** because each one locks the group. That is why one busy group is slower than 40 groups.
- **A long history makes a group slower,** because the page sends all of it. Sending it in pages would be the next improvement.

## Run it yourself

Use an empty local database, because the test adds many users and expenses. Start the server, then:

```bash
node scripts/loadTest.js http://localhost:3000
```

Your numbers will differ with your machine.

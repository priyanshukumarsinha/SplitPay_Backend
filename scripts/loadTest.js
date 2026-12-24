// Fills a local copy with sample data and measures it with wrk.
// Start the server first, then: node scripts/loadTest.js http://localhost:3000
// It adds many users and expenses, so it only runs against this computer.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = new URL(process.argv[2] ?? 'http://localhost:3000');
if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Run this only against your own computer');

const call = async (method, path, body, token) => {
    const headers = { 'Content-Type': 'application/json', Connection: 'close', ...(token && { Authorization: `Bearer ${token}` }) };
    const res = await fetch(`${url.origin}/api${path}`, { method, headers, body: body && JSON.stringify(body) });
    const { data, message } = await res.json();
    if (!res.ok) throw new Error(`${path}: ${message}`);
    return data;
};

// 20 people in 40 groups of five, with 50 expenses in each group
const run = Date.now().toString(36);
const password = 'only-for-tests';
const people = [];
for (let i = 0; i < 20; i++) {
    const username = `load-${run}-${i}`;
    const { id } = await call('POST', '/user/create', { firstName: 'Load', lastName: 'Test', username, email: `${username}@example.com`, password });
    const { accessToken } = await call('POST', '/user/login', { username, password });
    people.push({ id, username, token: accessToken });
}
const groups = [];
for (let i = 0; i < 40; i++) {
    const members = [0, 3, 6, 9, 12].map((step) => people[(i + step) % 20]);
    const { id } = await call('POST', '/group/create', { name: `Load ${run} ${i}`, members: members.slice(1).map((one) => one.id) }, members[0].token);
    for (let e = 0; e < 50; e++) {
        await call('POST', '/expense/create', { groupId: id, description: `Expense ${e}`, amount: 100 + e }, members[e % 5].token);
    }
    groups.push({ id, members });
}

const expense = (groupId) => ({ groupId, description: 'Load', amount: '99.99' });
const tests = {
    'My groups': people.map((one) => ['GET', '/user/groups', null, one.token]),
    'One group with its history': groups.map(({ id, members }) => ['GET', `/group/${id}/balances`, null, members[1].token]),
    'Sign in': people.map(({ username }) => ['POST', '/user/login', { username, password }]),
    'Add an expense, 40 groups': groups.flatMap(({ id, members }) => members.map((one) => ['POST', '/expense/create', expense(id), one.token])),
    'Add an expense, one group': groups[0].members.map((one) => ['POST', '/expense/create', expense(groups[0].id), one.token]),
};

// wrk reads its requests from a small Lua file
const folder = mkdtempSync(join(tmpdir(), 'splitpay-load-'));
const luaFor = (requests) => `
local all = {${requests.map(([method, path, body, token = '']) => `{"${method}", "/api${path}", ${body ? `[[${JSON.stringify(body)}]]` : 'nil'}, "Bearer ${token}"}`).join(',\n')}}
local i = 0
request = function()
  i = i % #all + 1
  local one = all[i]
  return wrk.format(one[1], one[2], {["Content-Type"] = "application/json", ["Authorization"] = one[4]}, one[3])
end`;

for (const [name, requests] of Object.entries(tests)) {
    const file = join(folder, 'requests.lua');
    writeFileSync(file, luaFor(requests));
    for (const clients of [10, 100]) {
        console.log(`\n${name}, ${clients} clients`);
        console.log(execFileSync('wrk', ['-t1', `-c${clients}`, '-d10s', '--timeout', '10s', '--latency', '-s', file, url.origin]).toString());
    }
}

// After all that, every group must still add up to zero
let wrong = 0;
for (const { id, members } of groups) {
    const { balances } = await call('GET', `/group/${id}/balances`, null, members[0].token);
    if (balances.reduce((sum, one) => sum + one.paise, 0) !== 0) wrong++;
}
console.log(`Groups whose balances do not add up to zero: ${wrong}`);

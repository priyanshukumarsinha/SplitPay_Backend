import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from './fakePrisma.js';

vi.mock('../prisma/index.js', async () => await import('./fakePrisma.js'));
vi.mock('bcrypt', () => {
    const hash = async (text) => `hashed:${text}`;
    const compare = async (text, saved) => saved === `hashed:${text}`;
    const genSalt = async () => 'salt';
    return { default: { hash, compare, genSalt } };
});

const groups = await import('../src/controllers/group.controllers.js');
const users = await import('../src/controllers/user.controllers.js');
const money = await import('../src/controllers/expense.controllers.js');
const messages = await import('../src/controllers/message.controller.js');
const follows = await import('../src/controllers/follow.controllers.js');

const [ADMIN, RAVI, MEERA, STRANGER] = [1, 2, 3, 4];

const call = async (action, userId, body = {}, params = {}) => {
    let status, sent;
    const res = {
        status(code) { status = code; return this; },
        json(data) { sent = data; return this; },
    };
    await action({ user: { id: userId }, body, params }, res, () => {});
    await vi.waitFor(() => expect(sent).toBeDefined());
    return { status, data: sent.data, message: sent.message };
};

const balances = async (userId = ADMIN) => {
    const { data } = await call(money.getBalances, userId, {}, { id: groupId });
    return data.balances.map((one) => one.paise);
};
const spend = (userId, body) => call(money.createExpense, userId, { groupId, description: 'Dinner', ...body });
let groupId;

beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    prisma.reset();
    for (const name of ['admin', 'ravi', 'meera', 'stranger']) {
        await prisma.user.create({ data: { username: name, password: 'hashed:old-password', refreshToken: 'login-token', phoneNumber: '99999', email: `${name}@test` } });
    }
    const made = await call(groups.createGroup, ADMIN, { name: 'Goa trip', description: 'Fun', members: [RAVI, MEERA, RAVI], currency: 'INR' });
    groupId = made.data.id;
});

describe('expenses', () => {
    it('are split equally between everyone, unless some are chosen', async () => {
        expect((await spend(ADMIN, { amount: '100' })).status).toBe(201);
        expect(await balances()).toEqual([6666, -3333, -3333]);
        await spend(RAVI, { amount: 50, members: [RAVI, MEERA] });
        expect(await balances()).toEqual([6666, -833, -5833]);
    });

    it('can have a custom split and another payer', async () => {
        const shares = [{ userId: RAVI, amount: '70.50' }, { userId: MEERA, amount: 29.5 }];
        await spend(ADMIN, { amount: 100, paidById: MEERA, shares });
        expect(await balances()).toEqual([0, -7050, 7050]);
    });

    it('are refused when the split is wrong', async () => {
        const wrong = [
            { amount: 0 },
            { amount: -5 },
            { amount: 100, description: ' ' },
            { amount: 100, paidById: STRANGER },
            { amount: 100, members: [ADMIN, STRANGER] },
            { amount: 100, members: [RAVI, RAVI] },
            { amount: 100, shares: [{ userId: RAVI, amount: 60 }] },
            { amount: 100, shares: [{ userId: RAVI, amount: 150 }, { userId: MEERA, amount: -50 }] },
            { amount: 100, shares: [null] },
        ];
        for (const body of wrong) expect((await spend(ADMIN, body)).status, JSON.stringify(body)).toBe(400);
        expect(prisma.expense.rows).toHaveLength(0);
    });

    it('can be deleted by who added or paid it, or the admin', async () => {
        const { data } = await spend(RAVI, { amount: 90 });
        expect((await call(money.deleteExpense, MEERA, {}, { id: data.id })).status).toBe(403);
        expect((await call(money.deleteExpense, ADMIN, {}, { id: data.id })).status).toBe(200);
        expect(await balances()).toEqual([0, 0, 0]);
    });
});

describe('settling up', () => {
    beforeEach(() => spend(ADMIN, { amount: 90 })); // Ravi and Meera owe 30 each

    const pay = (userId, body) => call(money.createPayment, userId, { groupId, ...body });

    it('says who should pay whom, and clears it when they have', async () => {
        const { data } = await call(money.getBalances, RAVI, {}, { id: groupId });
        expect(data.settle.toSorted((a, b) => a.from - b.from)).toEqual([{ from: RAVI, to: ADMIN, amountPaise: 3000 }, { from: MEERA, to: ADMIN, amountPaise: 3000 }]);
        for (const { from, to, amountPaise } of data.settle) {
            expect((await pay(from, { receiverId: to, amount: amountPaise / 100, paymentMethod: 'UPI' })).status).toBe(201);
        }
        const after = await call(money.getBalances, RAVI, {}, { id: groupId });
        expect([after.data.balances.every((one) => one.paise === 0), after.data.settle, after.data.payments.length]).toEqual([true, [], 2]);
    });

    it('refuses too much, a second click and payments of other people', async () => {
        expect((await pay(RAVI, { receiverId: ADMIN, amount: 31 })).status).toBe(400);
        expect((await pay(RAVI, { receiverId: ADMIN, amount: 30 })).status).toBe(201);
        expect((await pay(RAVI, { receiverId: ADMIN, amount: 30 })).status).toBe(400);
        expect((await pay(RAVI, { senderId: MEERA, receiverId: ADMIN, amount: 30 })).status).toBe(403);
        expect((await pay(ADMIN, { senderId: MEERA, receiverId: ADMIN, amount: 30 })).status).toBe(201); // the receiver may record it
    });

    it('locks the group before reading it, so ten clicks at once pay only once', async () => {
        const changes = [
            () => pay(RAVI, { receiverId: ADMIN, amount: 30 }),
            () => spend(ADMIN, { amount: 5, members: [ADMIN] }),
            () => call(money.deleteExpense, ADMIN, {}, { id: 2 }),
            () => call(groups.removeMember, ADMIN, { userId: RAVI, groupId }),
            () => call(groups.addToGroup, ADMIN, { userId: RAVI, groupId }),
        ];
        for (const change of changes) {
            expect((await change()).status).toBeLessThan(300);
            expect(prisma.queries[0]).toBe('lock');
        }
    });

    it('must happen before someone leaves', async () => {
        expect((await call(groups.removeMember, RAVI, { userId: RAVI, groupId })).status).toBe(400);
        await pay(RAVI, { receiverId: ADMIN, amount: 30 });
        expect((await call(groups.removeMember, RAVI, { userId: RAVI, groupId })).status).toBe(200);
        // his old dinner now stays, or a debt would appear that he can no longer see
        expect((await call(money.deleteExpense, ADMIN, {}, { id: 1 })).status).toBe(400);
    });

    it('shows each group with what you owe', async () => {
        const { data } = await call(users.getGroups, RAVI);
        expect([data[0].name, data[0].yourBalancePaise, data[0].members.length]).toEqual(['Goa trip', -3000, 3]);
    });
});

describe('private details', () => {
    it('of other people are never sent', async () => {
        const requests = [
            await call(follows.followUser, RAVI, {}, { username: 'admin' }),
            await call(users.getFollowing, RAVI),
            await call(users.getFollowers, ADMIN),
            await call(users.getUserByUsername, RAVI, {}, { username: 'admin' }),
            await call(users.getGroups, RAVI),
            await call(groups.getGroup, RAVI, {}, { id: groupId }),
            await call(money.getBalances, RAVI, {}, { id: groupId }),
        ];
        for (const { status, data } of requests) {
            expect(status).toBe(200);
            expect(JSON.stringify(data)).toMatch(/admin|ravi/);
            expect(JSON.stringify(data)).not.toMatch(/hashed:|login-token|99999|@test/);
        }
    });

    it('of a group are only for its members', async () => {
        const params = { id: groupId, groupId };
        for (const action of [groups.getGroup, money.getBalances, users.getGroupMembers, messages.getMessages]) {
            expect((await call(action, STRANGER, {}, params)).status).toBe(403);
        }
        expect((await call(messages.createMessage, STRANGER, { groupId, message: 'Hi' })).status).toBe(403);
        expect((await spend(STRANGER, { amount: 10 })).status).toBe(403);
    });
});

describe('permissions', () => {
    it('let only the admin change the group', async () => {
        expect((await call(groups.updateGroup, RAVI, { groupId, name: 'Mine' })).status).toBe(403);
        expect((await call(groups.updateGroup, ADMIN, { groupId, name: 'New name' })).status).toBe(200);
    });

    it('let only the admin remove someone else', async () => {
        expect((await call(groups.removeMember, RAVI, { userId: MEERA, groupId })).status).toBe(403);
        expect((await call(groups.removeMember, ADMIN, { userId: MEERA, groupId })).status).toBe(200);
    });

    it('keep strangers out and the admin in', async () => {
        expect((await call(groups.addToGroup, STRANGER, { userId: STRANGER, groupId })).status).toBe(403);
        expect((await call(groups.removeMember, ADMIN, { userId: ADMIN, groupId })).status).toBe(400);
    });
});

describe('changing a password', () => {
    it('needs the right old password', async () => {
        const wrong = await call(users.changePassword, ADMIN, { oldPassword: 'guess', newPassword: 'mine-now' });
        expect(wrong.status).toBe(401);
        expect(prisma.user.rows[0].password).toBe('hashed:old-password');

        const right = await call(users.changePassword, ADMIN, { oldPassword: 'old-password', newPassword: 'new-one' });
        expect(right.status).toBe(200);
        expect(prisma.user.rows[0].password).toBe('hashed:new-one');
    });
});

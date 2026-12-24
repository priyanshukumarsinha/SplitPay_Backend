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

const shares = () => prisma.groupMembers.rows.map((m) => m.share);
const total = () => Math.round(shares().reduce((a, b) => a + b, 0) * 100) / 100;
let groupId;

beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    prisma.reset();
    for (const name of ['admin', 'ravi', 'meera', 'stranger']) {
        await prisma.user.create({ data: { username: name, password: 'hashed:old-password' } });
    }
    const made = await call(groups.createGroup, ADMIN, { name: 'Goa trip', description: 'Fun', amount: 100, currency: 'INR' });
    groupId = made.data.id;
});

describe('shares', () => {
    it('give the whole amount to the only member', () => {
        expect(shares()).toEqual([100]);
    });

    it('are split again when someone joins, and add up exactly', async () => {
        await call(groups.addToGroup, ADMIN, { userId: RAVI, groupId });
        expect(shares()).toEqual([50, 50]);
        await call(groups.addToGroup, ADMIN, { userId: MEERA, groupId });
        expect(shares()).toEqual([33.34, 33.33, 33.33]);
        expect(total()).toBe(100);
    });

    it('are split again when someone leaves', async () => {
        await call(groups.addToGroup, ADMIN, { userId: RAVI, groupId });
        await call(groups.removeMember, RAVI, { userId: RAVI, groupId });
        expect(shares()).toEqual([100]);
    });

    it('follow a change of amount', async () => {
        await call(groups.addToGroup, ADMIN, { userId: RAVI, groupId });
        await call(groups.updateGroup, ADMIN, { groupId, amount: 250.5 });
        expect(shares()).toEqual([125.25, 125.25]);
    });

    it('are right when members are given at the start', async () => {
        await call(groups.createGroup, ADMIN, { name: 'Flat', amount: 900, members: [RAVI, MEERA, RAVI] });
        expect(shares().slice(1)).toEqual([300, 300, 300]);
    });
});

describe('permissions', () => {
    beforeEach(async () => {
        await call(groups.addToGroup, ADMIN, { userId: RAVI, groupId });
        await call(groups.addToGroup, ADMIN, { userId: MEERA, groupId });
    });

    it('let only the admin change the group', async () => {
        expect((await call(groups.updateGroup, RAVI, { groupId, amount: 1 })).status).toBe(403);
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

describe('input', () => {
    it('must have an amount above zero', async () => {
        for (const amount of [-5, 'lots']) {
            expect((await call(groups.createGroup, ADMIN, { name: `Bad ${amount}`, amount })).status).toBe(400);
        }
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

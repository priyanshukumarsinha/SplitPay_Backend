import { readFileSync } from 'node:fs';
import { workOutBalances } from '../src/utils/money.js';

// A small in-memory database for tests. It takes the field names from
// schema.prisma and refuses any name that is not there.
const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
const models = [...schema.matchAll(/^model (\w+)/gm)].map((m) => m[1]);

const fieldsOf = (model) =>
    schema
        .match(new RegExp(`model ${model} \\{([^}]*)\\}`))[1]
        .split('\n')
        .map((line) => line.trim().split(/\s+/))
        .filter(([name, type]) => type && !name.startsWith('//') && !type.endsWith('[]') && !models.includes(type))
        .map(([name]) => name);

// "following User @relation(fields: [followingId]" gives { following: { model: 'User', by: 'followingId' } }
const relationsOf = (model) =>
    Object.fromEntries(
        [...schema.match(new RegExp(`model ${model} \\{([^}]*)\\}`))[1].matchAll(/^\s*(\w+)\s+(\w+)\s+@relation\(fields: \[(\w+)\]/gm)].map(
            ([, name, target, by]) => [name, { model: target, by }]
        )
    );

const nameOf = (model) => model[0].toLowerCase() + model.slice(1);

const table = (model, defaults = {}) => {
    const fields = fieldsOf(model);
    const relations = relationsOf(model);
    const rows = [];
    let next = 1;

    // like Prisma, ignore undefined values and reject unknown names
    const known = (values = {}) => {
        const set = Object.entries(values).filter(([, v]) => v !== undefined);
        for (const [key] of set) if (!fields.includes(key)) throw new Error(`${model} has no field "${key}"`);
        return Object.fromEntries(set);
    };
    const find = (where = {}) => {
        const wanted = Object.entries(known(where));
        return rows.filter((row) => wanted.every(([k, v]) => (v?.in ? v.in.includes(row[k]) : row[k] === v)));
    };

    const read = (where) => {
        prisma.queries.push('read');
        return find(where);
    };

    // Returns only what was asked for, so a test can see what would be sent to a stranger
    const pick = async (row, { select, include } = {}) => {
        if (!row) return null;
        if (include?.shares) return { ...row, shares: await prisma.expenseShare.findMany({ where: { expenseId: row.id } }) };
        if (!select) return { ...row };
        const picked = {};
        for (const [key, wanted] of Object.entries(select)) {
            if (!wanted) continue;
            if (relations[key]) {
                const { model: target, by } = relations[key];
                picked[key] = await prisma[nameOf(target)].findUnique({
                    where: { id: row[by] },
                    select: wanted === true ? undefined : wanted.select,
                });
            } else {
                known({ [key]: true });
                picked[key] = row[key];
            }
        }
        return picked;
    };

    return {
        rows,
        create: async ({ data: { shares, ...data }, ...shape }) => {
            const row = { id: next++, ...defaults, ...known(data) };
            rows.push(row);
            for (const share of shares?.create ?? []) await prisma.expenseShare.create({ data: { ...share, expenseId: row.id } });
            return pick(row, shape);
        },
        findUnique: async ({ where, ...shape }) => pick(read(where)[0], shape),
        findFirst: async ({ where, ...shape }) => pick(read(where)[0], shape),
        findMany: async ({ where, orderBy, ...shape } = {}) => {
            prisma.queries.push('read');
            const found = find(where);
            if (orderBy?.id === 'desc') found.reverse();
            return Promise.all(found.map((row) => pick(row, shape)));
        },
        update: async ({ where, data, ...shape }) => pick(Object.assign(find(where)[0], known(data)), shape),
        delete: async ({ where }) => rows.splice(rows.indexOf(find(where)[0]), 1)[0],
    };
};

export const prisma = {
    reset() {
        prisma.user = table('User');
        prisma.follow = table('Follow');
        prisma.group = table('Group', { currecy: 'INR' });
        prisma.groupMembers = table('GroupMembers');
        prisma.expense = table('Expense');
        prisma.expenseShare = table('ExpenseShare');
        prisma.transaction = table('Transaction');
        prisma.message = table('message');
    },
    queries: [], // the kinds of query in the last transaction, in order
    $transaction: (work) => {
        prisma.queries.length = 0;
        return work(prisma);
    },
    $queryRaw: async (sql, userId) => {
        if (sql.join('').includes('FOR UPDATE')) {
            prisma.queries.push('lock');
            return [];
        }
        // the sum of findOwnBalances, one group at a time
        return prisma.group.rows.map(({ id: groupId }) => {
            const expenses = prisma.expense.rows
                .filter((one) => one.groupId === groupId)
                .map((one) => ({ ...one, shares: prisma.expenseShare.rows.filter((share) => share.expenseId === one.id) }));
            const payments = prisma.transaction.rows.filter((one) => one.groupId === groupId && one.status === 'SUCCESS');
            return { groupId, paise: String(workOutBalances([], expenses, payments).get(userId) ?? 0) };
        });
    },
};
prisma.reset();

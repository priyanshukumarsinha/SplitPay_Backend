import { readFileSync } from 'node:fs';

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

const table = (model, defaults = {}) => {
    const fields = fieldsOf(model);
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
        return rows.filter((row) => wanted.every(([k, v]) => row[k] === v));
    };

    return {
        rows,
        create: async ({ data }) => {
            const row = { id: next++, ...defaults, ...known(data) };
            rows.push(row);
            return { ...row };
        },
        findUnique: async ({ where }) => find(where)[0] ?? null,
        findFirst: async ({ where }) => find(where)[0] ?? null,
        findMany: async ({ where } = {}) => find(where).map((row) => ({ ...row })),
        update: async ({ where, data }) => ({ ...Object.assign(find(where)[0], known(data)) }),
        delete: async ({ where }) => rows.splice(rows.indexOf(find(where)[0]), 1)[0],
    };
};

export const prisma = {
    reset() {
        prisma.user = table('User');
        prisma.group = table('Group', { amount: 0 });
        prisma.groupMembers = table('GroupMembers', { share: 0 });
    },
    $transaction: (work) => work(prisma),
};
prisma.reset();

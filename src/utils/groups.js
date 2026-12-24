import { ApiError } from './ApiError.js';
import { workOutBalances } from './money.js';

const readId = (value, name) => {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id < 1) throw new ApiError(400, `Please provide the ${name}`);
    return id;
};

// Returns the group, or stops if it is missing or the user is not in it
const findOwnGroup = async (db, groupId, userId) => {
    const group = await db.group.findUnique({ where: { id: readId(groupId, 'group id') } });
    if (!group) throw new ApiError(404, 'Group not found');

    const membership = await db.groupMembers.findFirst({ where: { groupId: group.id, userId } });
    if (!membership) throw new ApiError(403, 'You are not a member of this group');

    return group;
};

const findMemberIds = async (db, groupId) => {
    const members = await db.groupMembers.findMany({ where: { groupId }, orderBy: { id: 'asc' } });
    return members.map((member) => member.userId);
};

// Everything that changes who owes whom, and the balances that follow from it
const findLedger = async (db, groupId) => {
    const memberIds = await findMemberIds(db, groupId);
    const expenses = await db.expense.findMany({ where: { groupId }, include: { shares: true }, orderBy: { id: 'desc' } });
    const payments = await db.transaction.findMany({ where: { groupId, status: 'SUCCESS' }, orderBy: { id: 'desc' } });
    return { memberIds, expenses, payments, balances: workOutBalances(memberIds, expenses, payments) };
};

// What one person is owed (above zero) or owes (below zero) in each of their groups.
// The database adds it up, because the home page would otherwise load every expense of every group.
const findOwnBalances = async (db, userId) => {
    const rows = await db.$queryRaw`
        SELECT groupId, SUM(paise) AS paise FROM (
            SELECT groupId, amountPaise AS paise FROM Expense WHERE paidById = ${userId}
            UNION ALL
            SELECT Expense.groupId, -sharePaise FROM ExpenseShare JOIN Expense ON Expense.id = expenseId WHERE userId = ${userId}
            UNION ALL
            SELECT groupId, amountPaise FROM Transaction WHERE senderId = ${userId} AND status = 'SUCCESS'
            UNION ALL
            SELECT groupId, -amountPaise FROM Transaction WHERE receiverId = ${userId} AND status = 'SUCCESS'
        ) AS changes GROUP BY groupId`;
    return new Map(rows.map(({ groupId, paise }) => [groupId, Number(paise)]));
};

// Runs a change to a group's money or members. Changes to the same group take turns,
// so ten fast clicks cannot all pass the same check.
// The lock must be the first query. MySQL shows a transaction the data as it was at its
// first ordinary read, so reading before the lock would mean checking old data.
const changeGroup = (db, groupId, change) => {
    const id = readId(groupId, 'group id');
    return db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM \`Group\` WHERE id = ${id} FOR UPDATE`;
        return change(tx);
    });
};

export { readId, findOwnGroup, findMemberIds, findLedger, findOwnBalances, changeGroup };
